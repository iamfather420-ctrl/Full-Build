import { Router, type Request, type Response, type NextFunction } from "express";
import { createHash, timingSafeEqual } from "node:crypto";
import { authMiddleware } from "../middlewares/authMiddleware";
import { previewUniversalConnector, UniversalConnectorError } from "../lib/universal-system-connector";
import { triggerConsensusProbe } from "../lib/workers";
import { resolveHeuristic, kernelStatus, type ParadoxState } from "../lib/heuristic-kernel";
import { createCrystalClearManifest } from "../lib/crystal-clear-gate";
import { ingestWithParadoxEater, ingestUniversalTriggers } from "../lib/paradox-eater";
import { coerceUniversalSubmission, executeGeneratedValidator, readBackUniversalReceipt, solveUniversally, submitConfiguredVerifier, UniversalSubmissionError } from "../lib/universal-solution-engine";
import { refuseUnverifiedLearningAdmission } from "../../../../src/brain/ParadoxTrackSession";
import { captureLearningBubbleFromParadoxRun } from "../lib/learning-bubble-capture";
import { runSourceBackedParadoxExecutions, type ActivatedParadoxExecutionReceipt } from "../../../../src/brain/ActivatedParadoxExecution";
import { sandboxSkipped, verifySolutionOnly, type SandboxPacket } from "../lib/solution-sandbox-verification";
import { sealCustomerProof } from "../lib/customer-proof-terminal";
import { customerWorkspacePage } from "../lib/customer-workspace";
import { buildCandidateSolutionSoftwareProject, buildSolvexAndroidSoftwareProject } from "../lib/solution-project-generator";

const router = Router();
const ENTERPRISE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function requireTenantSession(req: Request, res: Response, next: NextFunction): void {
  // KINETIC_TEST_MODE prevents the server from listening; this identity hook
  // is available only to isolated HTTP tests, never to a running service.
  if (process.env.KINETIC_TEST_MODE === "true") {
    const tenantId = req.header("x-solvex-test-tenant-id")?.trim() ?? "";
    if (!/^[A-Za-z0-9:_-]{1,80}$/.test(tenantId)) {
      res.status(401).json({ state: "AUTHENTICATED_TENANT_REQUIRED", releaseAuthorized: false });
      return;
    }
    req.tenantClaims = { tenant_id: tenantId, user_id: "kinetic-test-user", role: "CUSTOMER" };
    next();
    return;
  }
  void authMiddleware(req, res, () => {
    const tenantId = req.tenantClaims?.tenant_id;
    if (typeof tenantId !== "string" || !/^[A-Za-z0-9:_-]{1,80}$/.test(tenantId)) {
      res.status(401).json({ state: "AUTHENTICATED_TENANT_REQUIRED", releaseAuthorized: false });
      return;
    }
    next();
  }).catch(() => {
    if (!res.headersSent) res.status(503).json({ state: "AUTH_SESSION_STORE_UNAVAILABLE", releaseAuthorized: false });
  });
}

function requireExecutionTokenTenant(req: Request, res: Response, next: NextFunction): void {
  const expectedTokens = [
    process.env.SOLVEX_EXECUTION_TOKEN,
    process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN,
  ].map(value => value?.trim() ?? "").filter(Boolean);
  const supplied = req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const suppliedBytes = Buffer.from(supplied, "utf8");
  if (expectedTokens.length === 0) {
    res.status(503).json({ state: "SERVICE_AUTHENTICATION_NOT_CONFIGURED", releaseAuthorized: false });
    return;
  }
  let matched = false;
  for (const expected of expectedTokens) {
    const expectedBytes = Buffer.from(expected, "utf8");
    const equal = expectedBytes.length === suppliedBytes.length && timingSafeEqual(expectedBytes, suppliedBytes);
    matched = equal || matched;
  }
  if (!supplied || !matched) {
    res.status(401).json({ state: "SERVICE_AUTHENTICATION_REQUIRED", releaseAuthorized: false });
    return;
  }
  const tenantId = String(req.body?.tenantId ?? req.header("x-solvex-tenant-id") ?? "").trim();
  if (!/^[A-Za-z0-9:_-]{1,80}$/.test(tenantId)) {
    res.status(400).json({ state: "TENANT_CONTEXT_REQUIRED", releaseAuthorized: false });
    return;
  }
  // The terminal server must derive tenantId from its verified OIDC session.
  req.tenantClaims = { tenant_id: tenantId, user_id: "kinetic-service", role: "SERVICE" };
  next();
}

function requireTenantSessionForPublicSolve(req: Request, res: Response, next: NextFunction): void {
  // /kinetic/execute is a service-to-service route protected by the execution token.
  // The customer-facing /kinetic/solve route must use the signed OIDC tenant session.
  if (req.path === "/kinetic/solve") {
    requireTenantSession(req, res, next);
    return;
  }
  next();
}

function resolverSelectedParadoxIds(assessment: ReturnType<typeof resolveHeuristic>): string[] {
  const ids = [assessment.primaryKey, assessment.secondaryKey].flatMap((key) => {
    const match = key?.match(/^(?:DH|DFRL)-P-\d{3}/);
    return match ? [match[0]] : [];
  });
  return [...new Set(ids)].sort();
}

