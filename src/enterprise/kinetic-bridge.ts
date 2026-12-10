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
}

export class KineticEnterpriseBridgeUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KineticEnterpriseBridgeUnavailable";
  }
}

function endpoint(): URL {
  const raw = process.env.SOLVEX_KINETIC_URL?.trim() ?? "";
  if (!raw) throw new KineticEnterpriseBridgeUnavailable("SOLVEX_KINETIC_URL is not configured; enterprise execution is blocked.");
  let base: URL;
  try { base = new URL(raw); }
  catch { throw new KineticEnterpriseBridgeUnavailable("SOLVEX_KINETIC_URL is invalid."); }
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash) {
    throw new KineticEnterpriseBridgeUnavailable("Kinetic endpoint must be a credential-free HTTPS origin.");
  }
  return new URL("/kinetic/solve", base);
}

/** Run the already-deployed Kinetic engine and bind its complete candidate into stage-one evidence. */
export async function runKineticEnterpriseCandidate(input: {
  title: string;
  description: string;
  category: string;
  tenantId: string;
}): Promise<KineticEnterpriseCandidate> {
  const target = endpoint();
  let response: Response;
  try {
    response = await fetch(target, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(30_000),
      redirect: "error",
    });
  } catch {
    throw new KineticEnterpriseBridgeUnavailable("Kinetic engine could not be reached; enterprise execution is blocked.");
  }
  const raw = await response.text();
  if (raw.length > 256 * 1024) throw new KineticEnterpriseBridgeUnavailable("Kinetic response exceeded the 256 KiB limit.");
  let payload: unknown;
  try { payload = JSON.parse(raw); }
  catch { throw new KineticEnterpriseBridgeUnavailable("Kinetic engine returned invalid JSON."); }
  if (!response.ok || !payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new KineticEnterpriseBridgeUnavailable("Kinetic engine did not return a successful candidate.");
  }
  const result = payload as Record<string, unknown>;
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
  const jitArtifactSha256 = typeof universalEngine?.jitArtifactSha256 === "string" ? universalEngine.jitArtifactSha256 : "";
  if (!/^PRB-[a-f0-9]{24}$/.test(kineticProblemId) ||
      !/^JOB-[a-f0-9]{24}$/.test(kineticJobId) ||
      !/^[a-f0-9]{64}$/.test(jitArtifactSha256)) {
    throw new KineticEnterpriseBridgeUnavailable("Kinetic response omitted its tenant-bound JIT problem reference or artifact digest.");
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
    solutionSha256: createHash("sha256").update(serialized).digest("hex"),
    paradoxEaterReceipt,
    tetherSummary,
    engineStatus: typeof (result.engine as Record<string, unknown> | undefined)?.status === "string"
      ? String((result.engine as Record<string, unknown>).status) : "UNKNOWN",
    kineticProblemId,
    kineticJobId,
    jitArtifactSha256,
  };
}
