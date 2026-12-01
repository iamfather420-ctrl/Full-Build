export interface CustomerStageProjection {
  stage_number: number;
  stage_name: string;
  status: string;
  customer_evidence: Record<string, unknown> | { redaction_withheld: true };
  reason: string | null;
}

const UNSAFE_KEY = /secret|token|password|credential|private.?key|authorization|internal.?reasoning|raw.?source|source.?code|prompt|email/i;

function evidenceIsCustomerSafe(value: unknown, depth = 0): boolean {
  if (depth > 8) return false;
  if (Array.isArray(value)) {
    return value.length <= 100 && value.every(item => evidenceIsCustomerSafe(item, depth + 1));
  }
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).every(([key, child]) =>
      !UNSAFE_KEY.test(key) && evidenceIsCustomerSafe(child, depth + 1));
  }
  if (typeof value === "string") {
    return !(/\bBearer\s+\S+/i.test(value) || /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(value));
  }
  return true;
}

/**
 * Customer projection of a tenant-scoped job. Worker identity, image digest,
 * and source hashes are omitted. Publication is never granted here.
 */
export function projectEnterpriseCustomerEvidence(job: {
  id: unknown;
  problem_id: unknown;
  status: unknown;
  stages?: unknown;
}): {
  job_id: string;
  problem_id: string;
  status: string;
  publication_authorized: false;
  marketplace_authorized: false;
  business_claim_proven: false;
  stages: CustomerStageProjection[];
} {
  const stages = Array.isArray(job.stages) ? job.stages : [];
  return {
    job_id: String(job.id),
    problem_id: String(job.problem_id),
    status: String(job.status),
    publication_authorized: false,
    marketplace_authorized: false,
    business_claim_proven: false,
    stages: stages.map(stage => {
      const row = stage as Record<string, unknown>;
      const evidence = row.customer_evidence;
      return {
        stage_number: Number(row.stage_number),
        stage_name: String(row.stage_name ?? ""),
        status: String(row.status ?? ""),
        customer_evidence: evidenceIsCustomerSafe(evidence) && evidence && typeof evidence === "object" && !Array.isArray(evidence)
          ? evidence as Record<string, unknown>
          : { redaction_withheld: true },
        reason: typeof row.reason === "string" ? row.reason : null,
      };
    }),
  };
}