function executionAuth(req: { header(name: string): string | undefined }, allowEnterpriseWorker = false): "authorized" | "unconfigured" | "unauthorized" {
  const expectedTokens = [
    process.env.SOLVEX_EXECUTION_TOKEN,
    ...(allowEnterpriseWorker ? [process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN] : []),
  ].map(value => value?.trim() ?? "").filter(Boolean);
  if (expectedTokens.length === 0) return "unconfigured";
  const supplied = req.header("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const suppliedBytes = Buffer.from(supplied);
  let matched = false;
  for (const expected of expectedTokens) {
    const expectedBytes = Buffer.from(expected);
    const equal = expectedBytes.length === suppliedBytes.length &&
      timingSafeEqual(expectedBytes, suppliedBytes);
    matched = equal || matched;
  }
  return matched ? "authorized" : "unauthorized";
}

router.post("/kinetic/universal-connector/preview", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const auth = executionAuth(req);
  if (auth !== "authorized") {
    res.status(auth === "unconfigured" ? 503 : 401).json({
      state: auth === "unconfigured" ? "EXECUTION_AUTH_NOT_CONFIGURED" : "AUTHENTICATION_REQUIRED",
      externalSystemsContacted: false,
    });
    return;
  }
  const tenantId = req.header("x-solvex-tenant-id")?.trim() ?? "";
  if (!tenantId || tenantId.length > 128) {
    res.status(400).json({
      contract: "SOLVEX_UNIVERSAL_CONNECTOR_PREVIEW_V1",
      state: "TENANT_CONTEXT_REQUIRED",
      externalSystemsContacted: false,
      persisted: false,
      productionWriteAuthorized: false,
      releaseAuthorized: false,
    });
    return;
  }
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body) || req.body.tenantId !== tenantId) {
    res.status(403).json({
      contract: "SOLVEX_UNIVERSAL_CONNECTOR_PREVIEW_V1",
      state: "TENANT_CONTEXT_MISMATCH",
      externalSystemsContacted: false,
      persisted: false,
      productionWriteAuthorized: false,
      releaseAuthorized: false,
    });
    return;
  }
  try {
    const result = previewUniversalConnector({ ...req.body, tenantId });
    res.status(200).json(result);
  } catch (error) {
    res.status(400).json({
      contract: "SOLVEX_UNIVERSAL_CONNECTOR_PREVIEW_V1",
      state: "MAPPING_REJECTED",
      error: error instanceof UniversalConnectorError ? error.message : "INVALID_CONNECTOR_REQUEST",
      externalSystemsContacted: false,
      persisted: false,
      productionWriteAuthorized: false,
      releaseAuthorized: false,
    });
  }
});

router.get("/kinetic/jit/artifacts/:problemId", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const auth = executionAuth(req, true);
  if (auth !== "authorized") {
    res.status(auth === "unconfigured" ? 503 : 401).json({
      state: auth === "unconfigured" ? "DELIVERABLE_READBACK_NOT_CONFIGURED" : "UNAUTHORIZED",
      delivery: "BLOCKED",
    });
    return;
  }

  const problemId = String(req.params.problemId ?? "");
  const tenantId = req.header("x-solvex-tenant-id") ?? "";
  if (!/^PRB-[a-f0-9]{24}$/.test(problemId) || !tenantId || tenantId.length > 128) {
    res.status(400).json({ state: "INVALID_DELIVERABLE_LOOKUP", delivery: "BLOCKED" });
    return;
  }

  const receipt = readBackUniversalReceipt(problemId);
  // Deliberately return the same not-found response for absent and cross-tenant records.
  if (!receipt || receipt.tenantId !== tenantId) {
    res.status(404).json({ state: "DELIVERABLE_NOT_FOUND", delivery: "BLOCKED" });
    return;
  }

  res.status(200).json({
    contract: "SOLVEX_JIT_SOURCE_READBACK_V1",
    problemId: receipt.problemId,
    jobId: receipt.jobId,
    tenantId: receipt.tenantId,
    artifactId: receipt.jitArtifact.artifactId,
    artifactKind: "JIT_VALIDATOR_SOURCE",
    contentType: "text/javascript",
    source: receipt.jitArtifact.source,
    artifactSha256: receipt.jitArtifact.sha256,
    requiredEntities: receipt.decomposition.capabilitiesRequired,
    sourceSha256: receipt.integrity.problemSha256,
    executionScope: "RESTRICTED_VALIDATOR_ONLY",
    factualVerification: "UNVERIFIED",
    independentVerification: "UNVERIFIED",
    productionAuthorized: false,
    delivery: "SANDBOX_REVIEW_ONLY",
    persistence: receipt.persistence.backend,
  });
});

async function executeActivatedParadoxes(tenantId: string, tetherNetwork: {
  paradox_activations?: Array<{ id: string; status: string }>;
  tether_bubble?: { events?: Array<{ event_id: string; from: string; to: string; relation: string }> };
}): Promise<ActivatedParadoxExecutionReceipt> {
  const events = tetherNetwork.tether_bubble?.events ?? [];
  const activatedParadoxIds = (tetherNetwork.paradox_activations ?? [])
    .filter((item) => item.status === "ACTIVATED")
    .map((item) => item.id);
  return runSourceBackedParadoxExecutions({
    tenantId,
    activations: activatedParadoxIds.map((paradoxCode) => ({
      paradoxCode,
      // Only the explicitly policy-routed DN-48 model-check event reaches the executor.
      // Lexical node activations remain recorded but are not treated as execution authority.
      events: events.filter((event) => event.from === paradoxCode && event.relation === "customer-intake bounded deterministic execution"),
    })),
    execute: async (nodeId) => {
      const { DaisySubsystemExecutors } = await import("../../../../src/nodes/DaisySubsystemExecutors");
      return DaisySubsystemExecutors.getInstance().executeNode(nodeId);
    },
  });
}

class ParadoxExecutionRequiredError extends Error {
  constructor(
    readonly receipt: ActivatedParadoxExecutionReceipt,
    readonly paradoxEaterReceipt: ReturnType<typeof ingestWithParadoxEater>["receipt"],
  ) {
    super("ENGINE_INTEGRITY_FAILURE: every activated paradox must execute through its source-backed Tether event pathway");
    this.name = "ParadoxExecutionRequiredError";
  }
}


function universalSandboxPacket(
  problem: { title: string; description: string; category?: string },
  solution: Record<string, unknown>,
  unknowns: readonly string[],
  requiredObservations: readonly string[],
): SandboxPacket {
  return {
    variables: { unknowns: [...unknowns], requiredObservations: [...requiredObservations] },
    problem: { title: problem.title, description: problem.description, category: problem.category ?? "" },
    solution,
  };
}

