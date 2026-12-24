import { createHash } from "node:crypto";
import path from "node:path";
import { FileLearningBubbleStore } from "../../../src/brain/FileLearningBubbleStore.ts";
import { LearningBubbleRegistry, type LearningBubble } from "../../../src/brain/LearningBubbleRegistry.ts";

export interface DaisyMemoryRecall {
  status: "AVAILABLE" | "EMPTY" | "NOT_CONFIGURED" | "BLOCKED";
  count: number;
  memories: Array<{
    bubbleId: string;
    version: number;
    content: string;
    verification: LearningBubble["verification"];
    licenseStatus: LearningBubble["license_status"];
    trainingEligibility: LearningBubble["training_eligibility"];
    sourceType: string;
    updatedAt: string;
  }>;
  reason?: string;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function terms(value: string): string[] {
  return [...new Set(value.toLocaleLowerCase().match(/[a-z0-9]{3,}/g) ?? [])];
}

/**
 * Reads only Daisy's own tenant-partitioned Learning Bubble directory.
 * Retrieved memories are always passed to inference as untrusted context.
 */
export class DaisyPersistentMemory {
  constructor(
    private readonly root = process.env.DAISY_LEARNING_BUBBLE_DIR ?? "",
    private readonly tenantId = process.env.DAISY_TENANT_ID ?? "local-daisy-os",
  ) {}

  recall(query: string, limit = 5): DaisyMemoryRecall {
    if (!this.root.trim() || !path.isAbsolute(this.root)) {
      return { status: "NOT_CONFIGURED", count: 0, memories: [], reason: "PERSISTENT_MEMORY_PATH_NOT_CONFIGURED" };
    }
    if (!this.tenantId.trim() || !query.trim()) {
      return { status: "BLOCKED", count: 0, memories: [], reason: "MEMORY_TENANT_AND_QUERY_REQUIRED" };
    }
    try {
      const tenantPartition = sha256(this.tenantId);
      const registry = new LearningBubbleRegistry(new FileLearningBubbleStore(path.join(this.root, tenantPartition)));
      const queryTerms = terms(query);
      const ranked = registry.list().map((bubble) => {
        const content = bubble.content.slice(0, 32_000);
        const searchable = [
          content,
          bubble.source.source_type,
          ...(bubble.paradox_ids ?? []),
          ...(bubble.node_ids ?? []),
          ...(bubble.tether_ids ?? []),
        ].join(" ");
        const memoryTerms = new Set(terms(searchable));
        const score = queryTerms.reduce((total, term) => total + (memoryTerms.has(term) ? 1 : 0), 0);
        return { bubble, content, score };
      }).filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score || b.bubble.updated_at.localeCompare(a.bubble.updated_at))
        .slice(0, Math.max(1, Math.min(10, limit)));

      const memories = ranked.map(({ bubble, content }) => ({
        bubbleId: bubble.bubble_id,
        version: bubble.version,
        content: content.slice(0, 1800),
        verification: bubble.verification,
        licenseStatus: bubble.license_status,
        trainingEligibility: bubble.training_eligibility,
        sourceType: bubble.source.source_type,
        updatedAt: bubble.updated_at,
      }));
      return { status: memories.length ? "AVAILABLE" : "EMPTY", count: memories.length, memories };
    } catch {
      return { status: "BLOCKED", count: 0, memories: [], reason: "PERSISTENT_MEMORY_READ_FAILED" };
    }
  }
}
