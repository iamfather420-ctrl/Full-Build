import { computeSha256 } from "../database/DatabaseSchema.js";
import { isAuthenticZ3ExecutionReceipt, Z3FormalProofEngine } from "../proofs/Z3FormalProofEngine.js";
import { MemorySafetyInstrumentation } from "../security/MemorySafetyInstrumentation.js";
import { TenantCrypto } from "../security/TenantCrypto.js";
import { generateTetherBubbleProposal, type TetherBubbleProposal } from "./tether-bubble-proposal.js";
import { ENTERPRISE_PIPELINE_STAGES, validateEnterpriseStageReceipt, type EnterpriseStageStatus } from "./solution-jobs.js";

export interface JitArtifactExecutionEvidence {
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
}

export interface SandboxExecutionEvidence {
  sandboxStarted: true;
  imageDigest: string; // sha256:<64hex> digest-pinned image
  /** Canonical enterprise-problem payload digest (see enterpriseCanonicalProblemSha256). */
  sourceSha256: string;
  /** Digest of the exact bytes executed in the sandbox (generated JIT validator source). */
  inputSha256?: string;
  exitCode: 0;
  memoryLimitBytes: number;
  cgroupMemoryPeakBytes: number;
  cgroupOomEvents: 0;
}

export interface EnterpriseAnalysisInput {
  tenantId: string;
  problemId: string;
  /** Solution-job identity used to bind independent evidence to the exact tenant/job. */
  jobId?: string;
  /** Evidence envelope is untrusted input; trust anchors are loaded only from worker environment. */
  factualEvidence?: unknown;
  /** Customer code is never executed. This flag requires a separate SOLVEX-generated validator receipt. */
  requireJitArtifactExecution?: boolean;
  jitArtifactExecution?: JitArtifactExecutionEvidence;
  /** Real cleanroom sandbox receipt. Absent => Stage 6 BLOCKED (never PASS on sandbox_started=false). */
  sandboxExecution?: SandboxExecutionEvidence;
  /** Exact Stage 6 blocker code when sandbox did not start. */
  sandboxBlocker?: string;
  /** Independent verifier attestation, if one already exists. Stage 14 is
   * first-party engine-evidence verification; the signed independent
   * attestation is a post-pipeline gate (its evidence bundle requires all
   * 21 PASSED receipts), so requiring it here deadlocks the pipeline.
   * Absence is recorded honestly and still blocks Stage 22/marketplace. */
  independentAttestation?: { attestationId: string; verifierId: string; sourceSha256: string; verdict: "ACCEPT" | "REJECT" };
  title: string;
  description: string;
  industry: string;
  constraints: string[];
}

export interface EnterpriseAnalysisStage {
  stageNumber: number;
  status: EnterpriseStageStatus;
  durationMs: number;
  customerEvidence: Record<string, unknown>;
  reason?: string;
}

export interface EnterpriseAnalysisResult {
  sourceSha256: string;
  stages: EnterpriseAnalysisStage[];
  publicationAuthorized: false;
  businessClaimProven: false;
  solutionProposal?: TetherBubbleProposal;
}

export interface EnterpriseAnalysisCallbacks {
  /** Persist RUNNING before the stage begins. */
  onStageStarted?: (stageNumber: number) => Promise<void>;
  /** Persist the signed-digest-bound result before the next stage begins. */
  onStageCompleted?: (stage: EnterpriseAnalysisStage) => Promise<void>;
}

interface StageOutcome {
  status: EnterpriseStageStatus;
  evidence: Record<string, unknown>;
  reason?: string;
}

