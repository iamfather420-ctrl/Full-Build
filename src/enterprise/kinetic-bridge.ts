import { createHash } from "node:crypto";

export interface KineticEnterpriseCandidate {
  solution: Record<string, unknown>;
  solutionSha256: string;
  paradoxEaterReceipt: Record<string, unknown> | null;
  tetherSummary: Record<string, unknown> | null;
  engineStatus: string;
  kineticProblemId: string;
  kineticJobId: string;
  jitArtifactSha256: string;
  jitArtifactReadbackVerified: true;
  jitArtifactSourceBytes: number;
  jitArtifactSourceSha256: string;
}

export class KineticEnterpriseBridgeUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KineticEnterpriseBridgeUnavailable";
  }
}

function baseUrl(): URL {
  const raw = process.env.SOLVEX_KINETIC_URL?.trim() ?? "";
  if (!raw) throw new KineticEnterpriseBridgeUnavailable("SOLVEX_KINETIC_URL is not configured; enterprise execution is blocked.");
  let base: URL;
  try { base = new URL(raw); }
  catch { throw new KineticEnterpriseBridgeUnavailable("SOLVEX_KINETIC_URL is invalid."); }
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash) {
    throw new KineticEnterpriseBridgeUnavailable("Kinetic endpoint must be a credential-free HTTPS origin.");
  }
  return base;
}

function executionToken(): string {
  const token = process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN?.trim() ?? "";
  if (token.length < 32) {
    throw new KineticEnterpriseBridgeUnavailable("SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN is not configured; service-to-service Kinetic execution is blocked.");
  }
  return token;
}

