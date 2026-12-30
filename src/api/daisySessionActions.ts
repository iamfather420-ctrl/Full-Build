import { projectKineticResultForCustomer } from "./daisyKineticCustomerReceipt.js";

async function loadMarketplaceCatalog(): Promise<unknown[]> {
  const modulePath = "../enterprise/marketplace-catalog.js";
  const catalog = await import(modulePath) as { listPublishedMarketplaceCatalog: () => Promise<unknown[]> };
  return catalog.listPublishedMarketplaceCatalog();
}

async function loadTenantJob(tenantId: string, jobId: string): Promise<Record<string, unknown> | null> {
  const modulePath = "../enterprise/solution-jobs.js";
  const jobs = await import(modulePath) as {
    getEnterpriseSolutionJob: (principal: { tenantId: string }, jobId: string) => Promise<Record<string, unknown> | null>;
  };
  return jobs.getEnterpriseSolutionJob({ tenantId }, jobId);
}

export type DaisyActionName =
  | "submit_problem"
  | "check_job"
  | "get_receipt"
  | "get_artifact"
  | "marketplace_lookup";

export type DaisyActionRequest = {
  action: DaisyActionName;
  customerConfirmed?: boolean;
  title?: string;
  description?: string;
  category?: string;
  constraints?: string[];
  jobId?: string;
  problemId?: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function executeDaisySessionAction(input: {
  tenantId: string;
  request: DaisyActionRequest;
  lastReceipt: Record<string, unknown> | null;
}): Promise<Record<string, unknown>> {
  const { tenantId, request } = input;
  if (request.action === "submit_problem") {
    if (request.customerConfirmed !== true) {
      return {
        ok: false,
        code: "EXPLICIT_REVIEWED_SUBMISSION_REQUIRED",
        message: "A reviewed problem with an explicit customer confirmation is required.",
        toolExecution: "NOT_PERFORMED",
      };
    }
    const title = request.title?.trim() ?? "";
    const description = request.description?.trim() ?? "";
    if (!title || description.length < 20) {
      return {
        ok: false,
        code: "INVALID_PROBLEM_SUBMISSION",
        message: "A title and a description of at least 20 characters are required.",
        toolExecution: "NOT_PERFORMED",
      };
    }
    const kinetic = await import("../../artifacts/api-server/src/routes/kinetic_native.js");
    const result = await kinetic.runCanonicalKineticProblem(tenantId, {
      title,
      description,
      category: request.category,
      constraints: request.constraints,
    });
    const receipt = projectKineticResultForCustomer(result.status, result.body);
    return {
      ok: result.status === 200 && receipt.success === true,
      httpStatus: result.status,
      action: "submit_problem",
      receipt,
      toolExecution: "CANONICAL_KINETIC_PROBLEM_LIFECYCLE",
      releaseAuthorized: false,
    };
  }

  if (request.action === "marketplace_lookup") {
    try {
      const products = await loadMarketplaceCatalog();
      return {
        ok: true,
        action: "marketplace_lookup",
        state: "AUTHORITATIVE_PUBLISHED_CATALOG",
        products,
        execution_authorized: false,
        informationClass: "INFORMATION_NOT_EVIDENCE",
      };
    } catch {
      return {
        ok: false,
        action: "marketplace_lookup",
        code: "AUTHORITATIVE_CATALOG_UNAVAILABLE",
        products: [],
        execution_authorized: false,
      };
    }
  }

  const jobId = request.jobId?.trim() ?? "";
  if (!UUID.test(jobId)) {
    if (request.action === "get_receipt" && input.lastReceipt) {
      return {
        ok: true,
        action: "get_receipt",
        receipt: input.lastReceipt,
        source: "SESSION_LAST_CONFIRMED_KINETIC_RECEIPT",
      };
    }
    return {
      ok: false,
      code: "INVALID_SOLUTION_JOB_ID",
      message: "A real tenant-scoped job id is required. No receipt was invented.",
    };
  }

  try {
    const job = await loadTenantJob(tenantId, jobId);
    if (!job) {
      return { ok: false, code: "SOLUTION_JOB_NOT_FOUND", jobId };
    }
    if (request.action === "check_job") {
      return {
        ok: true,
        action: "check_job",
        job,
        publication_authorization: "NOT_GRANTED",
      };
    }
    if (request.action === "get_receipt") {
      return {
        ok: true,
        action: "get_receipt",
        jobId,
        stages: (job as { stages?: unknown }).stages ?? [],
        status: (job as { status?: unknown }).status ?? null,
        source: "TENANT_SCOPED_SOLUTION_JOB",
      };
    }
    const artifactId = (job as { jit_candidate_id?: unknown }).jit_candidate_id ?? null;
    const artifactSha256 = (job as { jit_candidate_sha256?: unknown }).jit_candidate_sha256 ?? null;
    if (!artifactId || !artifactSha256) {
      return {
        ok: false,
        action: "get_artifact",
        code: "ARTIFACT_NOT_AVAILABLE",
        jobId,
        message: "No verified artifact is recorded for this job. Nothing was invented.",
      };
    }
    return {
      ok: true,
      action: "get_artifact",
      jobId,
      artifactId,
      artifactSha256,
      artifactFormat: (job as { jit_candidate_format?: unknown }).jit_candidate_format ?? null,
      bytes: null,
      releaseAuthorized: false,
    };
  } catch {
    return {
      ok: false,
      code: "PERSISTENCE_BLOCKED",
      message: "Enterprise job state could not be read. No progress was invented.",
    };
  }
}
