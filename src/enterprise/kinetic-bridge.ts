import { createHash } from "node:crypto";

export interface KineticEnterpriseCandidate {
  solution: Record<string, unknown>;
  solutionSha256: string;
  paradoxEaterReceipt: Record<string, unknown> | null;
  tetherSummary: Record<string, unknown> | null;
  engineStatus: string;
  remoteVerifier: {
    submitted: boolean;
    accepted: boolean;
    httpStatus?: number;
    assessment?: Record<string, unknown> | null;
    reason?: string;
  };
  kineticProblemId: string;
  kineticJobId: string;
  jitArtifactSha256: string;
  jitArtifactReadbackVerified: true;
  jitArtifactSourceBytes: number;
  jitArtifactSourceSha256: string;
  jitArtifactSource: string;
  supportingDocumentsIncluded: Array<{ id: string; problemId: string; filename: string; mimeType: string; sizeBytes: number; sha256: string; extractedSha256: string }>;
  softwareProject?: unknown;
  jitArtifactExecution: {
    state: "EXECUTED";
    tenantId: string;
    problemId: string;
    artifactSha256: string;
    executionBoundary: "IN_PROCESS_RESTRICTED_TEMPLATE_VM";
    validRecordOutcome: "PASS";
    invalidRecordOutcome: "FAIL";
    requiredEntityCount: number;
    missingFieldRejected: true;
    validDurationMs: number;
    invalidDurationMs: number;
  };
}

export class KineticEnterpriseBridgeUnavailable extends Error {
  constructor(message: string, readonly diagnostics?: Record<string, unknown>) {
    super(message);
    this.name = "KineticEnterpriseBridgeUnavailable";
  }
}

function kineticFailureDiagnostics(payload: Record<string, unknown>, httpStatus: number): Record<string, unknown> {
  const raw = payload.paradoxExecution && typeof payload.paradoxExecution === "object" && !Array.isArray(payload.paradoxExecution)
    ? payload.paradoxExecution as Record<string, unknown> : null;
  const routing = payload.routingAssessment && typeof payload.routingAssessment === "object" && !Array.isArray(payload.routingAssessment)
    ? payload.routingAssessment as Record<string, unknown> : null;
  const tether = payload.tetherNetwork && typeof payload.tetherNetwork === "object" && !Array.isArray(payload.tetherNetwork)
    ? payload.tetherNetwork as Record<string, unknown> : null;
  const activations = Array.isArray(tether?.paradox_activations) ? tether.paradox_activations : [];
  const events = tether?.tether_bubble && typeof tether.tether_bubble === "object" && !Array.isArray(tether.tether_bubble)
    ? (tether.tether_bubble as Record<string, unknown>).events : undefined;
  const tracks = Array.isArray(raw?.tracks) ? raw.tracks.slice(0, 12).map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const track = item as Record<string, unknown>;
    const trace = Array.isArray(track.pathExecutionTrace) ? track.pathExecutionTrace.slice(0, 4).map((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
      const event = entry as Record<string, unknown>;
      return {
        eventId: typeof event.eventId === "string" ? event.eventId : undefined,
        from: typeof event.from === "string" ? event.from : undefined,
        to: typeof event.to === "string" ? event.to : undefined,
        status: typeof event.status === "string" ? event.status : undefined,
      };
    }).filter(Boolean) : [];
    return {
      paradoxCode: typeof track.paradoxCode === "string" ? track.paradoxCode : undefined,
      disposition: typeof track.disposition === "string" ? track.disposition : undefined,
      sourceEventIds: Array.isArray(track.sourceEventIds) ? track.sourceEventIds.filter((v): v is string => typeof v === "string").slice(0, 4) : [],
      executedNodeIds: Array.isArray(track.executedNodeIds) ? track.executedNodeIds.filter((v): v is string => typeof v === "string").slice(0, 4) : [],
      failedNodeIds: Array.isArray(track.failedNodeIds) ? track.failedNodeIds.filter((v): v is string => typeof v === "string").slice(0, 4) : [],
      pathExecutionTrace: trace,
    };
  }).filter(Boolean) : [];
  return {
    httpStatus,
    state: typeof payload.state === "string" ? payload.state : undefined,
    status: typeof payload.status === "string" ? payload.status : undefined,
    reason: typeof payload.reason === "string" ? payload.reason.slice(0, 240) : undefined,
    routingAssessment: routing ? {
      solutionType: typeof routing.solutionType === "string" ? routing.solutionType : undefined,
      primaryKey: typeof routing.primaryKey === "string" ? routing.primaryKey : null,
      secondaryKey: typeof routing.secondaryKey === "string" ? routing.secondaryKey : null,
      executionPath: Array.isArray(routing.executionPath)
        ? routing.executionPath.filter((v): v is string => typeof v === "string").slice(0, 12) : [],
    } : undefined,
    activationDiagnostics: {
      activatedParadoxCount: activations.filter((item) => item && typeof item === "object" && (item as Record<string, unknown>).status === "ACTIVATED").length,
      sourceEventCount: Array.isArray(events) ? events.length : undefined,
    },
    paradoxExecution: raw ? {
      contract: typeof raw.contract === "string" ? raw.contract : undefined,
      status: typeof raw.status === "string" ? raw.status : undefined,
      activatedCount: Array.isArray(raw.activatedParadoxIds) ? raw.activatedParadoxIds.length : undefined,
      executedCount: Array.isArray(raw.executedParadoxIds) ? raw.executedParadoxIds.length : undefined,
      failedParadoxIds: Array.isArray(raw.failedParadoxIds) ? raw.failedParadoxIds.filter((v): v is string => typeof v === "string").slice(0, 24) : [],
      executedNodeIds: Array.isArray(raw.executedNodeIds) ? raw.executedNodeIds.filter((v): v is string => typeof v === "string").slice(0, 12) : [],
      failedNodeIds: Array.isArray(raw.failedNodeIds) ? raw.failedNodeIds.filter((v): v is string => typeof v === "string").slice(0, 12) : [],
      executorCallCount: typeof raw.executorCallCount === "number" ? raw.executorCallCount : undefined,
      tracks,
    } : undefined,
  };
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
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new KineticEnterpriseBridgeUnavailable(`Kinetic ${operation} failed closed with HTTP ${response.status}.`);
  }
  if (!response.ok) {
    const record = payload as Record<string, unknown>;
    const diagnostics = kineticFailureDiagnostics(record, response.status);
    const state = [diagnostics.state, diagnostics.status].filter((v): v is string => typeof v === "string").join("/");
    throw new KineticEnterpriseBridgeUnavailable(
      `Kinetic ${operation} failed closed with HTTP ${response.status}${state ? ` (${state})` : ""}.`,
      diagnostics,
    );
  }
  return payload as Record<string, unknown>;
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