router.post("/kinetic/jit/execute", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  // The worker may execute only a source artifact already read back from this
  // tenant's Kinetic receipt. The terminal never receives the worker credential.
  const auth = executionAuth(req, true);
  if (auth !== "authorized") {
    res.status(auth === "unconfigured" ? 503 : 401).json({
      state: auth === "unconfigured" ? "EXECUTION_NOT_CONFIGURED" : "UNAUTHORIZED",
      productionAuthorized: false,
      delivery: "BLOCKED",
    });
    return;
  }

  const source = typeof req.body?.source === "string" ? req.body.source : "";
  const expectedSha256 = typeof req.body?.expectedSha256 === "string" ? req.body.expectedSha256.toLowerCase() : "";
  const tenantId = String(req.header("x-solvex-tenant-id") ?? "").trim();
  const bodyTenantId = String(req.body?.tenantId ?? "").trim();
  const problemId = String(req.body?.problemId ?? "").trim();
  const record = req.body?.record;
  if (!source || Buffer.byteLength(source, "utf8") > 64 * 1024 || !/^[a-f0-9]{64}$/.test(expectedSha256)) {
    res.status(400).json({ state: "INVALID_ARTIFACT_REQUEST", productionAuthorized: false, delivery: "BLOCKED" });
    return;
  }
  if (!/^[A-Za-z0-9:_-]{1,80}$/.test(tenantId) || bodyTenantId !== tenantId || !/^PRB-[a-f0-9]{24}$/.test(problemId)) {
    res.status(400).json({ state: "TENANT_BOUND_ARTIFACT_REQUIRED", productionAuthorized: false, delivery: "BLOCKED" });
    return;
  }
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    res.status(400).json({ state: "INVALID_TEST_RECORD", productionAuthorized: false, delivery: "BLOCKED" });
    return;
  }
  const recordEntries = Object.entries(record as Record<string, unknown>);
  if (recordEntries.length > 128 || recordEntries.some(([key, value]) =>
    !key || key.length > 128 || ["__proto__", "prototype", "constructor"].includes(key)
    || (value !== null && !["string", "number", "boolean"].includes(typeof value))
  )) {
    res.status(400).json({ state: "INVALID_TEST_RECORD", productionAuthorized: false, delivery: "BLOCKED" });
    return;
  }

  const actualSha256 = createHash("sha256").update(source, "utf8").digest("hex");
  if (actualSha256 !== expectedSha256) {
    res.status(409).json({
      state: "ARTIFACT_DIGEST_MISMATCH",
      expectedSha256,
      actualSha256,
      productionAuthorized: false,
      delivery: "BLOCKED",
    });
    return;
  }

  const receipt = readBackUniversalReceipt(problemId);
  if (!receipt || receipt.tenantId !== tenantId ||
      receipt.jitArtifact.sha256 !== actualSha256 ||
      receipt.jitArtifact.source !== source ||
      receipt.jitArtifact.productionAuthorized !== false ||
      receipt.jitArtifact.deployed !== false) {
    // Use one response for absent and cross-tenant artifacts.
    res.status(404).json({ state: "TENANT_BOUND_ARTIFACT_NOT_FOUND", productionAuthorized: false, delivery: "BLOCKED" });
    return;
  }

  const startedAt = Date.now();
  try {
    const validation = executeGeneratedValidator(source, record as Record<string, unknown>);
    res.status(200).json({
      contract: "SOLVEX_JIT_EXECUTION_RECEIPT_V1",
      state: "EXECUTED",
      problemId,
      tenantId,
      testType: "GENERATED_VALIDATOR_CONTRACT",
      result: validation.ok ? "ACCEPTED" : "REJECTED",
      testOutcome: validation.ok ? "PASS" : "FAIL",
      missing: validation.missing,
      artifactSha256: actualSha256,
      executionBoundary: "IN_PROCESS_RESTRICTED_TEMPLATE_VM",
      durationMs: Math.max(0, Date.now() - startedAt),
      factualVerification: "UNVERIFIED",
      independentVerification: "UNVERIFIED",
      productionAuthorized: false,
      delivery: "BLOCKED",
    });
  } catch (error) {
    res.status(422).json({
      state: "JIT_EXECUTION_REFUSED",
      reason: error instanceof Error ? error.message : "JIT_EXECUTION_REFUSED",
      problemId,
      tenantId,
      artifactSha256: actualSha256,
      factualVerification: "UNVERIFIED",
      productionAuthorized: false,
      delivery: "BLOCKED",
    });
  }
});

const handleNodeFreeSolve = async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const tenantId = String(req.tenantClaims?.tenant_id ?? "");
    const submission = coerceUniversalSubmission({ ...(req.body ?? {}), tenantId });
    const triggerBundle = ingestUniversalTriggers({
      title: submission.title,
      description: submission.description,
      category: submission.category ?? "unspecified",
      constraints: submission.constraints ?? [],
    }, submission.hypotheses ?? []);
    const receipt = solveUniversally(submission, triggerBundle);
    const problem = {
      title: submission.title,
      description: submission.description,
      category: submission.category ?? "unspecified",
      constraints: submission.constraints ?? [],
    };
    const proofTerminal = await sealCustomerProof({
      problem,
      solution: receipt.solution,
      solutionKind: "UNIVERSAL_CANDIDATE",
      jitSource: receipt.jitArtifact.source,
      jitSha256: receipt.jitArtifact.sha256,
      engineExecuted: triggerBundle.tetherNetwork.status === "UNIVERSAL_TRIGGERS_ACTIVATED" && triggerBundle.tetherNetwork.corpus.activated > 0,
      variables: {
        unknowns: receipt.decomposition.unknowns,
        requiredObservations: receipt.decomposition.capabilitiesRequired,
      },
    });
    const remoteVerifier = await submitConfiguredVerifier(submission, receipt);
    res.status(200).json({
      success: proofTerminal.terminalStatus === "PROOF_PASSED",
      status: proofTerminal.terminalStatus === "PROOF_PASSED"
        ? "NODE_FREE_CANDIDATE_SANDBOX_PROOF_PASSED_DISTRIBUTION_BLOCKED"
        : "NODE_FREE_CANDIDATE_PROOF_FAILED_DISTRIBUTION_BLOCKED",
      executionMode: "NODE_FREE_UNIVERSAL_TRIGGER_MODE",
      input: problem,
      paradoxEngineExecution: {
        executed: triggerBundle.tetherNetwork.status === "UNIVERSAL_TRIGGERS_ACTIVATED" && triggerBundle.tetherNetwork.corpus.activated > 0,
        status: triggerBundle.tetherNetwork.status === "UNIVERSAL_TRIGGERS_ACTIVATED" && triggerBundle.tetherNetwork.corpus.activated > 0 ? "PARADOX_TRIGGERS_ACTIVATED" : "PARADOX_ENGINE_NOT_EXECUTED",
        activatedParadoxCount: triggerBundle.tetherNetwork.corpus.activated,
        executionSemantics: triggerBundle.tetherNetwork.execution_semantics,
      },
      triggerEvaluation: {
        model: triggerBundle.tetherNetwork.model,
        status: triggerBundle.tetherNetwork.status,
        corpus: triggerBundle.tetherNetwork.corpus,
        activatedParadoxIds: receipt.paradoxEater.activatedParadoxIds,
        executionTrace: triggerBundle.tetherNetwork.execution_trace,
      },
      nodeExecution: {
        status: "NOT_RUN_BY_REQUEST",
        nodesInvoked: 0,
        nodeTopologyConsulted: false,
        tetherPropagation: "NOT_RUN",
        workerGrid: "NOT_RUN",
      },
      solution: receipt.solution,
      jitArtifact: {
        artifactId: receipt.jitArtifact.artifactId,
        sha256: receipt.jitArtifact.sha256,
        source: receipt.jitArtifact.source,
        productionAuthorized: false,
      },
      jitProofTerminal: proofTerminal,
      independentVerifier: remoteVerifier,
      universalEngine: {
        contract: receipt.contract,
        problemId: receipt.problemId,
        jobId: receipt.jobId,
        tenantId: receipt.tenantId,
        classification: receipt.classification,
        paradoxEater: receipt.paradoxEater,
        verification: receipt.verification,
        authorization: receipt.authorization,
        integrity: receipt.integrity,
        persistence: receipt.persistence,
      },
      crystalClear: proofTerminal.crystalClear,
      release: {
        status: "BLOCKED",
        factualVerification: "UNVERIFIED",
        independentCustomerProof: false,
        humanAuthorization: "NOT_RECORDED",
        productionExecution: "NOT_AUTHORIZED",
      },
    });
  } catch (error) {
    if (error instanceof UniversalSubmissionError) {
      res.status(error.code === "INPUT_TOO_LARGE" ? 413 : 400).json({
        state: error.code,
        error: error.message,
        externalSystemsContacted: false,
        persistedToNeon: false,
        releaseAuthorized: false,
      });
      return;
    }
    throw error;
  }
};
router.post("/kinetic/solve-node-free", requireTenantSession, handleNodeFreeSolve);
router.post("/kinetic/internal/solve-node-free", requireExecutionTokenTenant, handleNodeFreeSolve);