async function responseJson(response: Response, maxBytes: number, operation: string): Promise<Record<string, unknown>> {
  const raw = await response.text();
  if (Buffer.byteLength(raw, "utf8") > maxBytes) {
    throw new KineticEnterpriseBridgeUnavailable(`Kinetic ${operation} response exceeded the ${maxBytes}-byte limit.`);
  }
  let payload: unknown;
  try { payload = JSON.parse(raw); }
  catch { throw new KineticEnterpriseBridgeUnavailable(`Kinetic ${operation} returned invalid JSON.`); }
  if (!response.ok || !payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new KineticEnterpriseBridgeUnavailable(`Kinetic ${operation} failed closed with HTTP ${response.status}.`);
  }
  return payload as Record<string, unknown>;
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Run Kinetic through its service-authenticated route and verify exact private JIT readback.
 * Raw source remains in worker memory and is never copied into customer evidence.
 */
export async function runKineticEnterpriseCandidate(input: {
  title: string;
  description: string;
  category: string;
  tenantId: string;
}): Promise<KineticEnterpriseCandidate> {
  const base = baseUrl();
  const token = executionToken();
  const headers = {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
    accept: "application/json",
    "x-solvex-tenant-id": input.tenantId,
  };
  let response: Response;
  try {
    response = await fetch(new URL("/kinetic/internal/execute", base), {
      method: "POST",
      headers,
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(30_000),
      redirect: "error",
    });
  } catch {
    throw new KineticEnterpriseBridgeUnavailable("Kinetic service execution endpoint could not be reached; enterprise execution is blocked.");
  }
  const result = await responseJson(response, 256 * 1024, "execution");
  if (result.success !== true || result.status !== "SOLUTION_GENERATED_DISTRIBUTION_BLOCKED" ||
      !result.solution || typeof result.solution !== "object" || Array.isArray(result.solution)) {
    throw new KineticEnterpriseBridgeUnavailable("Kinetic candidate failed its expected distribution-blocked response contract.");
  }
  const solution = result.solution as Record<string, unknown>;
  const serialized = JSON.stringify(solution);
  if (Buffer.byteLength(serialized, "utf8") > 24 * 1024) {
    throw new KineticEnterpriseBridgeUnavailable("Kinetic solution exceeds the enterprise evidence receipt limit.");
  }
  const universalEngine = result.universalEngine && typeof result.universalEngine === "object" && !Array.isArray(result.universalEngine)
    ? result.universalEngine as Record<string, unknown> : null;
  const kineticProblemId = typeof universalEngine?.problemId === "string" ? universalEngine.problemId : "";
  const kineticJobId = typeof universalEngine?.jobId === "string" ? universalEngine.jobId : "";
  const jitArtifactSha256 = typeof universalEngine?.jitArtifactSha256 === "string" ? universalEngine.jitArtifactSha256.toLowerCase() : "";
  if (!/^PRB-[a-f0-9]{24}$/.test(kineticProblemId) ||
      !/^JOB-[a-f0-9]{24}$/.test(kineticJobId) ||
      !/^[a-f0-9]{64}$/.test(jitArtifactSha256)) {
    throw new KineticEnterpriseBridgeUnavailable("Kinetic response omitted its tenant-bound JIT problem reference or artifact digest.");
  }

  let artifactResponse: Response;
  try {
    artifactResponse = await fetch(new URL(`/kinetic/jit/artifacts/${encodeURIComponent(kineticProblemId)}`, base), {
      method: "GET",
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/json",
        "x-solvex-tenant-id": input.tenantId,
      },
      signal: AbortSignal.timeout(20_000),
      redirect: "error",
    });
  } catch {
    throw new KineticEnterpriseBridgeUnavailable("Kinetic JIT artifact readback could not be reached; artifact verification is blocked.");
  }
  const artifact = await responseJson(artifactResponse, 256 * 1024, "JIT artifact readback");
  const source = typeof artifact.source === "string" ? artifact.source : "";
  const sourceSha256 = source ? sha256(source) : "";
  const sourceBytes = Buffer.byteLength(source, "utf8");
  if (artifact.contract !== "SOLVEX_JIT_SOURCE_READBACK_V1" ||
      artifact.problemId !== kineticProblemId ||
      artifact.tenantId !== input.tenantId ||
      artifact.artifactSha256 !== jitArtifactSha256 ||
      artifact.contentType !== "text/javascript" ||
      artifact.delivery !== "SANDBOX_REVIEW_ONLY" ||
      artifact.productionAuthorized !== false ||
      !source || sourceBytes > 192 * 1024 ||
      sourceSha256 !== jitArtifactSha256) {
    throw new KineticEnterpriseBridgeUnavailable("Kinetic JIT source readback failed tenant, delivery, size, or SHA-256 verification.");
  }

  const paradoxEaterReceipt = result.paradoxEater && typeof result.paradoxEater === "object" && !Array.isArray(result.paradoxEater)
    ? result.paradoxEater as Record<string, unknown> : null;
  const tether = result.tetherNetwork && typeof result.tetherNetwork === "object" && !Array.isArray(result.tetherNetwork)
    ? result.tetherNetwork as Record<string, unknown> : null;
  const tetherSummary = tether ? {
    paradoxesConsidered: tether.paradoxesConsidered,
    paradoxesActivated: tether.paradoxesActivated,
    canonicalNodeCount: tether.canonicalNodeCount,
    activatedNodeCount: tether.activatedNodeCount,
    eventLinkCount: Array.isArray(tether.eventLinks) ? tether.eventLinks.length : undefined,
  } : null;
  return {
    solution,
    solutionSha256: sha256(serialized),
    paradoxEaterReceipt,
    tetherSummary,
    engineStatus: typeof (result.engine as Record<string, unknown> | undefined)?.status === "string"
      ? String((result.engine as Record<string, unknown>).status) : "UNKNOWN",
    kineticProblemId,
    kineticJobId,
    jitArtifactSha256,
    jitArtifactReadbackVerified: true,
    jitArtifactSourceBytes: sourceBytes,
    jitArtifactSourceSha256: sourceSha256,
  };
}