async function executeJitProbe(input: {
  base: URL;
  token: string;
  tenantId: string;
  problemId: string;
  source: string;
  artifactSha256: string;
  record: Record<string, unknown>;
}): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(new URL("/kinetic/jit/execute", input.base), {
      method: "POST",
      headers: {
        authorization: `Bearer ${input.token}`,
        "content-type": "application/json",
        accept: "application/json",
        "x-solvex-tenant-id": input.tenantId,
      },
      body: JSON.stringify({
        problemId: input.problemId,
        tenantId: input.tenantId,
        source: input.source,
        expectedSha256: input.artifactSha256,
        record: input.record,
      }),
      signal: AbortSignal.timeout(20_000),
      redirect: "error",
    });
  } catch {
    throw new KineticEnterpriseBridgeUnavailable("Kinetic exact-artifact validator execution could not be reached; Stage 6 is blocked.");
  }
  return responseJson(response, 64 * 1024, "JIT validator execution");
}

/** Run Kinetic through its service-authenticated route and verify exact private JIT readback.
 * Raw source remains in worker memory and is never copied into customer evidence.
 */
export async function runKineticEnterpriseCandidate(input: {
  title: string;
  description: string;
  category: string;
  tenantId: string;
  enterpriseProblemId?: string;
  enterpriseJobId?: string;
  industry?: string; constraints?: string[]; expected_outcome?: string | null;
  engineering_spec?: Record<string, string>;
  documents?: Array<{id:string;problemId:string;filename:string;mimeType:string;sizeBytes:number;sha256:string;extractionStatus:string;extractedSha256:string|null;text:string}>;
}): Promise<KineticEnterpriseCandidate> {
  const base = baseUrl();
  const token = executionToken();
  const documents = input.documents ?? [];
  if (documents.length > 5 || (documents.length > 0 && (!input.enterpriseProblemId || !input.enterpriseJobId))) {
    throw new KineticEnterpriseBridgeUnavailable("Supporting documents are not bound to one enterprise problem and job.");
  }
  for (const document of documents) {
    if (document.problemId !== input.enterpriseProblemId || document.extractionStatus !== "EXTRACTED" ||
        !/^[a-f0-9]{64}$/.test(document.sha256) || !/^[a-f0-9]{64}$/.test(document.extractedSha256 ?? "") ||
        sha256(document.text) !== document.extractedSha256) {
      throw new KineticEnterpriseBridgeUnavailable("Supporting-document association or extracted-content digest is invalid.");
    }
  }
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
  const result = await responseJson(response, 24 * 1024 * 1024, "execution");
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
  const association = universalEngine?.enterpriseAssociation && typeof universalEngine.enterpriseAssociation === "object" && !Array.isArray(universalEngine.enterpriseAssociation)
    ? universalEngine.enterpriseAssociation as Record<string, unknown> : null;
  const documentReceipt = Array.isArray(universalEngine?.supportingDocumentReceipt) ? universalEngine.supportingDocumentReceipt : [];
  if ((input.enterpriseProblemId && association?.problemId !== input.enterpriseProblemId) ||
      (input.enterpriseJobId && association?.jobId !== input.enterpriseJobId) || documentReceipt.length !== documents.length) {
    throw new KineticEnterpriseBridgeUnavailable("Kinetic did not confirm the same enterprise problem/job and supporting-document set.");
  }
  const supportingDocumentsIncluded = documents.map((document, index) => {
    const receipt = documentReceipt[index] as Record<string, unknown> | null;
    if (!receipt || receipt.id !== document.id || receipt.problemId !== document.problemId ||
        receipt.filename !== document.filename || receipt.mimeType !== document.mimeType || receipt.sizeBytes !== document.sizeBytes ||
        receipt.sha256 !== document.sha256 || receipt.extractedSha256 !== document.extractedSha256 ||
        receipt.extractionStatus !== "EXTRACTED" || receipt.includedInSolutionJob !== true || receipt.independentlyVerified !== false) {
      throw new KineticEnterpriseBridgeUnavailable("Kinetic supporting-document inclusion receipt failed exact metadata and digest checks.");
    }
    return { id: document.id, problemId: document.problemId, filename: document.filename, mimeType: document.mimeType,
      sizeBytes: document.sizeBytes, sha256: document.sha256, extractedSha256: document.extractedSha256! };
  });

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

  const rawRequiredEntities = artifact.requiredEntities;
  if (!Array.isArray(rawRequiredEntities) || rawRequiredEntities.length < 1 || rawRequiredEntities.length > 40 ||
      rawRequiredEntities.some(value => typeof value !== "string")) {
    throw new KineticEnterpriseBridgeUnavailable("Kinetic JIT readback omitted a bounded, valid required-entity contract.");
  }
  const requiredEntities = rawRequiredEntities as string[];
  if (new Set(requiredEntities).size !== requiredEntities.length ||
      requiredEntities.some(key => !key.trim() || key.length > 128 || ["__proto__", "prototype", "constructor"].includes(key))) {
    throw new KineticEnterpriseBridgeUnavailable("Kinetic JIT readback omitted a bounded, valid required-entity contract.");
  }

  const completeRecord = Object.fromEntries(requiredEntities.map(key => [key, "SOLVEX_ENTERPRISE_WORKER_PROBE"]));
  const validExecution = await executeJitProbe({
    base, token, tenantId: input.tenantId, problemId: kineticProblemId,
    source, artifactSha256: jitArtifactSha256, record: completeRecord,
  });
  const missingKey = requiredEntities[0];
  const incompleteRecord = { ...completeRecord };
  delete incompleteRecord[missingKey];
  const invalidExecution = await executeJitProbe({
    base, token, tenantId: input.tenantId, problemId: kineticProblemId,
    source, artifactSha256: jitArtifactSha256, record: incompleteRecord,
  });
  const validExecutionPassed =
    validExecution.state === "EXECUTED" &&
    validExecution.testType === "GENERATED_VALIDATOR_CONTRACT" &&
    validExecution.testOutcome === "PASS" &&
    validExecution.result === "ACCEPTED" &&
    validExecution.problemId === kineticProblemId &&
    validExecution.tenantId === input.tenantId &&
    validExecution.artifactSha256 === jitArtifactSha256 &&
    validExecution.executionBoundary === "IN_PROCESS_RESTRICTED_TEMPLATE_VM" &&
    validExecution.factualVerification === "UNVERIFIED" &&
    validExecution.independentVerification === "UNVERIFIED" &&
    validExecution.productionAuthorized === false &&
    validExecution.delivery === "BLOCKED" &&
    Array.isArray(validExecution.missing) && validExecution.missing.length === 0 &&
    typeof validExecution.durationMs === "number" && Number.isFinite(validExecution.durationMs);
  const missingFieldRejected =
    invalidExecution.state === "EXECUTED" &&
    invalidExecution.testType === "GENERATED_VALIDATOR_CONTRACT" &&
    invalidExecution.testOutcome === "FAIL" &&
    invalidExecution.result === "REJECTED" &&
    invalidExecution.problemId === kineticProblemId &&
    invalidExecution.tenantId === input.tenantId &&
    invalidExecution.artifactSha256 === jitArtifactSha256 &&
    invalidExecution.executionBoundary === "IN_PROCESS_RESTRICTED_TEMPLATE_VM" &&
    invalidExecution.factualVerification === "UNVERIFIED" &&
    invalidExecution.independentVerification === "UNVERIFIED" &&
    invalidExecution.productionAuthorized === false &&
    invalidExecution.delivery === "BLOCKED" &&
    Array.isArray(invalidExecution.missing) && invalidExecution.missing.includes(missingKey) &&
    typeof invalidExecution.durationMs === "number" && Number.isFinite(invalidExecution.durationMs);
  if (!validExecutionPassed || !missingFieldRejected) {
    throw new KineticEnterpriseBridgeUnavailable("Exact tenant-bound JIT validator failed its complete-record or missing-field execution probe.");
  }
  const jitArtifactExecution: KineticEnterpriseCandidate["jitArtifactExecution"] = {
    state: "EXECUTED",
    tenantId: input.tenantId,
    problemId: kineticProblemId,
    artifactSha256: jitArtifactSha256,
    executionBoundary: "IN_PROCESS_RESTRICTED_TEMPLATE_VM",
    validRecordOutcome: "PASS",
    invalidRecordOutcome: "FAIL",
    requiredEntityCount: requiredEntities.length,
    missingFieldRejected: true,
    validDurationMs: Number(validExecution.durationMs),
    invalidDurationMs: Number(invalidExecution.durationMs),
  };

  const remoteVerifierRecord = result.remoteVerifier && typeof result.remoteVerifier === "object" && !Array.isArray(result.remoteVerifier)
    ? result.remoteVerifier as Record<string, unknown> : null;
  const remoteVerifierAssessment = remoteVerifierRecord?.assessment && typeof remoteVerifierRecord.assessment === "object" && !Array.isArray(remoteVerifierRecord.assessment)
    ? remoteVerifierRecord.assessment as Record<string, unknown> : null;
  const remoteVerifier: KineticEnterpriseCandidate["remoteVerifier"] = {
    submitted: remoteVerifierRecord?.submitted === true,
    accepted: remoteVerifierRecord?.accepted === true,
    ...(typeof remoteVerifierRecord?.httpStatus === "number" ? { httpStatus: remoteVerifierRecord.httpStatus } : {}),
    ...(remoteVerifierRecord && Object.prototype.hasOwnProperty.call(remoteVerifierRecord, "assessment")
      ? { assessment: remoteVerifierAssessment } : {}),
    ...(typeof remoteVerifierRecord?.reason === "string" ? { reason: remoteVerifierRecord.reason.slice(0, 200) } : {}),
  };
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
    remoteVerifier,
    kineticProblemId,
    kineticJobId,
    jitArtifactSha256,
    jitArtifactReadbackVerified: true,
    jitArtifactSourceBytes: sourceBytes,
    jitArtifactSourceSha256: sourceSha256,
    jitArtifactSource: source,
    supportingDocumentsIncluded,
    ...(result.softwareProject !== undefined ? { softwareProject: result.softwareProject } : {}),
    jitArtifactExecution,
  };
}
