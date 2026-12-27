import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { FileLearningBubbleStore } from "../../../src/brain/FileLearningBubbleStore.ts";
import { LearningBubbleRegistry, type LearningBubble } from "../../../src/brain/LearningBubbleRegistry.ts";
import { captureLearningBubbleFromParadoxRun } from "../../../src/brain/DaisyLearningBubbleCapture.ts";
import { NeonMmtiTrackQueue } from "../../../src/enterprise/NeonMmtiTrackQueue.ts";
import { NeonDaisyLearningBubbleStore } from "../../../src/brain/NeonDaisyLearningBubbleStore.ts";

export interface DaisyMemoryRecall {
  status: "AVAILABLE" | "EMPTY" | "NOT_CONFIGURED" | "BLOCKED";
  count: number;
  memories: Array<{
    bubbleId: string; version: number; content: string;
    verification: LearningBubble["verification"];
    licenseStatus: LearningBubble["license_status"];
    trainingEligibility: LearningBubble["training_eligibility"];
    sourceType: string; updatedAt: string;
  }>;
  reason?: string;
}
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const hasDatabaseConfig = (env: NodeJS.ProcessEnv) =>
  Boolean((env.DAISY_MEMORY_DATABASE_URL || env.DATABASE_URL || env.NEON_DATABASE_URL) && env.DAISY_MEMORY_EXPECTED_DB_HOST && env.SOLVEX_ENV);

export class DaisyPersistentMemory {
  constructor(
    private readonly root = process.env.DAISY_LEARNING_BUBBLE_DIR ?? "",
    private readonly tenantId = process.env.DAISY_TENANT_ID ?? "local-daisy-os",
  ) {}

  private async openStore() {
    return NeonDaisyLearningBubbleStore.fromEnvironment(this.tenantId);
  }