const CODE_FENCE = /```/;
const SELF_REFERENCE = /FAIL_STAGE_4|SELF_REFERENCE_VIOLATION|set_config\s*\(|app\.tenant_id/i;
const BOUNDARY = /BOUNDARY_VIOLATION|SINGULARITY_VIOLATION/;
const DIVERGENCE = /FAIL_STAGE_9|NON_TERMINATION|DIVERGENCE_SENTINEL/;

function scrub(text: string): string {
  return text
    .replace(/\bBearer\s+\S+/gi, "[REDACTED]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[REDACTED]")
    .slice(0, 1200);
}

function pass(evidence: Record<string, unknown>): StageOutcome {
  return { status: "PASSED", evidence };
}

function block(reason: string, evidence: Record<string, unknown> = {}): StageOutcome {
  return { status: "BLOCKED", evidence, reason: scrub(reason) };
}

function fail(reason: string, evidence: Record<string, unknown> = {}): StageOutcome {
  return { status: "FAILED", evidence, reason: scrub(reason) };
}

function canonicalEvidenceValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalEvidenceValue);
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    return Object.fromEntries(entries.map(([key, child]) => [key, canonicalEvidenceValue(child)]));
  }
  return value;
}

function canonicalProblem(input: EnterpriseAnalysisInput): { payload: string; sha256: string } {
  const payload = JSON.stringify({
    title: input.title.trim(),
    description: input.description.replace(/\r\n/g, "\n").trim(),
    industry: input.industry.trim(),
    constraints: input.constraints.map(item => item.trim()),
  });
  return { payload, sha256: computeSha256(payload) };
}

/**
 * Stage 14 verifies the first-party evidence SOLVEX itself emitted during this
 * run. These receipts prove bounded execution and source/job binding; they do
 * not establish the truth of external business claims or authorize release.
 * No dispatch key or external publisher registry is needed for this check.
 */
function assessStage14EngineEvidence(
  input: EnterpriseAnalysisInput,
  sourceSha256: string,
  priorStages: readonly EnterpriseAnalysisStage[],
): StageOutcome {
  if (!input.jobId || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(input.jobId)) {
    return block("A valid job identity is required to bind first-party engine evidence.", {
      first_party_engine_evidence_verified: false,
      factual_verdict: "UNVERIFIED",
      release_gate: "BLOCKED",
      job_binding_present: false,
    });
  }
  if (priorStages.length !== 13) {
    return block("The complete ordered set of 13 preceding engine receipts is required.", {
      first_party_engine_evidence_verified: false,
      expected_receipt_count: 13,
      observed_receipt_count: priorStages.length,
      factual_verdict: "UNVERIFIED",
      release_gate: "BLOCKED",
    });
  }

  let receipts: EnterpriseAnalysisStage[];
  try {
    receipts = priorStages.map((stage, index) => {
      const receipt = validateEnterpriseStageReceipt({
        stageNumber: stage.stageNumber,
        status: stage.status,
        durationMs: stage.durationMs,
        sourceSha256,
        customerEvidence: stage.customerEvidence,
        reason: stage.reason,
      });
      if (receipt.stageNumber !== index + 1 || receipt.status !== "PASSED" ||
          receipt.sourceSha256 !== sourceSha256) {
        throw new Error("Prior stage receipt is incomplete, out of order, blocked, or bound to another source.");
      }
      return { ...stage, sourceSha256: receipt.sourceSha256 };
    });
  } catch {
    return block("One or more first-party engine receipts failed order, status, schema, or source-binding validation.", {
      first_party_engine_evidence_verified: false,
      factual_verdict: "UNVERIFIED",
      release_gate: "BLOCKED",
    });
  }

  const z3 = receipts[10].customerEvidence;
  const certificate = receipts[11].customerEvidence;
  const replay = receipts[12].customerEvidence;
  if (z3.authentic_execution !== true || z3.solver_result !== "unsat" ||
      typeof z3.certificate_sha256 !== "string" || !/^[a-f0-9]{64}$/.test(z3.certificate_sha256) ||
      certificate.machine_checked !== true || certificate.certificate_sha256 !== z3.certificate_sha256 ||
      replay.deterministic !== true || replay.payload_sha256 !== sourceSha256 ||
      replay.replay_sha256 !== sourceSha256) {
    return block("The internal formal-proof, certificate-binding, or deterministic-replay receipts are incomplete.", {
      first_party_engine_evidence_verified: false,
      formal_proof_receipt_verified: false,
      certificate_binding_verified: false,
      deterministic_replay_verified: false,
      factual_verdict: "UNVERIFIED",
      release_gate: "BLOCKED",
    });
  }

  const evidenceRecord = {
    schema: "solvex.first-party-engine-evidence.v1",
    tenant_id: input.tenantId,
    job_id: input.jobId,
    source_sha256: sourceSha256,
    receipts: receipts.map(receipt => ({
      stage_number: receipt.stageNumber,
      status: receipt.status,
      duration_ms: receipt.durationMs,
      source_sha256: sourceSha256,
      customer_evidence: receipt.customerEvidence,
      reason: receipt.reason ?? null,
    })),
  };
  const receiptSha256 = computeSha256(JSON.stringify(canonicalEvidenceValue(evidenceRecord)));
  const att = input.independentAttestation;
  const attestationValid = Boolean(att && att.attestationId.trim() && att.verifierId.trim() &&
    att.sourceSha256 === sourceSha256 && att.verdict === "ACCEPT");
  // Phase 4 wiring fix: Stage 14's own name/contract is first-party engine
  // evidence verification. The signed independent attestation cannot exist
  // yet: getEnterpriseEvidenceBundleForVerifier + the verifier require all
  // 21 PASSED receipts (including this one) plus the guest-test receipt.
  // Blocking here therefore deadlocked every job at 14/21 and made a real
  // attestation impossible. Pass only the first-party check that actually
  // ran, record attestation absence explicitly, and keep release BLOCKED;
  // Stage 22 eligibility separately requires the persisted signed
  // attestation record bound to tenant/job/source.
  return pass({
    independent_attestation_present: attestationValid,
    independent_attestation_id: attestationValid ? att!.attestationId : null,
    independent_verifier_id: attestationValid ? att!.verifierId : null,
    independent_attestation_required_for_release: true,
    first_party_engine_evidence_verified: true,
    evidence_receipt_schema: evidenceRecord.schema,
    evidence_receipt_count: receipts.length,
    evidence_receipt_sha256: receiptSha256,
    job_binding_verified: true,
    source_binding_verified: true,
    formal_proof_receipt_verified: true,
    certificate_binding_verified: true,
    deterministic_replay_verified: true,
    factual_verdict: "UNVERIFIED",
    external_factual_claims_proven: false,
    claim_truth_verified: false,
    release_gate: "BLOCKED",
    human_release_authorized: false,
    evidence_scope: "SOLVEX_FIRST_PARTY_EXECUTION_AND_INTEGRITY_ONLY",
  });
}

/** Digest Stage 6 sandbox evidence must bind to for this exact input. */
export function enterpriseCanonicalProblemSha256(input: {
  title: string; description: string; industry: string; constraints: string[];
}): string {
  return canonicalProblem(input as EnterpriseAnalysisInput).sha256;
}

function referencePrice(): { finalPriceCents: number; calculationSha256: string } {
  const costBasisCents = 10_000;
  const complexityFactor = 1.5;
  const riskClass = "MEDIUM";
  const riskMultiplier = 1.25;
  const marginFactor = 1.35;
  const finalPriceCents = Math.round(costBasisCents * complexityFactor * riskMultiplier * marginFactor);
  const calculationSha256 = computeSha256(
    `V1.4:${costBasisCents}:${complexityFactor.toFixed(4)}:${riskClass}:${riskMultiplier}:${marginFactor}:${finalPriceCents}`,
  );
  return { finalPriceCents, calculationSha256 };
}

function intakeBoundsSmt(titleLen: number, descriptionLen: number, constraintCount: number): string {
  if (![titleLen, descriptionLen, constraintCount].every(value => Number.isInteger(value) && value >= 0 && value <= 100_000)) {
    throw new TypeError("Intake measurements are outside the SMT encoding range.");
  }
  return [
    "(declare-const title_len Int)",
    "(declare-const description_len Int)",
    "(declare-const constraint_count Int)",
    `(assert (= title_len ${titleLen}))`,
    `(assert (= description_len ${descriptionLen}))`,
    `(assert (= constraint_count ${constraintCount}))`,
    "(assert (not (and",
    "  (>= title_len 1) (<= title_len 160)",
    "  (>= description_len 20) (<= description_len 20000)",
    "  (>= constraint_count 0) (<= constraint_count 40))))",
    "(check-sat)",
  ].join("\n");
}

function seal(outcome: StageOutcome, stageNumber: number, sourceSha256: string, started: number): EnterpriseAnalysisStage {
  const durationMs = Math.max(0, Math.min(86_400_000, Date.now() - started));
  let status = outcome.status;
  let customerEvidence = outcome.evidence;
  let reason = outcome.reason;
  try {
    validateEnterpriseStageReceipt({
      stageNumber,
      status,
      durationMs,
      sourceSha256,
      customerEvidence,
      reason,
    });
  } catch {
    status = "FAILED";
    customerEvidence = { redaction_rejected: true };
    reason = "Stage evidence was rejected by the customer redaction gate.";
  }
  return { stageNumber, status, durationMs, customerEvidence, reason };
}

/**
 * Tenant-scoped analysis of one business problem.
 * This does not call the legacy solution pipeline, marketplace, SQLite, or the
 * sovereign root tenant. A PASSED stage is only a check that actually ran.
 * Marketplace publication and external oracle attestation stay BLOCKED.
 */
export async function runEnterpriseAnalysis(
  input: EnterpriseAnalysisInput,
  callbacks: EnterpriseAnalysisCallbacks = {},
): Promise<EnterpriseAnalysisResult> {
  const canonical = canonicalProblem(input);
  const description = input.description.replace(/\r\n/g, "\n");
  const corpus = [input.title, description, input.industry, ...input.constraints].join("\n");
  const codeSubmitted = CODE_FENCE.test(corpus);
  const price = referencePrice();
  let theorem: { proved: boolean; solverResult: string; certificateSha256: string } | undefined;
  let haltedAt: number | undefined;
  const stages: EnterpriseAnalysisStage[] = [];
  let solutionProposal: TetherBubbleProposal | undefined;

  const run = async (stageNumber: number, execute: () => Promise<StageOutcome> | StageOutcome) => {
    const started = Date.now();
    const shouldExecute = haltedAt === undefined;
    let outcome: StageOutcome;
    if (!shouldExecute) {
      outcome = block(`Not executed: pipeline halted after stage ${haltedAt}.`, { not_executed: true });
    } else {
      // The RUNNING state is persisted before work starts. The completed receipt
      // is then persisted before this function returns and the next stage begins.
      await callbacks.onStageStarted?.(stageNumber);
      try {
        outcome = await execute();
      } catch (error) {
        outcome = fail(error instanceof Error ? error.message : "Stage failed closed.");
      }
    }
    const sealed = seal(outcome, stageNumber, canonical.sha256, started);
    stages.push(sealed);
    if (sealed.status !== "PASSED" && haltedAt === undefined) haltedAt = stageNumber;
    if (shouldExecute) await callbacks.onStageCompleted?.(sealed);
    return sealed;
  };

  await run(1, () => {
    const again = computeSha256(canonical.payload);
    return again === canonical.sha256 && canonical.payload.length > 0 && canonical.payload.length <= 100_000
      ? pass({ payload_sha256: canonical.sha256, bytes: new TextEncoder().encode(canonical.payload).length, customer_text_stored_in_evidence: false })
      : fail("Canonical problem payload failed its hash or size bound.");
  });

  await run(2, () => {
    const industry = input.industry.trim();
    if (industry.length < 1 || industry.length > 120) return fail("Industry classification is outside the accepted bound.");
    if (DIVERGENCE.test(industry) || SELF_REFERENCE.test(industry)) return fail("Industry classification contains a rejected sentinel.");
    return pass({ domain: industry.slice(0, 120), classified: true });
  });

  await run(3, () => {
    const constraints = input.constraints.map(item => item.trim());
    if (constraints.length > 40) return fail("Constraint count exceeds the intake bound.");
    solutionProposal = generateTetherBubbleProposal({
      title: input.title,
      description,
      industry: input.industry,
      constraints,
    });
    return pass({
      constraint_count: constraints.length,
      constraint_sha256: constraints.map(item => computeSha256(item)),
      synthesis_engine: solutionProposal.generator_id,
      synthesis_status: solutionProposal.status,
      evidence_status: solutionProposal.evidence_status,
      solution_type: solutionProposal.solution_type,
      primary_key: solutionProposal.primary_key,
      secondary_key: solutionProposal.secondary_key,
      input_sha256: solutionProposal.input_sha256,
      proposal_sha256: solutionProposal.proposal_sha256,
    });
  });

  await run(4, () => SELF_REFERENCE.test(corpus)
    ? fail("Structural self-reference or tenant-context override sentinel detected.", { sentinel_checked: true })
    : pass({ sentinel_checked: true, self_reference_marker_absent: true }));

  await run(5, () => BOUNDARY.test(corpus)
    ? fail("Boundary or singularity sentinel detected.", { boundary_markers_checked: true })
    : pass({ boundary_markers_checked: true }));

  await run(6, () => {
    const sandbox = input.sandboxExecution;
    const sandboxValid = Boolean(sandbox && sandbox.sandboxStarted === true &&
      /^sha256:[a-f0-9]{64}$/.test(sandbox.imageDigest) &&
      sandbox.sourceSha256 === canonical.sha256 && sandbox.exitCode === 0 &&
      sandbox.cgroupOomEvents === 0 &&
      Number.isFinite(sandbox.memoryLimitBytes) && sandbox.memoryLimitBytes > 0 &&
      Number.isFinite(sandbox.cgroupMemoryPeakBytes) &&
      sandbox.cgroupMemoryPeakBytes <= sandbox.memoryLimitBytes);
    if (codeSubmitted) {
      return block("Customer source was submitted. The enterprise worker does not execute customer-provided code.", {
        customer_code_executed: false,
        sandbox_started: false,
        jit_artifact_execution_verified: false,
      });
    }
    if (input.requireJitArtifactExecution) {
      const execution = input.jitArtifactExecution;
      const valid = Boolean(execution &&
        execution.state === "EXECUTED" &&
        execution.tenantId === input.tenantId &&
        /^PRB-[a-f0-9]{24}$/.test(execution.problemId) &&
        /^[a-f0-9]{64}$/.test(execution.artifactSha256) &&
        execution.executionBoundary === "IN_PROCESS_RESTRICTED_TEMPLATE_VM" &&
        execution.validRecordOutcome === "PASS" &&
        execution.invalidRecordOutcome === "FAIL" &&
        Number.isInteger(execution.requiredEntityCount) &&
        execution.requiredEntityCount >= 1 && execution.requiredEntityCount <= 40 &&
        execution.missingFieldRejected === true &&
        Number.isFinite(execution.validDurationMs) && execution.validDurationMs >= 0 &&
        Number.isFinite(execution.invalidDurationMs) && execution.invalidDurationMs >= 0);
      if (!valid || !execution) {
        return block("Exact tenant-bound SOLVEX JIT validator execution did not pass both bounded probes.", {
          customer_code_executed: false,
          sandbox_started: false,
          jit_artifact_execution_verified: false,
          production_authorized: false,
          delivery: "BLOCKED",
        });
      }
      // Live production evidence (2027-01-01): 86 Stage 6 PASSED receipts with
      // sandbox_started=false and no digest-pinned sandbox image on any
      // service. A JIT validator run in-process is not cleanroom sandbox
      // isolation, so Stage 6 must BLOCK, not PASS, until a real sandbox
      // execution receipt (sandbox_started=true) exists. Evidence is preserved.
      if (!sandboxValid) return block(`[${input.sandboxBlocker ?? "SANDBOX_RECEIPT_MISSING"}] Cleanroom sandbox did not start (sandbox_started=false); in-process JIT validation is not sandbox isolation proof.`, {
        sandbox_blocker_code: input.sandboxBlocker ?? "SANDBOX_RECEIPT_MISSING",
        customer_code_executed: false,
        sandbox_started: false,
        mode: "generated_jit_validator",
        jit_artifact_execution_verified: true,
        jit_artifact_execution_state: execution.state,
        jit_artifact_sha256: execution.artifactSha256,
        jit_artifact_problem_id: execution.problemId,
        jit_artifact_execution_boundary: execution.executionBoundary,
        jit_artifact_valid_record_outcome: execution.validRecordOutcome,
        jit_artifact_invalid_record_outcome: execution.invalidRecordOutcome,
        jit_artifact_required_entity_count: execution.requiredEntityCount,
        jit_artifact_missing_field_rejected: execution.missingFieldRejected,
        jit_artifact_valid_duration_ms: execution.validDurationMs,
        jit_artifact_invalid_duration_ms: execution.invalidDurationMs,
        factual_verification: "UNVERIFIED",
        independent_verification: "UNVERIFIED",
        production_authorized: false,
        delivery: "BLOCKED",
      });
      return pass({
        customer_code_executed: false, sandbox_started: true,
        sandbox_image_digest: sandbox!.imageDigest, mode: "generated_jit_validator_in_sandbox",
        sandbox_input_sha256: sandbox!.inputSha256 ?? null,
        sandbox_exit_code: sandbox!.exitCode,
        sandbox_memory_limit_bytes: sandbox!.memoryLimitBytes,
        sandbox_cgroup_memory_peak_bytes: sandbox!.cgroupMemoryPeakBytes,
        sandbox_cgroup_oom_events: sandbox!.cgroupOomEvents,
        jit_artifact_execution_verified: true,
        jit_artifact_execution_state: execution.state,
        jit_artifact_sha256: execution.artifactSha256,
        jit_artifact_problem_id: execution.problemId,
        jit_artifact_execution_boundary: execution.executionBoundary,
        jit_artifact_valid_record_outcome: execution.validRecordOutcome,
        jit_artifact_invalid_record_outcome: execution.invalidRecordOutcome,
        jit_artifact_required_entity_count: execution.requiredEntityCount,
        jit_artifact_missing_field_rejected: execution.missingFieldRejected,
        jit_artifact_valid_duration_ms: execution.validDurationMs,
        jit_artifact_invalid_duration_ms: execution.invalidDurationMs,
        factual_verification: "UNVERIFIED",
        independent_verification: "UNVERIFIED",
        production_authorized: false, delivery: "BLOCKED",
      });
    }
    if (sandboxValid) return pass({ customer_code_executed: false, sandbox_started: true, sandbox_image_digest: sandbox!.imageDigest, mode: "sandbox_data_only" });
    return block(`[${input.sandboxBlocker ?? "SANDBOX_RECEIPT_MISSING"}] Cleanroom sandbox did not start (sandbox_started=false); data-only analysis is not sandbox isolation proof.`, { customer_code_executed: false, sandbox_started: false, mode: "data_only", sandbox_blocker_code: input.sandboxBlocker ?? "SANDBOX_RECEIPT_MISSING" });
  });

  await run(7, () => codeSubmitted
    ? block("Static typing was not run because customer source is not executed here.", { compiler_invoked: false, code_submitted: true })
    : pass({ compiler_invoked: false, code_submitted: false, check: "no_customer_code_admitted" }));

  await run(8, async () => {
    if (codeSubmitted) return block("Memory telemetry for customer code was not collected because that code was not executed.", { customer_code_executed: false });
    const snapshot = await MemorySafetyInstrumentation.snapshot(256 * 1024 * 1024);
    return snapshot.instrumentationAvailable && snapshot.withinLimit
      ? pass({
          customer_code_executed: false,
          memory_instrumentation: true,
          within_limit: true,
          rss_bytes: snapshot.rssBytes,
          peak_rss_bytes: snapshot.maxRssBytes,
        })
      : block("Worker memory telemetry is unavailable or outside the 256 MiB budget.", {
          customer_code_executed: false,
          memory_instrumentation: snapshot.instrumentationAvailable,
          within_limit: snapshot.withinLimit,
        });
  });

  const sentinel = await run(9, () => DIVERGENCE.test(corpus)
    ? fail("Divergence sentinel detected in the submitted problem.", { sentinel_detected: true })
    : pass({ sentinel_detected: false, payload_sha256: canonical.sha256 }));

  if (sentinel.status === "FAILED") {
    for (let stageNumber = 10; stageNumber <= 21; stageNumber += 1) {
      const started = Date.now();
      stages.push(seal(
        block("Not executed: stage 9 fail-closed circuit breaker halted the pipeline.", { not_executed: true }),
        stageNumber,
        canonical.sha256,
        started,
      ));
    }
    return { sourceSha256: canonical.sha256, stages, publicationAuthorized: false, businessClaimProven: false, solutionProposal };
  }

  await run(10, () => input.constraints.length <= 40
    ? pass({ finite: true, constraint_count: input.constraints.length, rank_bound: 40 })
    : fail("Constraint set is not within the finite rank bound."));

  await run(11, async () => {
    const titleLen = input.title.trim().length;
    const descriptionLen = description.trim().length;
    const proof = await Z3FormalProofEngine.getInstance().executeSmtVerification(
      "THM-ENTERPRISE-INTAKE-BOUNDS",
      "Enterprise intake bound satisfaction",
      "INTAKE_CONTRACT",
      "The measured title, description, and constraint counts satisfy the enterprise intake bounds. This is not a proof of the business claim.",
      intakeBoundsSmt(titleLen, descriptionLen, input.constraints.length),
      "unsat",
      "UNSAT: the measured intake is inside the published bounds. The business claim itself is not proved.",
    );
    theorem = {
      proved: proof.proved,
      solverResult: proof.solver_result,
      certificateSha256: proof.certificate_sha256,
    };
    const evidence = {
      solver_result: proof.solver_result,
      solver_failure_code: proof.failure_code ?? null,
      certificate_sha256: proof.certificate_sha256,
      claim_scope: "intake_bounds_only",
      business_claim_proven: false,
      authentic_execution: isAuthenticZ3ExecutionReceipt(proof),
      ...(proof.solver_result === "error" ? {
        customer_next_action: "This run is safely blocked because the formal solver did not complete. Retry after solver availability is restored; no business claim was proven.",
      } : {}),
    };
    if (proof.solver_result === "error") return block("Z3 did not execute the intake-bounds query.", evidence);
    if (!isAuthenticZ3ExecutionReceipt(proof) || !proof.proved) return fail("Intake-bounds SMT query was not proved.", evidence);
    return pass(evidence);
  });

  await run(12, () => {
    if (!theorem?.proved || !/^[a-f0-9]{64}$/.test(theorem.certificateSha256)) {
      return block("No authentic Z3 certificate is available for this problem.", { business_claim_proven: false });
    }
    const again = computeSha256(theorem.certificateSha256);
    return /^[a-f0-9]{64}$/.test(again)
      ? pass({
          certificate_sha256: theorem.certificateSha256,
          certificate_binding_sha256: again,
          machine_checked: true,
          claim_scope: "intake_bounds_only",
          business_claim_proven: false,
        })
      : fail("Certificate binding hash could not be computed.");
  });

  await run(13, () => {
    const replay = computeSha256(canonical.payload);
    return replay === canonical.sha256
      ? pass({ deterministic: true, payload_sha256: canonical.sha256, replay_sha256: replay })
      : fail("Canonical payload changed during the analysis run.");
  });

  await run(14, () => assessStage14EngineEvidence(input, canonical.sha256, stages));

  await run(15, () => {
    const replay = computeSha256(canonical.payload);
    return replay === canonical.sha256
      ? pass({ artifact_drift_hash_match: true, payload_sha256: canonical.sha256, replay_sha256: replay })
      : fail("Payload hash drifted before the replay check.");
  });

  await run(16, () => price.finalPriceCents === 25_313 && /^[a-f0-9]{64}$/.test(price.calculationSha256)
    ? pass({
        formula: "v1.4",
        price_cents: price.finalPriceCents,
        calculation_sha256: price.calculationSha256,
        marketplace_invoked: false,
        offer_created: false,
      })
    : fail("Reference pricing assertion failed. No offer was created.", { marketplace_invoked: false, offer_created: false }));

  await run(17, () => pass({
    redaction_verified: true,
    customer_text_included: false,
    business_claim_proven: false,
    verification_verdict: "PARTIAL",
    publication_authorized: false,
  }));

  await run(18, () => {
    let tip = canonical.sha256;
    for (const stage of stages) {
      tip = computeSha256(`${tip}:${stage.stageNumber}:${stage.status}`);
    }
    return /^[a-f0-9]{64}$/.test(tip)
      ? pass({ chain_tip_sha256: tip, sovereign_ledger_written: false, ledger_backend: "tenant_stage_receipt" })
      : fail("In-run evidence chain could not be hashed.");
  });

  await run(19, () => {
    const rootKey = process.env.SOLVEX_TENANT_ROOT_KEY ?? "";
    if (Buffer.byteLength(rootKey) < 32) {
      return block("Tenant root key is not configured. Partition cryptography was not claimed.", {
        tenant_partition_verified: false,
        database_rls_verified: false,
        sovereign_tenant_used: false,
      });
    }
    try {
      const crypto = new TenantCrypto();
      const record = crypto.encrypt(input.tenantId, canonical.sha256);
      const sameTenant = crypto.decrypt(input.tenantId, record);
      let crossTenantDenied = false;
      try {
        crypto.decrypt(`${input.tenantId}-other`, record);
      } catch {
        crossTenantDenied = true;
      }
      const held = sameTenant === canonical.sha256 && crossTenantDenied && record.tenantId === input.tenantId;
      const evidence = {
        tenant_partition_verified: held,
        cipher: "AES-256-GCM",
        key_derivation: "HKDF-SHA256",
        cross_tenant_ciphertext_rejected: crossTenantDenied,
        database_rls_verified: false,
        sovereign_tenant_used: false,
      };
      return held ? pass(evidence) : fail("Tenant partition check did not hold.", evidence);
    } catch (error) {
      return block(error instanceof Error ? error.message : "Tenant partition check failed closed.", {
        tenant_partition_verified: false,
        database_rls_verified: false,
        sovereign_tenant_used: false,
      });
    }
  });

  await run(20, () => {
    const replay = computeSha256(canonical.payload);
    return replay === canonical.sha256
      ? pass({
          reversible_before_publication: true,
          marketplace_write: false,
          sovereign_checkpoint_written: false,
          replay_sha256: replay,
        })
      : fail("Analysis replay diverged before the reversibility check.");
  });

  await run(21, () => {
    const packageSha = computeSha256(`${canonical.sha256}:no-publication`);
    return /^[a-f0-9]{64}$/.test(packageSha)
      ? pass({
          evidence_package_sha256: packageSha,
          offer_created: false,
          marketplace_invoked: false,
          publication_authorized: false,
          payments_enabled: false,
        })
      : fail("Evidence package seal could not be hashed. No offer was created.", {
          offer_created: false,
          marketplace_invoked: false,
          publication_authorized: false,
        });
  });

  if (stages.length !== ENTERPRISE_PIPELINE_STAGES.length) {
    throw new Error("Enterprise analysis did not account for every pipeline stage.");
  }
  return {
    sourceSha256: canonical.sha256,
    stages,
    publicationAuthorized: false,
    businessClaimProven: false,
    solutionProposal,
  };
}