export async function runCanonicalKineticProblem(
  tenantId: string,
  body: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  try {
    const submission = coerceUniversalSubmission({
      ...(body && typeof body === "object" && !Array.isArray(body) ? body : {}),
      tenantId,
    });
    const engineeringContext = submission.engineering_spec
      ? Object.entries(submission.engineering_spec).map(([key, value]) => `${key}: ${value}`).join("\n\n")
      : "";
    const routingAssessment = resolveHeuristic({
      title: [String(submission.title), String(submission.description), engineeringContext, "CONSTRAINTS:", ...(submission.constraints ?? [])].join("\n"),
      category: submission.category ?? "unspecified",
      entropy: 0,
      ageMs: 0,
    });
    const paradoxEater = ingestWithParadoxEater(
      { title: submission.title, description: engineeringContext || submission.description, category: submission.category ?? "unspecified", constraints: submission.constraints ?? [] },
      submission.hypotheses ?? [],
      resolverSelectedParadoxIds(routingAssessment),
    );
    const paradoxExecution = await executeActivatedParadoxes(tenantId, paradoxEater.tetherNetwork);
    if (paradoxExecution.status !== "PARADOX_EXECUTION_COMPLETE") {
      return { status: 409, body: {
        state: "ENGINE_INTEGRITY_FAILURE",
        status: "PARADOX_ENGINE_NOT_EXECUTED",
        solutionGenerated: false,
        jitGenerated: false,
        releaseAuthorized: false,
        paradoxExecution,
        paradoxEater: paradoxEater.receipt,
        tetherNetwork: paradoxEater.tetherNetwork,
      } };
    }
    const receipt = solveUniversally(submission, paradoxEater);
    const remoteVerifier = await submitConfiguredVerifier(submission, receipt);
    const sandboxVerification = await verifySolutionOnly(universalSandboxPacket(
      { title: submission.title, description: submission.description, category: submission.category },
      receipt.solution,
      receipt.decomposition.unknowns,
      receipt.decomposition.capabilitiesRequired,
    ));
    const candidateAccepted = sandboxVerification.accepted;
    const learningBubbleCapture = captureLearningBubbleFromParadoxRun({
      tenantId,
      problemId: receipt.problemId,
      problem: { title: submission.title, description: submission.description, category: submission.category ?? "unspecified" },
      inputSha256: paradoxEater.receipt.inputSha256,
      solution: receipt.solution,
      solutionSha256: receipt.jitArtifact.sha256,
      tetherNetwork: paradoxEater.tetherNetwork,
      paradoxExecution,
      sandboxVerification,
    });
    return { status: 200, body: {
      ...receipt,
      success: candidateAccepted,
      status: candidateAccepted
        ? "UNIVERSAL_CANDIDATE_SANDBOX_ACCEPTED_DISTRIBUTION_BLOCKED"
        : "UNIVERSAL_CANDIDATE_SANDBOX_REJECTED_DISTRIBUTION_BLOCKED",
      paradoxExecution,
      engineRun: "SOURCE_BACKED_PARADOX_PATHWAYS_EXECUTED_THEN_SANDBOX_REPORTED",
      remoteVerifier,
      sandboxVerification,
      learningAdmission: refuseUnverifiedLearningAdmission(submission.description),
      learningBubbleCapture,
    } };
  } catch (error) {
    if (error instanceof UniversalSubmissionError) {
      return { status: error.code === "INPUT_TOO_LARGE" ? 413 : 400, body: {
        state: error.code,
        error: error.message,
        externalSystemsContacted: false,
        persistedToNeon: false,
        releaseAuthorized: false,
      } };
    }
    throw error;
  }
}

router.post("/kinetic/problems", requireTenantSession, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const tenantId = String(req.tenantClaims?.tenant_id ?? "");
  const result = await runCanonicalKineticProblem(tenantId, req.body);
  res.status(result.status).json(result.body);
});
router.get("/kinetic/problems/:problemId", requireTenantSession, (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const tenantId = String(req.tenantClaims?.tenant_id ?? "");
  const problemId = String(req.params.problemId ?? "");
  if (!/^PRB-[a-f0-9]{24}$/.test(problemId)) {
    res.status(400).json({ state: "INVALID_PROBLEM_ID" });
    return;
  }
  const receipt = readBackUniversalReceipt(problemId);
  if (!receipt || receipt.tenantId !== tenantId) {
    res.status(404).json({
      state: "NOT_FOUND_OR_NOT_AUTHORIZED",
      persistence: receipt ? receipt.persistence.backend : "PROCESS_MEMORY_NOT_NEON",
      neon: "NOT_CONFIGURED",
      problemId,
    });
    return;
  }
  res.status(200).json(receipt);
});