  async recall(query: string, limit = 5): Promise<DaisyMemoryRecall> {
    if (!this.tenantId.trim() || !query.trim()) {
      return { status: "BLOCKED", count: 0, memories: [], reason: "MEMORY_TENANT_AND_QUERY_REQUIRED" };
    }
    if (!hasDatabaseConfig(process.env)) {
      // File-backed recall is retained only for local development and isolated tests.
      if (process.env.SOLVEX_ENV === "production" || !this.root.trim() || !path.isAbsolute(this.root)) {
        return { status: "NOT_CONFIGURED", count: 0, memories: [], reason: "NEON_DAISY_MEMORY_NOT_CONFIGURED" };
      }
      try {
        const registry = new LearningBubbleRegistry(new FileLearningBubbleStore(path.join(this.root, sha256(this.tenantId))));
        const queryTerms = [...new Set(query.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])];
        const memories = registry.list().map(b => ({ b, score: queryTerms.filter(t => b.content.toLowerCase().includes(t)).length }))
          .filter(x => x.score > 0).sort((a,b) => b.score-a.score)
          .slice(0, Math.max(1,Math.min(10,limit))).map(({b}) => ({
            bubbleId:b.bubble_id,version:b.version,content:b.content.slice(0,1800),verification:b.verification,
            licenseStatus:b.license_status,trainingEligibility:b.training_eligibility,
            sourceType:b.source.source_type,updatedAt:b.updated_at,
          }));
        return {status:memories.length?"AVAILABLE":"EMPTY",count:memories.length,memories};
      } catch {
        return {status:"BLOCKED",count:0,memories:[],reason:"LOCAL_TEST_MEMORY_READ_FAILED"};
      }
    }
    try {
      const store = await this.openStore();
      try {
        const result = await store.recall(query,limit);
        return {status:result.status==="BLOCKED"?"BLOCKED":result.status,count:result.count,
          memories:result.memories.map(m=>({...m,trainingEligibility:"INELIGIBLE" as const,updatedAt:m.updatedAt})),
          ...(result.reason?{reason:result.reason}:{})};
      } finally { await store.close(); }
    } catch {
      return {status:"BLOCKED",count:0,memories:[],reason:"NEON_DAISY_MEMORY_RECALL_BLOCKED"};
    }
  }

  async capture(input: Parameters<typeof captureLearningBubbleFromParadoxRun>[0]) {
    if (input.tenantId !== this.tenantId) {
      return {status: "BLOCKED" as const,action: "BLOCKED" as const,version: null,persisted:false,bubbleId:null,
        trainingEligibility:"INELIGIBLE" as const,paradoxCount:0,nodeCount:0,tetherEventCount:0,
        reason:"NEON_DAISY_MEMORY_NOT_CONFIGURED_OR_TENANT_MISMATCH"};
    }
    if (!hasDatabaseConfig(process.env)) {
      if (process.env.SOLVEX_ENV === "production" || !this.root.trim() || !path.isAbsolute(this.root)) {
        return {status: "BLOCKED" as const,action: "BLOCKED" as const,version: null,persisted:false,bubbleId:null,
          trainingEligibility:"INELIGIBLE" as const,paradoxCount:0,nodeCount:0,tetherEventCount:0,
          reason:"NEON_DAISY_MEMORY_NOT_CONFIGURED_OR_TENANT_MISMATCH"};
      }
      return captureLearningBubbleFromParadoxRun(input, this.root);
    }
    const stagingRoot = mkdtempSync(path.join(os.tmpdir(),"daisy-neon-capture-"));
    let store: NeonDaisyLearningBubbleStore | undefined;
    try {
      const captured = captureLearningBubbleFromParadoxRun(input,stagingRoot);
      if (!captured.persisted || !captured.bubbleId) return captured;
      const bubble = new LearningBubbleRegistry(new FileLearningBubbleStore(path.join(stagingRoot,sha256(this.tenantId)))).get(captured.bubbleId);
      if (!bubble) throw new Error("DAISY_MEMORY_CAPTURE_STAGING_RECORD_MISSING");
      store = await this.openStore();
      const persistedVersion = await store.save({
        bubbleId:bubble.bubble_id,tenantId:this.tenantId,sourceId:bubble.source.source_id,sourceType:bubble.source.source_type,
        version:bubble.version,content:bubble.content,contentSha256:bubble.content_sha256,
        sourceSha256:bubble.source.source_sha256,capturedContentSha256:bubble.source.captured_content_sha256,
        evidenceRefs:bubble.evidence_refs,verification:"UNREVIEWED",licenseStatus:"UNKNOWN",
        paradoxIds:bubble.paradox_ids,nodeIds:bubble.node_ids,tetherIds:bubble.tether_ids,
        context:bubble.context,history:bubble.history as unknown as Array<Record<string,unknown>>,capturedAt:bubble.source.captured_at,
      });
      const mmataiProcessing = this.tenantId === "daisy-system"
        ? await this.enqueueIndexRebuild(captured.bubbleId, persistedVersion)
        : "NOT_APPLICABLE";
      return { ...captured, version: persistedVersion, action: persistedVersion > 1 ? "REVISED" as const : captured.action, mmataiProcessing };
    } catch (error) {
      return {status:"BLOCKED" as const,action:"BLOCKED" as const,version:null,persisted:false,bubbleId:null,
        trainingEligibility:"INELIGIBLE" as const,paradoxCount:0,nodeCount:0,tetherEventCount:0,
        reason:error instanceof Error?error.message:"NEON_DAISY_MEMORY_CAPTURE_BLOCKED"};
    } finally {
      if (store) await store.close().catch(()=>undefined);
      rmSync(stagingRoot,{recursive:true,force:true});
    }
  }

  async enqueueIndexRebuild(bubbleId: string, version: number): Promise<"QUEUED" | "BLOCKED"> {
    if (this.tenantId !== "daisy-system" || !/^[0-9a-f-]{36}$/i.test(bubbleId) || !Number.isInteger(version) || version < 1) return "BLOCKED";
    try {
      const queue = await NeonMmtiTrackQueue.fromEnvironment();
      await queue.enqueue({tenantId:"daisy-system",track:"RECURSIVE_MEMORY",jobKey:"bubble:"+bubbleId+":v"+version,
        payload:{operation:"REBUILD_MEMORY_INDEX",bubbleId,version},maxAttempts:8});
      return "QUEUED";
    } catch { return "BLOCKED"; }
  }
}
