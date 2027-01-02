import { randomUUID } from "node:crypto";
import type { IndependentProductVerdict } from "./marketplace-product-verifier.js";
import type { MarketplaceComputedPrice } from "./marketplace-pricing-engine.js";
import type { IsolatedExecutionReceipt } from "./marketplace-isolated-execution.js";
import type { ProductCheckReport } from "./marketplace-product-checks.js";

export type MarketplaceLifecycleState =
  | "GENERATED"
  | "INDEPENDENTLY_VERIFIED"
  | "TERMINAL_VERIFIABLE"
  | "PRICE_COMPUTED_AWAITING_POLICY_APPROVAL"
  | "AWAITING_LICENSE_POLICY"
  | "ELIGIBLE"
  | "PUBLISHED"
  | "WITHDRAWN"
  | "FAILED";

export interface MarketplaceArtifactRecord {
  artifactId: string;
  tenantId: string;
  jobId: string;
  version: number;
  format: string;
  category: string;
  platform: string;
  displayName: string;
  description: string;
  artifactSha256: string;
  sourceSha256: string;
  sizeBytes: number;
  bytes: Uint8Array;
  provenance: {
    generatorId: string;
    createdAt: string;
    sourceDigest: string;
  };
}

export interface MarketplaceLearningRecord {
  id: string;
  tenantId: string;
  jobId: string;
  artifactSha256: string;
  stage: string;
  outcome: "FAILED" | "BLOCKED";
  diagnostics: string[];
  remainingLimitations: string[];
  nextImprovementOpportunities: string[];
  evidenceSha256: string;
  createdAt: string;
}

export interface MarketplaceLifecycleRecord {
  productId: string;
  slug: string;
  tenantId: string;
  jobId: string;
  candidateId: string | null;
  state: MarketplaceLifecycleState;
  artifact: MarketplaceArtifactRecord;
  execution: IsolatedExecutionReceipt | null;
  checks: ProductCheckReport | null;
  verdict: IndependentProductVerdict | null;
  price: MarketplaceComputedPrice | null;
  listedPriceCents: number | null;
  currency: string | null;
  licenseClass: string | null;
  publicationBlockedReasons: string[];
  /**
   * Real publication timestamp, recorded at the ELIGIBLE -> PUBLISHED
   * transition and persisted in marketplace_canonical_products.record_json.
   * Null/absent for unpublished and legacy published records; never
   * derived from updatedAt.
   */
  publishedAt?: string | null;
  versionHistory: Array<{
    version: number;
    artifactSha256: string;
    sourceSha256: string;
    state: MarketplaceLifecycleState;
    verified: boolean;
    recordedAt: string;
  }>;
  versionArtifacts: Record<string, MarketplaceArtifactRecord>;
  updatedAt: string;
}

const records = new Map<string, MarketplaceLifecycleRecord>();
const learning: MarketplaceLearningRecord[] = [];

function key(tenantId: string, jobId: string): string {
  return `${tenantId}:${jobId}`;
}

export function resetMarketplaceLifecycleStore(): void {
  records.clear();
  learning.length = 0;
}

export function replaceMarketplaceLifecycleStore(
  nextRecords: MarketplaceLifecycleRecord[],
  nextLearning: MarketplaceLearningRecord[],
): void {
  records.clear();
  learning.length = 0;
  for (const record of nextRecords) {
    records.set(key(record.tenantId, record.jobId), record);
  }
  learning.push(...nextLearning);
}

export function snapshotMarketplaceLifecycleStore(): {
  records: MarketplaceLifecycleRecord[];
  learning: MarketplaceLearningRecord[];
} {
  return {
    records: [...records.values()],
    learning: [...learning],
  };
}

export function putLifecycleRecord(record: MarketplaceLifecycleRecord): MarketplaceLifecycleRecord {
  records.set(key(record.tenantId, record.jobId), record);
  return record;
}

export function getLifecycleByJob(tenantId: string, jobId: string): MarketplaceLifecycleRecord | null {
  return records.get(key(tenantId, jobId)) ?? null;
}

export function getLifecycleByProductId(productId: string): MarketplaceLifecycleRecord | null {
  for (const record of records.values()) {
    if (record.productId === productId || record.slug === productId) return record;
  }
  return null;
}

export function listLifecycleRecords(tenantId?: string): MarketplaceLifecycleRecord[] {
  return [...records.values()].filter(record => !tenantId || record.tenantId === tenantId);
}

export function listPublishedLifecycleRecords(): MarketplaceLifecycleRecord[] {
  return [...records.values()].filter(record => record.state === "PUBLISHED");
}

export function appendLearningRecord(input: Omit<MarketplaceLearningRecord, "id" | "createdAt">): MarketplaceLearningRecord {
  const record: MarketplaceLearningRecord = {
    ...input,
    id: randomUUID(),
    createdAt: new Date().toISOString(),
  };
  learning.push(record);
  return record;
}

export function listLearningRecords(tenantId?: string): MarketplaceLearningRecord[] {
  return learning.filter(record => !tenantId || record.tenantId === tenantId);
}