router.get("/kinetic/internal/problems/:problemId", requireExecutionTokenTenant, (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const tenantId = String(req.tenantClaims?.tenant_id ?? "");
  const problemId = String(req.params.problemId ?? "");
  if (!/^PRB-[a-f0-9]{24}$/.test(problemId)) {
    res.status(400).json({ state: "INVALID_PROBLEM_ID" });
    return;
  }
  const receipt = readBackUniversalReceipt(problemId);
  if (!receipt || receipt.tenantId !== tenantId) {
    res.status(404).json({
      state: "NOT_FOUND_OR_NOT_AUTHORIZED",
      persistence: receipt ? receipt.persistence.backend : "PROCESS_MEMORY_NOT_NEON",
      neon: "NOT_CONFIGURED",
      problemId,
    });
    return;
  }
  res.status(200).json(receipt);
});

router.get(["/", "/customer"], (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.type("html").send(customerWorkspacePage());
});

async function runCustomerProof(problem: { title: string; description: string; category: string; constraints?: string[] }, tenantId: string) {
  const routingAssessment = resolveHeuristic({
    title: [problem.title, problem.description, "CONSTRAINTS:", ...(problem.constraints ?? [])].join("\n"),
    category: problem.category,
    entropy: 0,
    ageMs: 0,
  });
  const paradoxEater = ingestWithParadoxEater(problem, [], resolverSelectedParadoxIds(routingAssessment));
  const paradoxExecution = await executeActivatedParadoxes(tenantId, paradoxEater.tetherNetwork);
  if (paradoxExecution.status !== "PARADOX_EXECUTION_COMPLETE") {
    throw new ParadoxExecutionRequiredError(paradoxExecution, paradoxEater.receipt);
  }
  const universal = solveUniversally({ title: problem.title, description: problem.description, category: problem.category, constraints: problem.constraints ?? [], tenantId }, paradoxEater);
  const sealed = await sealCustomerProof({
    problem,
    solution: universal.solution,
    solutionKind: "UNIVERSAL_CANDIDATE",
    jitSource: universal.jitArtifact.source,
    jitSha256: universal.jitArtifact.sha256,
    engineExecuted: true,
    variables: {
      unknowns: universal.decomposition.unknowns,
      requiredObservations: universal.decomposition.capabilitiesRequired,
    },
  });
  return { ...sealed, paradoxExecution, paradoxEater: paradoxEater.receipt };
}

router.post("/kinetic/proof-terminal", requireTenantSession, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const tenantId = String(req.tenantClaims?.tenant_id ?? "");
  const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
  const description = typeof req.body?.description === "string" ? req.body.description.trim() : "";
  const category = typeof req.body?.category === "string" ? req.body.category.trim() : "business";
  const constraints = Array.isArray(req.body?.constraints) ? req.body.constraints : [];
  if (!Array.isArray(constraints) || constraints.length > 32 || constraints.some((x: any) => typeof x !== "string" || x.length > 300)) {
    res.status(400).json({ error: "constraints must be a bounded string array" });
    return;
  }
  if (!title || !description) {
    res.status(400).json({ error: "title and description are required" });
    return;
  }
  if (title.length > 300 || description.length > 20000) {
    res.status(413).json({ error: "problem input exceeds supported length (description 20,000 characters)" });
    return;
  }
  try {
    res.status(200).json({ ...(await runCustomerProof({ title, description, category, constraints }, tenantId)), tenantId });
  } catch (error) {
    if (error instanceof ParadoxExecutionRequiredError) {
      res.status(409).json({
        state: "ENGINE_INTEGRITY_FAILURE",
        paradoxExecution: error.receipt,
        paradoxEater: error.paradoxEaterReceipt,
        solutionGenerated: false,
        jitGenerated: false,
        releaseAuthorized: false,
      });
      return;
    }
    if (error instanceof UniversalSubmissionError) {
      res.status(400).json({ error: error.message });
      return;
    }
    throw error;
  }
});

router.post("/kinetic/jit-email", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.status(409).json({
    purchase: "NOT_A_PAID_SALE",
    paymentsEnabled: false,
    productionAuthorized: false,
    delivery: "PROOF_REQUIRED",
    jitSha256: null,
    reason: "JIT delivery is blocked until tenant-bound evidence is independently assessed and an authorized human approves delivery.",
  });
});

const handleKineticExecution = async (req: Request, res: Response) => {
  if (req.path === "/kinetic/execute" || req.path === "/kinetic/internal/execute") {
    const auth = executionAuth(req, req.originalUrl.split("?")[0].endsWith("/kinetic/internal/execute"));
    if (auth !== "authorized") {
      res.status(auth === "unconfigured" ? 503 : 401).json({
        error: auth === "unconfigured" ? "authenticated execution is not configured" : "unauthorized",
      });
      return;
    }
  }
  const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
  const description = typeof req.body?.description === "string" ? req.body.description.trim() : "";
  const category = typeof req.body?.category === "string" ? req.body.category.trim() : "business";
  if (!title || !description) {
    res.status(400).json({ error: "title and description are required" });
    return;
  }
  if (title.length > 300 || description.length > 20000) {
    res.status(413).json({ error: "problem input exceeds supported length (description 20,000 characters)" });
    return;
  }

  const expected_outcome = typeof req.body?.expected_outcome === "string" ? req.body.expected_outcome : null;
  const constraints = Array.isArray(req.body?.constraints) ? req.body.constraints : [];
  const documents = req.body?.documents === undefined ? [] : req.body.documents;
  const enterpriseProblemId = typeof req.body?.enterpriseProblemId === "string" ? req.body.enterpriseProblemId : "";
  const enterpriseJobId = typeof req.body?.enterpriseJobId === "string" ? req.body.enterpriseJobId : "";
  if (req.body?.expected_outcome !== undefined && req.body.expected_outcome !== null &&
      (typeof req.body.expected_outcome !== "string" || req.body.expected_outcome.length > 4000)) {
    res.status(413).json({ error: "expected outcome exceeds supported bounds" }); return;
  }
  if (!Array.isArray(constraints) || constraints.length > 32 || constraints.some((x: any) => typeof x !== "string" || x.length > 300)) {
    res.status(400).json({ error: "constraints must be a bounded string array" }); return;
  }
  if (!Array.isArray(documents) || documents.length > 3 ||
      (documents.length > 0 && (req.path !== "/kinetic/internal/execute" ||
        req.header("x-solvex-tenant-id") !== req.body?.tenantId ||
        !ENTERPRISE_UUID.test(enterpriseProblemId) || !ENTERPRISE_UUID.test(enterpriseJobId)))) {
    res.status(400).json({ error: "supporting documents require an authorized, associated enterprise job" }); return;
  }
  const permittedDocumentMimes = new Set(["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "text/plain", "text/csv", "image/png", "image/jpeg", "image/webp"]);
  let documentTextBytes = 0;
  for (const document of documents as Array<Record<string, unknown>>) {
    const text = document?.text;
    if (!document || typeof text !== "string" || Buffer.byteLength(text, "utf8") > 256 * 1024 ||
        document.problemId !== enterpriseProblemId || typeof document.id !== "string" || !ENTERPRISE_UUID.test(document.id) ||
        typeof document.filename !== "string" || !document.filename || document.filename.length > 180 || /[\\/\u0000-\u001f]/.test(document.filename) ||
        typeof document.mimeType !== "string" || !permittedDocumentMimes.has(document.mimeType) ||
        !Number.isInteger(document.sizeBytes) || Number(document.sizeBytes) < 1 || Number(document.sizeBytes) > 5 * 1024 * 1024 ||
        typeof document.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(document.sha256) ||
        document.extractionStatus !== "EXTRACTED" || typeof document.extractedSha256 !== "string" ||
        !/^[a-f0-9]{64}$/.test(document.extractedSha256) ||
        createHash("sha256").update(text, "utf8").digest("hex") !== document.extractedSha256) {
      res.status(400).json({ error: "supporting document association, metadata, or extracted-content digest is invalid" }); return;
    }
    documentTextBytes += Buffer.byteLength(text, "utf8");
    if (documentTextBytes > 256 * 1024) { res.status(413).json({ error: "supporting document text exceeds supported bounds" }); return; }
  }
  const rawHypotheses = req.body?.hypotheses;
  if (rawHypotheses !== undefined && (!Array.isArray(rawHypotheses) || rawHypotheses.length < 2 || rawHypotheses.length > 8 || rawHypotheses.some((h: any) =>
    !h || typeof h.id !== "string" || typeof h.label !== "string" || typeof h.statement !== "string" ||
    !Array.isArray(h.evidenceTokens) || h.evidenceTokens.length < 1 || h.evidenceTokens.length > 32 ||
    h.evidenceTokens.some((token: any) => typeof token !== "string" || token.length > 80) ||
    typeof h.provenance !== "string" || typeof h.evidenceUnit !== "string" || typeof h.disputedFeature !== "string"
  ))) {
    res.status(400).json({ error: "hypotheses must contain 2-8 claims with id, label, statement, evidenceTokens, provenance, evidenceUnit and disputedFeature" });
    return;
  }
  const hypotheses = (rawHypotheses ?? []) as Array<{ id: string; label: string; statement: string; evidenceTokens: string[]; provenance: string; evidenceUnit: string; disputedFeature: string }>;
  const tenantId = req.path === "/kinetic/solve"
    ? String(req.tenantClaims?.tenant_id ?? "")
    : typeof req.body?.tenantId === "string" ? req.body.tenantId : "";
  let structuredSubmission: ReturnType<typeof coerceUniversalSubmission>;
  try {
    structuredSubmission = coerceUniversalSubmission({
      ...req.body, title, description, category, tenantId,
      enterpriseProblemId: enterpriseProblemId || undefined,
      enterpriseJobId: enterpriseJobId || undefined,
      expected_outcome, constraints: constraints.length ? constraints : undefined,
      supportingDocuments: documents, hypotheses,
    });
  } catch (error) {
    if (error instanceof UniversalSubmissionError) {
      res.status(error.code === "INPUT_TOO_LARGE" ? 413 : 400).json({ error: error.message, state: error.code });
      return;
    }
    throw error;
  }
  const problem = {
    title, description, category, constraints: constraints as string[],
    ...(structuredSubmission.engineering_spec ? { engineering_spec: structuredSubmission.engineering_spec } : {}),
  };
  const engineeringContext = structuredSubmission.engineering_spec
    ? Object.entries(structuredSubmission.engineering_spec).map(([key, value]) => `${key}: ${value}`).join("\n\n")
    : "";
  const input: ParadoxState = {
    title: [title, description, engineeringContext, "CONSTRAINTS:", ...constraints].join("\n"),
    category, entropy: 0, ageMs: 0,
  };
  const heuristic = resolveHeuristic(input);
  const paradoxEater = ingestWithParadoxEater(
    { title, description: engineeringContext || description, category, constraints: constraints as string[] },
    hypotheses, resolverSelectedParadoxIds(heuristic),
  );
  const tetherNetwork = paradoxEater.tetherNetwork;
  const paradoxExecution = await executeActivatedParadoxes(tenantId, tetherNetwork);
  if (paradoxExecution.status !== "PARADOX_EXECUTION_COMPLETE") {
    res.status(409).json({
      state: "ENGINE_INTEGRITY_FAILURE",
      status: "PARADOX_ENGINE_NOT_EXECUTED",
      reason: "Solution synthesis is blocked until every activated paradox executes through its source-backed Tether events.",
      paradoxEater: paradoxEater.receipt,
      tetherNetwork,
      paradoxExecution,
      routingAssessment: {
        solutionType: heuristic.solutionType,
        primaryKey: heuristic.primaryKey ?? null,
        secondaryKey: heuristic.secondaryKey ?? null,
        executionPath: heuristic.executionPath,
      },
      activationDiagnostics: {
        activatedParadoxCount: paradoxExecution.activatedParadoxIds.length,
        executedParadoxCount: paradoxExecution.executedParadoxIds.length,
        failedParadoxIds: paradoxExecution.failedParadoxIds,
        sourceBackedTrackCount: paradoxExecution.tracks.length,
      },
      solutionGenerated: false,
      jitGenerated: false,
      releaseAuthorized: false,
    });
    return;
  }
  let universalEngine;
  try {
    universalEngine = solveUniversally(structuredSubmission, paradoxEater);
  } catch (error) {
    if (error instanceof UniversalSubmissionError) {
      res.status(error.code === "INPUT_TOO_LARGE" ? 413 : 400).json({ error: error.message, state: error.code });
      return;
    }
    throw error;
  }
  const executed = paradoxExecution.status === "PARADOX_EXECUTION_COMPLETE";
  const solution = universalEngine.solution;
  const stringList = (value: unknown): string[] => Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string").slice(0, 32)
    : [];
  const isSolvexMotorolaAndroidTarget =
    /motorola/i.test(title + "\n" + description) &&
    /xt2417-1/i.test(description) &&
    /android/i.test(title + "\n" + description + "\n" + category) &&
    /arm64/i.test(title + "\n" + description + "\n" + category) &&
    /solvex-native android terminal/i.test(title + "\n" + description);
  const softwareProject = isSolvexMotorolaAndroidTarget
    ? buildSolvexAndroidSoftwareProject({
        title,
        description,
        category,
        problemId: universalEngine.problemId,
        jobId: universalEngine.jobId,
        solution,
        unknowns: universalEngine.decomposition.unknowns,
        constraints: stringList(req.body?.constraints),
        desiredOutcomes: stringList(req.body?.desiredOutcomes),
        verificationCriteria: stringList(req.body?.verificationCriteria),
        risks: stringList(req.body?.risks),
      })
    : buildCandidateSolutionSoftwareProject({
        title,
        description,
        category,
        problemId: universalEngine.problemId,
        jobId: universalEngine.jobId,
        solution,
        unknowns: universalEngine.decomposition.unknowns,
        constraints: stringList(req.body?.constraints),
        desiredOutcomes: stringList(req.body?.desiredOutcomes),
        verificationCriteria: stringList(solution.verificationCriteria),
        risks: stringList(solution.risks),
      });
  const internalExecution = req.path === "/kinetic/internal/execute";
  const tetherTraceDigest = createHash("sha256").update(JSON.stringify({
    contract: "SOLVEX_KINETIC_EXECUTION_TETHER_SYNC_V1",
    tenantIdSha256: createHash("sha256").update(universalEngine.tenantId).digest("hex"),
    problemId: universalEngine.problemId,
    activatedParadoxIds: paradoxExecution.activatedParadoxIds,
    executedParadoxIds: paradoxExecution.executedParadoxIds,
    failedParadoxIds: paradoxExecution.failedParadoxIds,
    executedNodeIds: paradoxExecution.executedNodeIds,
    failedNodeIds: paradoxExecution.failedNodeIds,
    sourceBackedTracks: paradoxExecution.tracks.map((track) => ({
      paradoxCode: track.paradoxCode,
      disposition: track.disposition,
      sourceEventIds: track.sourceEventIds,
      pathExecutionTrace: track.pathExecutionTrace,
    })),
  })).digest("hex");
  const tetherSynchronization = await triggerConsensusProbe(tetherTraceDigest);
  const creativeSolutionProtocol = {
    protocol: "SOLVEX_CREATIVE_SOLUTION_PROTOCOL",
    purpose: "Explore useful, original and testable alternatives without presenting novelty as proof.",
    stages: [
      "FRAME: restate the user's actual problem, affected parties, desired outcome and constraints.",
      "DIVERGE: generate materially different solution paths, including process, policy, product/software and operational alternatives where relevant.",
      "CHALLENGE: identify assumptions, counterexamples, unintended consequences, abuse paths and who could be harmed.",
      "HYPOTHESIZE: state the mechanism by which each candidate is expected to work and what evidence would support it.",
      "PROTOTYPE: define the smallest reversible test that can distinguish competing hypotheses.",
      "EVALUATE: compare feasibility, cost, time, risk, accessibility, maintainability and measurable impact.",
      "FALSIFY: define failure conditions and evidence that would disprove or invalidate the proposal.",
      "REFINE: preserve useful ideas, record rejected alternatives and reasons, and iterate only from observed results."
    ],
    requiredArtifacts: ["Problem statement", "Constraints and assumptions", "Distinct candidate alternatives", "Testable hypotheses", "Risks and mitigations", "Success measures", "Disproof/stop conditions", "Provenance and version history"],
    guardrails: ["Creativity does not override safety, law, permissions, evidence or human authorization.", "Do not fabricate sources, data, novelty, test results or user requirements.", "Prefer reversible experiments; consequential actions require explicit human approval.", "Preserve attribution, licensing and provenance for reused material."]
  };
  const solvexProtocolFramework = {
    governingPrinciples: [
      "Capability is not authority; authority is not authorization; authorization is not execution.",
      "Information is not evidence; evidence is not proof; proof must be independently checkable.",
      "Prove before power; humans authorize consequential actions.",
      "Fail closed when required evidence, permissions, validation or authorization is absent.",
      "No simulated success, fabricated transactions, self-certification or silent policy/permission changes."
    ],
    namedProtocols: [
      { name: "Crystal Clear Black Box Protocol", intent: "Make inputs, decisions, transformations, outputs, failures and provenance traceable.", runtimeStatus: "HASH_MANIFEST_PRESENT; SIGNATURE_AND_IMMUTABLE_STORAGE_NOT_ESTABLISHED" },
      { name: "Reversibility Protocol", intent: "Make changes reversible or define a tested recovery path before execution.", runtimeStatus: "POLICY_DECLARED; PER_ACTION_RECOVERY_ENFORCEMENT_NOT_CONNECTED" },
      { name: "Human Authorization Principle", intent: "Require explicit human approval for consequential or externally visible actions.", runtimeStatus: "DISTRIBUTION_BLOCKED; AUTHORIZATION_WORKFLOW_NOT_CONNECTED" },
      { name: "Fail-Closed Principle", intent: "Block action when mandatory checks fail or are unavailable.", runtimeStatus: "DISTRIBUTION_BLOCKED_ON_MISSING_PROOF_AND_AUTHORIZATION" },
      { name: "Audit Trail / Immutable Evidence", intent: "Preserve attributable, timestamped, tamper-evident records.", runtimeStatus: "HASHED_MANIFEST_ONLY; DURABLE_IMMUTABLE_LEDGER_NOT_CONNECTED" },
      { name: "MMTAI Protocol v2", intent: "Apply documented modular multi-track governance contracts.", runtimeStatus: "REFERENCE_ONLY_NOT_EXECUTED_BY_STANDALONE_KINETIC" },
      { name: "MMTAI Protocol v3", intent: "Apply documented multi-track coordination and control contracts.", runtimeStatus: "REFERENCE_ONLY_NOT_EXECUTED_BY_STANDALONE_KINETIC" },
      { name: "NOPOT Protocol", intent: "Preserve the user's named NOPOT governance constraints.", runtimeStatus: "REFERENCE_ONLY; EXECUTABLE_CONTRACT_NOT_CONNECTED" },
      { name: "21% Iris First Protocol", intent: "Preserve the user's named Iris-first prioritization protocol.", runtimeStatus: "REFERENCE_ONLY; EXECUTABLE_CONTRACT_NOT_CONNECTED" },
      { name: "Z3/SMT Formal Verification", intent: "Prove only explicitly encoded properties within the solver's stated model and bounds.", runtimeStatus: "NOT_CONNECTED_TO_THIS_STANDALONE_ROUTE" },
      { name: "46-gate verification framework", intent: "Treat gates as security/release checkpoints, not as a solution score.", runtimeStatus: "NOT_RUN_BY_THIS_STANDALONE_ROUTE" },
      { name: "120 paradox reasoning foundation", intent: "Use documented paradoxes as reasoning constraints, never as a score or proof.", runtimeStatus: "CONNECTED_THROUGH_PARADOX_EATER_AND_TETHER_BUBBLE_ROUTING; NOT_PROOF" },
      { name: "21-stage evidence lifecycle", intent: "Track evidence from intake through validation, review, authorization and verification.", runtimeStatus: "NOT_CONNECTED_TO_THIS_STANDALONE_ROUTE" }
    ],
    invariant: "A protocol name or declared policy is not evidence that its executable controls are connected, tested or passing."
  };
  const executionGuidelines = {
    productPurpose: "Infinite Space Solution Engine: accept a real problem, develop a factual solution, verify it against evidence and proof, then specify just-in-time software tailored to the actual organization.",
    architectureRules: [
      "Keep Kinetic as the SOLVEX solution engine; do not merge Daisy AI/OS or Daisy-only subsystems into this service.",
      "Keep the 120 paradox reasoning foundation distinct from the 46 security/release gates; neither is a solution score and 120 is not 46.",
      "Preserve tenant isolation and do not expose one customer's data, evidence, decisions or software specification to another tenant.",
      "Use only authorized first-party/custom implementation paths; do not call third-party AI model APIs or silently introduce external model providers.",
      "Generate just-in-time software specifications from the verified customer problem and constraints; do not present placeholders, mock files, demo artifacts or prebuilt sample output as production implementation.",
      "Keep payments, payment gateways, marketplace transactions and financial execution disabled in this Kinetic service.",
      "Do not ingest the operator's own infrastructure failures as the business problem unless the operator explicitly selects them as the problem to solve."
    ],
    decisionBoundaries: [
      "Separate problem facts, assumptions, hypotheses, evidence, independent proof and conclusions.",
      "Every material claim must retain provenance, timestamp, source and confidence/uncertainty; missing data stays UNKNOWN.",
      "Do not claim business efficacy, savings, ROI, causation or successful deployment without measured and independently checkable results.",
      "Do not execute external actions, modify customer systems, alter terms or distribute generated software without the required human authorization.",
      "Preserve an attributable audit record and a defined rollback/recovery path for consequential changes."
    ],
    currentStandaloneLimitations: [
      "The Kinetic resolver, Paradox Eater intake, 120-record paradox corpus, Tether Bubble routing, TetherSession selected-edge execution, and execution-trace synchronization with the 54-worker shared-memory grid are connected in this route. The worker grid reports deterministic responsiveness only; it is not independent semantic reasoning or factual proof. Activation is not execution, and catalog SMT execution is not factual proof.",
      "This standalone Kinetic route does not execute the full 46-gate framework or 21-stage evidence lifecycle; MMTAI v2/v3, NOPOT, and Iris First remain outside this route.",
      "Independent customer-evidence retrieval, durable immutable audit storage, and signed release authorization remain disconnected. This route invokes the existing structural verifier and records UNVERIFIED/BLOCKED; it does not invent 21 passed stages, a human review, or a signature. Neon problem-submission writes stay unwired unless a separately tested executor is given SOLVEX_ENTERPRISE_DATABASE_URL.",
      "The Daisy cognitive runtime / Daisy OS is not included; only the canonical 54-node registry is used as Tether routing targets."
    ]
  };
  const manifest = createCrystalClearManifest({ problem, solution });
  const sandboxVerification = executed
    ? await verifySolutionOnly(universalSandboxPacket(problem, solution, universalEngine.decomposition.unknowns, universalEngine.decomposition.capabilitiesRequired))
    : sandboxSkipped("PARADOX_ENGINE_DID_NOT_EXECUTE");
  const remoteVerifier = await submitConfiguredVerifier(structuredSubmission, { solution });
  const learningBubbleCapture = captureLearningBubbleFromParadoxRun({
    tenantId: universalEngine.tenantId,
    problemId: universalEngine.problemId,
    problem,
    inputSha256: paradoxEater.receipt.inputSha256,
    solution,
    solutionSha256: universalEngine.jitArtifact.sha256,
    tetherNetwork,
    paradoxExecution,
    sandboxVerification,
  });

  res.setHeader("Cache-Control", "no-store");
  res.json({
    success: executed,
    creativeSolutionProtocol,
    solvexProtocolFramework,
    executionGuidelines,
    status: executed ? "SOLUTION_GENERATED_DISTRIBUTION_BLOCKED" : "PARADOX_ENGINE_NOT_EXECUTED",
    verification: {
      status: "NOT_VERIFIED",
      evidenceChecked: false,
      independentProof: false,
      explanation: !executed
        ? "The paradox engine did not execute, so this run is not a completed solution. The sandbox was not given the candidate."
        : sandboxVerification.status === "ACCEPTED"
          ? "The sandbox accepted the variables, problem, and solution only. That acceptance is not factual proof, and distribution stays blocked."
          : "The paradox engine executed. The sandbox did not accept the candidate, and distribution stays blocked.",
    },
    sandboxVerification,
    remoteVerifier,
    engine: { ...kernelStatus(), businessSolutionMode: "UNIVERSAL" },
    paradoxEater: paradoxEater.receipt,
    universalEngine: {
      contract: universalEngine.contract,
      problemId: universalEngine.problemId,
      jobId: universalEngine.jobId,
      tenantId: universalEngine.tenantId,
      enterpriseAssociation: universalEngine.enterpriseAssociation,
      supportingDocumentReceipt: universalEngine.supportingDocumentReceipt,
      classification: universalEngine.classification,
      domainAdapter: universalEngine.domainAdapter,
      paradoxesActivated: universalEngine.paradoxEater.activatedParadoxIds,
      jitArtifactSha256: universalEngine.jitArtifact.sha256,
      verification: universalEngine.verification,
      authorization: universalEngine.authorization,
      integrity: universalEngine.integrity,
      persistence: universalEngine.persistence,
    },
    paradoxExecution,
    learningBubbleCapture,
    tetherSynchronization,
    tetherNetwork,
    routingAssessment: heuristic,
    input: problem,
    solution,
    ...(internalExecution ? { softwareProject } : {}),
    crystalClear: manifest
  });
};

router.post(["/kinetic/solve", "/kinetic/execute"], requireTenantSessionForPublicSolve, handleKineticExecution);
router.post("/kinetic/internal/execute", requireExecutionTokenTenant, handleKineticExecution);

export default router;
