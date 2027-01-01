import { createHash, randomUUID } from "node:crypto";
import vm from "node:vm";
import { ingestWithParadoxEater, ingestUniversalTriggers, type ParadoxEaterHypothesis } from "./paradox-eater";
import { buildEnvironmentalNoiseSolution } from "./environmental-noise-vibration-solution";

/**
 * Domain-neutral intake for the Infinite Space Solution Engine.
 *
 * Every problem uses the same path. A domain label is not a solution.
 * This function does not select a playbook, admit a paradox into the
 * trusted 120-contract registry, sign a manifest, or authorize release.
 */

export const UNIVERSAL_ENGINE_CONTRACT = "SOLVEX_UNIVERSAL_PROBLEM_V1";

// Industry/category is descriptive metadata. Overall request-size limits protect the service.

export class UniversalSubmissionError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "UniversalSubmissionError";
    this.code = code;
  }
}

export interface UniversalProblemSubmission {
  title: string;
  description: string;
  category?: string;
  objectives?: string[];
  constraints?: string[];
  stakeholders?: string[];
  affectedSystems?: string[];
  knownCauses?: string[];
  unknowns?: string[];
  evidenceReferences?: Array<{ label: string; provenance: string }>;
  financialImpact?: string;
  complianceConstraints?: string[];
  tenantId?: string;
  desiredOutcomes?: string[];
  expected_outcome?: string | null;
  engineering_spec?: Record<string, string>;
  enterpriseProblemId?: string;
  enterpriseJobId?: string;
  supportingDocuments?: Array<{id:string;problemId:string;filename:string;mimeType:string;sizeBytes:number;sha256:string;extractionStatus:string;extractedSha256:string;text:string}>;
  fixtureClass?: string;
  hypotheses?: ParadoxEaterHypothesis[];
}

type DomainId = "GENERAL_PURPOSE";

const ENGINEERING_SPEC_FIELDS = [
  "businessProblemTitle", "industry", "completeProblemDescription", "operatingEnvironment",
  "requiredSystemCapabilities", "requiredInputsDataSources", "processingDecisionLogic",
  "integrationInterfaceRequirements", "securityPrivacyAuthorization", "functionalRequirements",
  "nonfunctionalRequirements", "constraintsProhibitedBehaviors", "failureHandlingRecovery",
  "requiredOutputsDeliverables", "verificationAcceptanceCriteria", "productionDeploymentRequirements",
  "finalEndResult",
] as const;

function coerceEngineeringSpec(value: unknown): Record<string, string> | undefined {
  if (value === undefined || value === null) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new UniversalSubmissionError("INVALID_ENGINEERING_SPEC", "engineering_spec must be an object containing all 17 sections");
  }
  const record = value as Record<string, unknown>;
  const allowed = new Set<string>(ENGINEERING_SPEC_FIELDS);
  if (Object.keys(record).some(key => !allowed.has(key)) ||
      ENGINEERING_SPEC_FIELDS.some(key => typeof record[key] !== "string" || !(record[key] as string).trim())) {
    throw new UniversalSubmissionError("INVALID_ENGINEERING_SPEC", "engineering_spec must contain exactly the 17 non-empty canonical sections");
  }
  const result: Record<string, string> = {};
  let total = 0;
  for (const key of ENGINEERING_SPEC_FIELDS) {
    const item = (record[key] as string).trim();
    if (item.length > 12_000) throw new UniversalSubmissionError("INVALID_ENGINEERING_SPEC", `${key} exceeds 12,000 characters`);
    total += item.length;
    result[key] = item;
  }
  if (total > 20_000) throw new UniversalSubmissionError("INVALID_ENGINEERING_SPEC", "combined engineering_spec exceeds 20,000 characters");
  return result;
}

const memoryReceipts = new Map<string, UniversalSolutionReceipt>();

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

const JIT_HEADER = "// SOLVEX just-in-time artifact. Generated for this problem only.\n// Deployment and production execution are not authorized.\n";

// Keep generated validation bounded while allowing normal runtime variance.
// The restricted VM and source checks remain unchanged.
const JIT_VALIDATOR_TIMEOUT_MS = 250;

export function executeGeneratedValidator(source: string, record: Record<string, unknown>): { ok: boolean; missing: string[] } {
  if (!source.startsWith(JIT_HEADER) || !source.includes("productionAuthorized: false")) {
    throw new Error("JIT_EXECUTION_REFUSED");
  }
  if (/\beval\s*\(|\bFunction\s*\(|\brequire\s*\(|\bimport\s+|process\.|child_process|\bfs\b|globalThis|\bwhile\s*\(|\bfor\s*\(/.test(source)) {
    throw new Error("JIT_EXECUTION_REFUSED");
  }
  const transformed = source.replace(/^export const /gm, "const ").replace(/^export function /gm, "function ");
  const sandbox: { record: Record<string, unknown>; result?: { ok: boolean; missing: string[] } } = { record };
  vm.runInNewContext(`${transformed}\nresult = validateRecord(record);`, sandbox, { timeout: JIT_VALIDATOR_TIMEOUT_MS });
  if (!sandbox.result || typeof sandbox.result.ok !== "boolean" || !Array.isArray(sandbox.result.missing)) {
    throw new Error("JIT_EXECUTION_REFUSED");
  }
  return { ok: sandbox.result.ok, missing: sandbox.result.missing.map((item) => String(item)) };
}


export function smokeTestGeneratedJitArtifact(
  artifact: UniversalSolutionReceipt["jitArtifact"],
  requiredEntities: readonly string[],
) {
  const integrityOk = sha256(artifact.source) === artifact.sha256;
  if (!integrityOk || artifact.productionAuthorized || artifact.deployed || requiredEntities.length === 0) {
    return {
      contract: "SOLVEX_UNIVERSAL_JIT_SANDBOX_V1",
      state: "LOCAL_JIT_SMOKE_TEST_BLOCKED" as const,
      artifactSha256: artifact.sha256,
      tenantId: artifact.tenantId,
      testCases: [],
      executionEnvironment: "RESTRICTED_NODE_VM",
      externalSystemsContacted: false,
      productionExecutionAuthorized: false,
      independentProof: false,
    };
  }
  const completeRecord = Object.fromEntries(requiredEntities.map((key) => [key, "SOLVEX_SANDBOX_PROBE"]));
  const valid = executeGeneratedValidator(artifact.source, completeRecord);
  const missingKey = requiredEntities[0];
  const incompleteRecord = { ...completeRecord };
  delete (incompleteRecord as Record<string, unknown>)[missingKey];
  const invalid = executeGeneratedValidator(artifact.source, incompleteRecord);
  const testCases = [
    { id: "ALL_REQUIRED_FIELDS_ACCEPTED", passed: valid.ok && valid.missing.length === 0 },
    { id: "MISSING_REQUIRED_FIELD_REJECTED", passed: !invalid.ok && invalid.missing.includes(missingKey) },
  ];
  return {
    contract: "SOLVEX_UNIVERSAL_JIT_SANDBOX_V1",
    state: testCases.every((item) => item.passed) ? "LOCAL_JIT_SMOKE_TEST_PASSED" as const : "LOCAL_JIT_SMOKE_TEST_FAILED" as const,
    artifactSha256: artifact.sha256,
    tenantId: artifact.tenantId,
    testCases,
    executionEnvironment: "RESTRICTED_NODE_VM",
    externalSystemsContacted: false,
    productionExecutionAuthorized: false,
    independentProof: false,
  };
}

export interface StructuralAssessment {
  state: "ASSESSMENT_BLOCKED" | "ASSESSMENT_COMPLETE";
  integrity: "FAILED" | "VERIFIED";
  factual_verdict: "UNVERIFIED";
  release_authorization: "BLOCKED";
  attestation: "NOT_ISSUED";
  blockers: string[];
  verifier_id: string;
}

/**
 * Intake-time candidate check. This is intentionally narrower than the
 * enterprise release verifier: it validates the generated artifact digest
 * and its non-empty tenant/job tuple, but does not require enterprise worker
 * stage receipts before an enterprise job exists.
 *
 * The 21 ordered source-bound receipts remain mandatory in
 * assessEnterpriseVerificationInput() before enterprise release review.
 */
export function assessUniversalCandidate(input: {
  tenantId: string;
  jobId: string;
  artifactSource: string;
  artifactSha256: string;
}): StructuralAssessment {
  const sourceBytes = Buffer.from(input.artifactSource, "utf8");
  const observedSha256 = sha256(input.artifactSource);
  const bindingValid = typeof input.tenantId === "string" && /^[A-Za-z0-9:_-]{1,80}$/.test(input.tenantId)
    && typeof input.jobId === "string" && input.jobId.trim().length > 0;
  const digestValid = /^[a-f0-9]{64}$/.test(input.artifactSha256)
    && observedSha256 === input.artifactSha256;
  const valid = bindingValid && digestValid && sourceBytes.length > 0;
  return {
    state: valid ? "ASSESSMENT_COMPLETE" : "ASSESSMENT_BLOCKED",
    integrity: valid ? "VERIFIED" : "FAILED",
    factual_verdict: "UNVERIFIED",
    release_authorization: "BLOCKED",
    attestation: "NOT_ISSUED",
    blockers: valid
      ? [
          "ENTERPRISE_21_STAGE_PIPELINE_NOT_RUN",
          "FACTUAL_VERIFICATION_NOT_PERFORMED",
          "HUMAN_RELEASE_AUTHORIZATION_NOT_GRANTED",
        ]
      : ["CANDIDATE_ARTIFACT_BINDING_OR_DIGEST_INVALID"],
    verifier_id: "solvex-universal-candidate-local",
  };
}

export interface DurableWritePlan {
  problem_submissions: "ELIGIBLE_NOT_WRITTEN" | "BLOCKED_SCHEMA_CONSTRAINT";
  solution_jobs: "BLOCKED_REQUIRES_HUMAN_REVIEW_ROW";
  solution_job_stage_evidence: "BLOCKED_REQUIRES_SOLUTION_JOB";
  solution_job_artifacts: "BLOCKED_REQUIRES_SOLUTION_JOB";
  solution_job_integrity_assessments: "BLOCKED_REQUIRES_SOLUTION_JOB";
  solution_job_verifications: "REFUSED_NO_AUTHORIZED_SIGNATURE";
  humanReviewInvented: false;
  signatureInvented: false;
}

export function durableWritePlan(input: { title: string; description: string; industry: string }): DurableWritePlan {
  const eligible = input.title.length >= 1 && input.title.length <= 160
    && input.description.length >= 20 && input.description.length <= 20000
    && input.industry.length >= 1 && input.industry.length <= 120;
  return {
    problem_submissions: eligible ? "ELIGIBLE_NOT_WRITTEN" : "BLOCKED_SCHEMA_CONSTRAINT",
    solution_jobs: "BLOCKED_REQUIRES_HUMAN_REVIEW_ROW",
    solution_job_stage_evidence: "BLOCKED_REQUIRES_SOLUTION_JOB",
    solution_job_artifacts: "BLOCKED_REQUIRES_SOLUTION_JOB",
    solution_job_integrity_assessments: "BLOCKED_REQUIRES_SOLUTION_JOB",
    solution_job_verifications: "REFUSED_NO_AUTHORIZED_SIGNATURE",
    humanReviewInvented: false,
    signatureInvented: false,
  };
}

export interface SqlExecutor {
  query(text: string, params: readonly unknown[]): Promise<Record<string, unknown>[]>;
}

export async function writeEligibleProblemSubmission(
  input: { tenantId: string; title: string; description: string; industry: string; constraints: string[]; problemId: string },
  sql: SqlExecutor,
): Promise<{ status: "WRITTEN_AND_READ_BACK" | "BLOCKED_SCHEMA_CONSTRAINT" | "READ_BACK_MISMATCH"; durableRecordId: string | null; tablesWritten: string[] }> {
  if (durableWritePlan(input).problem_submissions !== "ELIGIBLE_NOT_WRITTEN") {
    return { status: "BLOCKED_SCHEMA_CONSTRAINT", durableRecordId: null, tablesWritten: [] };
  }
  const id = randomUUID();
  const constraints = [...input.constraints, `solvex:problem_id=${input.problemId}`];
  await sql.query(
    `WITH tenant_context AS MATERIALIZED (
       SELECT set_config('app.tenant_id', $1, true) AS tenant_id
     )
     INSERT INTO solvex_enterprise.problem_submissions
       (id, tenant_id, submitted_by, title, description, industry, constraints, status)
     SELECT $2::uuid, tenant_context.tenant_id, $3, $4, $5, $6, $7::jsonb, 'RECEIVED'
     FROM tenant_context
     RETURNING id`,
    [input.tenantId, id, "solvex-universal-engine", input.title, input.description, input.industry, JSON.stringify(constraints)],
  );
  const read = await sql.query(
    `WITH tenant_context AS MATERIALIZED (
       SELECT set_config('app.tenant_id', $1, true) AS tenant_id
     )
     SELECT p.id, p.tenant_id, p.title, p.description
       FROM solvex_enterprise.problem_submissions p
       CROSS JOIN tenant_context
      WHERE p.tenant_id = tenant_context.tenant_id AND p.id = $2::uuid`,
    [input.tenantId, id],
  );
  const row = read[0];
  if (!row || String(row.id) !== id || String(row.title) !== input.title || String(row.tenant_id) !== input.tenantId || String(row.description) !== input.description) {
    return { status: "READ_BACK_MISMATCH", durableRecordId: null, tablesWritten: ["solvex_enterprise.problem_submissions"] };
  }
  return { status: "WRITTEN_AND_READ_BACK", durableRecordId: id, tablesWritten: ["solvex_enterprise.problem_submissions"] };
}

export async function submitConfiguredVerifier(
  variables: Omit<UniversalProblemSubmission, "tenantId" | "fixtureClass" | "hypotheses">,
  receipt: { solution: unknown },
): Promise<
  | { submitted: false; accepted: false; reason: "VERIFIER_NOT_CONFIGURED" | "VERIFIER_URL_REFUSED" | "VERIFIER_UNREACHABLE" }
  | { submitted: true; accepted: boolean; httpStatus: number; assessment: Record<string, unknown> | null }
> {
  const base = process.env.SOLVEX_VERIFIER_BASE_URL?.trim() ?? "";
  const token = process.env.SOLVEX_VERIFIER_REQUEST_TOKEN ?? "";
  if (!base || token.length < 32) return { submitted: false, accepted: false, reason: "VERIFIER_NOT_CONFIGURED" };
  let url: URL;
  try { url = new URL("/verify", base.endsWith("/") ? base : `${base}/`); }
  catch { return { submitted: false, accepted: false, reason: "VERIFIER_URL_REFUSED" }; }
  if (url.protocol !== "https:") return { submitted: false, accepted: false, reason: "VERIFIER_URL_REFUSED" };
  const body = {
    variables: {
      title: variables.title, description: variables.description, category: variables.category ?? null,
      objectives: variables.objectives ?? [], constraints: variables.constraints ?? [],
      stakeholders: variables.stakeholders ?? [], affectedSystems: variables.affectedSystems ?? [],
      knownCauses: variables.knownCauses ?? [], unknowns: variables.unknowns ?? [],
      evidenceReferences: variables.evidenceReferences ?? [], financialImpact: variables.financialImpact ?? null,
      complianceConstraints: variables.complianceConstraints ?? [], desiredOutcomes: variables.desiredOutcomes ?? [],
      expected_outcome: variables.expected_outcome ?? null,
      engineering_spec: variables.engineering_spec ?? null,
    },
    solution: receipt.solution,
  };
  try {
    const response = await fetch(url, {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
    });
    let assessment: Record<string, unknown> | null = null;
    try { assessment = await response.json() as Record<string, unknown>; } catch { assessment = null; }
    const accepted = response.ok &&
      assessment?.state === "ASSESSMENT_COMPLETE" &&
      assessment?.integrity === "VERIFIED" &&
      assessment?.factual_verdict === "VERIFIED" &&
      assessment?.release_authorization === "AUTHORIZED" &&
      assessment?.attestation === "ISSUED";
    return { submitted: true, accepted, httpStatus: response.status, assessment };
  } catch { return { submitted: false, accepted: false, reason: "VERIFIER_UNREACHABLE" }; }
}

function redact(value: string): string {
  return value.replace(/\b(api[_-]?key|client[_-]?secret|password|secret|token|authorization)\b\s*[:=]\s*\S+/gi, "$1=[REDACTED]");
}

function asStringList(value: unknown, field: string, maxItems: number): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxItems || value.some((item) => typeof item !== "string" || item.trim().length === 0 || item.length > 300)) {
    throw new UniversalSubmissionError("INVALID_FIELD", `${field} must be an array of 1-${maxItems} non-empty strings up to 300 characters`);
  }
  return value.map((item) => redact(item.trim()));
}

function asEvidence(value: unknown): Array<{ label: string; provenance: string }> {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 20) {
    throw new UniversalSubmissionError("INVALID_FIELD", "evidenceReferences must contain at most 20 items");
  }
  return value.map((item) => {
    if (!item || typeof item !== "object" || typeof (item as { label?: unknown }).label !== "string" || typeof (item as { provenance?: unknown }).provenance !== "string") {
      throw new UniversalSubmissionError("INVALID_FIELD", "evidenceReferences items require label and provenance strings");
    }
    const label = redact((item as { label: string }).label.trim());
    const provenance = redact((item as { provenance: string }).provenance.trim());
    if (!label || !provenance || label.length > 300 || provenance.length > 300) {
      throw new UniversalSubmissionError("INVALID_FIELD", "evidence reference label and provenance must be non-empty and at most 300 characters");
    }
    return { label, provenance };
  });
}

export function coerceUniversalSubmission(input: unknown): UniversalProblemSubmission {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new UniversalSubmissionError("INVALID_SUBMISSION", "submission must be an object");
  }
  const body = input as Record<string, unknown>;
  const title = typeof body.title === "string" ? redact(body.title.trim()) : "";
  const description = typeof body.description === "string" ? redact(body.description.trim()) : "";
  const category = typeof body.category === "string" ? redact(body.category.trim()) : "";
  if (!title || !description) throw new UniversalSubmissionError("INVALID_SUBMISSION", "title and description are required");
  if (title.length > 300 || description.length > 20000) {
    throw new UniversalSubmissionError("INPUT_TOO_LARGE", "problem input exceeds supported length (title 300, description 20,000)");
  }
  const tenantId = body.tenantId === undefined ? "tenant:unspecified" : body.tenantId;
  if (typeof tenantId !== "string" || !/^[A-Za-z0-9:_-]{1,80}$/.test(tenantId)) {
    throw new UniversalSubmissionError("INVALID_FIELD", "tenantId must be 1-80 characters from [A-Za-z0-9:_-]");
  }
  const financialImpact = body.financialImpact === undefined ? undefined : body.financialImpact;
  if (financialImpact !== undefined && (typeof financialImpact !== "string" || financialImpact.length > 500)) {
    throw new UniversalSubmissionError("INVALID_FIELD", "financialImpact must be a string up to 500 characters");
  }
  let hypotheses: ParadoxEaterHypothesis[] | undefined;
  if (body.hypotheses !== undefined) {
    if (!Array.isArray(body.hypotheses)) throw new UniversalSubmissionError("INVALID_FIELD", "hypotheses must be an array");
    hypotheses = body.hypotheses as ParadoxEaterHypothesis[];
  }
  return {
    title,
    description,
    category: category || undefined,
    objectives: asStringList(body.objectives, "objectives", 12),
    constraints: asStringList(body.constraints, "constraints", 16),
    stakeholders: asStringList(body.stakeholders, "stakeholders", 16),
    affectedSystems: asStringList(body.affectedSystems, "affectedSystems", 16),
    knownCauses: asStringList(body.knownCauses, "knownCauses", 12),
    unknowns: asStringList(body.unknowns, "unknowns", 16),
    evidenceReferences: asEvidence(body.evidenceReferences),
    financialImpact: typeof financialImpact === "string" ? redact(financialImpact.trim()) : undefined,
    complianceConstraints: asStringList(body.complianceConstraints, "complianceConstraints", 12),
    tenantId,
    desiredOutcomes: asStringList(body.desiredOutcomes, "desiredOutcomes", 12),
    expected_outcome: body.expected_outcome === undefined || body.expected_outcome === null ? null :
      typeof body.expected_outcome === "string" && body.expected_outcome.trim().length <= 4000
        ? redact(body.expected_outcome.trim())
        : (() => { throw new UniversalSubmissionError("INVALID_FIELD", "expected_outcome must be a string up to 4,000 characters"); })(),
    engineering_spec: coerceEngineeringSpec(body.engineering_spec),
    enterpriseProblemId: typeof body.enterpriseProblemId === "string" ? body.enterpriseProblemId : undefined,
    enterpriseJobId: typeof body.enterpriseJobId === "string" ? body.enterpriseJobId : undefined,
    supportingDocuments: Array.isArray(body.supportingDocuments) ? body.supportingDocuments as UniversalProblemSubmission["supportingDocuments"] : undefined,
    fixtureClass: typeof body.fixtureClass === "string" ? body.fixtureClass : undefined,
    hypotheses,
  };
}

function classify(_text: string): { primary: DomainId; matched: DomainId[]; scores: Record<string, number> } {
  // The universal engine does not hard-code industry/problem taxonomies.
  // Customer-provided category remains input metadata; it never selects a solution path.
  return { primary: "GENERAL_PURPOSE", matched: [], scores: {} };
}

function contradictions(text: string): string[] {
  const sentences = text.split(/(?<=[.!?])\s+/).map((item) => item.trim()).filter(Boolean);
  const hits = sentences.filter((sentence) => /\b(but|however|while|cannot both|versus|trade-?off)\b/i.test(sentence));
  return [...new Set(hits)].slice(0, 8);
}

function canonical(submission: UniversalProblemSubmission): string {
  return JSON.stringify({
    title: submission.title,
    description: submission.description,
    category: submission.category ?? "",
    objectives: submission.objectives ?? [],
    constraints: submission.constraints ?? [],
    stakeholders: submission.stakeholders ?? [],
    affectedSystems: submission.affectedSystems ?? [],
    knownCauses: submission.knownCauses ?? [],
    unknowns: submission.unknowns ?? [],
    evidenceReferences: submission.evidenceReferences ?? [],
    financialImpact: submission.financialImpact ?? "",
    complianceConstraints: submission.complianceConstraints ?? [],
    tenantId: submission.tenantId ?? "tenant:unspecified",
    enterpriseProblemId: submission.enterpriseProblemId ?? null,
    enterpriseJobId: submission.enterpriseJobId ?? null,
    desiredOutcomes: submission.desiredOutcomes ?? [],
    expected_outcome: submission.expected_outcome ?? null,
    engineering_spec: submission.engineering_spec ?? null,
    supportingDocuments: (submission.supportingDocuments ?? []).map(({id,problemId,filename,mimeType,sizeBytes,sha256,extractionStatus,extractedSha256})=>({id,problemId,filename,mimeType,sizeBytes,sha256,extractionStatus,extractedSha256})),
  });
}

export interface UniversalSolutionReceipt {
  contract: typeof UNIVERSAL_ENGINE_CONTRACT;
  problemId: string;
  jobId: string;
  tenantId: string;
  enterpriseAssociation: { problemId: string | null; jobId: string | null };
  supportingDocumentReceipt: Array<{ id: string; problemId: string; filename: string; mimeType: string; sizeBytes: number; sha256: string; extractedSha256: string; extractionStatus: "EXTRACTED"; includedInSolutionJob: true; independentlyVerified: false; signals: string[] }>;
  fixtureClass: "SYNTHETIC" | "CLIENT_ASSERTED_NOT_VERIFIED" | "UNSPECIFIED";
  classification: {
    primaryDomain: DomainId;
    matchedDomains: DomainId[];
    domainScores: Record<string, number>;
    limit: "CLASSIFICATION_DOES_NOT_RESTRICT_SOLUTION_PATH";
  };
  decomposition: {
    symptoms: string[];
    rootCauseHypotheses: Array<{ cause: string; status: "HYPOTHESIS_NOT_FACT" }>;
    contradictions: string[];
    unknowns: string[];
    capabilitiesRequired: string[];
  };
  paradoxEater: {
    status: string;
    inputSha256: string;
    considered: number;
    composition: { dfrl: number; dh: number };
    activatedParadoxIds: string[];
    activatedCount: number;
    canonicalNodes: number;
    activatedNodes: number;
    semantics: string;
  };
  novelContradictionDisposition: {
    count: number;
    status: "CANDIDATE_NOT_ADMITTED" | "NO_NOVEL_CONTRADICTION_FORMALIZED";
    registryAdmission: "REFUSED" | "NOT_ATTEMPTED";
    registryMutation: false;
    trustedRegistrySize: 120;
  };
  domainAdapter: {
    invoked: boolean;
    id: string | null;
    solutionKind: string | null;
    reason: string;
  };
  solution: {
    solutionId: string;
    kind: "UNIVERSAL_CANDIDATE";
    problemRestatement: { title: string; description: string };
    rootCauseAnalysis: string;
    architecture: string[];
    resources: string[];
    implementationSequence: string[];
    expectedOutcomes: Array<{ statement: string; status: "PROPOSED_NOT_REALIZED" }>;
    supportingDocumentContext: { status: "UNTRUSTED_CUSTOMER_INFORMATION_NOT_EVIDENCE_OR_PROOF"; documents: Array<{ id: string; problemId: string; filename: string; mimeType: string; sizeBytes: number; originalSha256: string; extractedSha256: string; signals: string[] }> };
    risks: string[];
    verificationCriteria: string[];
    evidenceReferences: Array<{ label: string; provenance: string; status: "UNVERIFIED_REFERENCE" }>;
    unknowns: string[];
    financialImpact: { stated: string | null; status: "UNVERIFIED_CUSTOMER_STATEMENT" | "NOT_PROVIDED" };
    domainSpecificDesign: Record<string, unknown> | null;
  };
  jitArtifact: {
    artifactId: string;
    version: "1.0.0";
    language: "javascript";
    source: string;
    sha256: string;
    tenantId: string;
    deployed: false;
    productionAuthorized: false;
  };
  jitArtifactSmokeTest: ReturnType<typeof smokeTestGeneratedJitArtifact>;
  verification: {
    status: "NOT_VERIFIED";
    independentVerifier: "LOCAL_STRUCTURAL_ASSESSMENT_ONLY";
    factualVerification: "UNVERIFIED";
    structuralState: "ASSESSMENT_BLOCKED" | "ASSESSMENT_COMPLETE";
    structuralIntegrity: "FAILED" | "VERIFIED";
    attestation: "NOT_ISSUED";
    releaseAuthorization: "BLOCKED";
    blockers: string[];
    remoteSubmission: "NOT_CONFIGURED";
    reason: string;
  };
  authorization: {
    distribution: "BLOCKED";
    humanAuthorization: "NOT_RECORDED";
    productionExecution: "NOT_AUTHORIZED";
    releaseStatus: "SOLUTION_GENERATED_DISTRIBUTION_BLOCKED";
  };
  integrity: {
    problemSha256: string;
    solutionSha256: string;
    manifestSha256: string;
    signatureStatus: "HASHED_NOT_SIGNED";
    immutability: "NOT_ESTABLISHED";
  };
  persistence: {
    backend: "PROCESS_MEMORY_NOT_NEON";
    neon: "NOT_CONFIGURED" | "CONFIGURED_NOT_WRITTEN_BY_GENERATION";
    readBack: "SAME_PROCESS_ONLY";
    durableRecordId: null;
    durableWritePlan: DurableWritePlan;
  };
}

function activatedIds(tetherNetwork: { paradox_activations?: Array<{ id: string; status: string }> }): string[] {
  const ids = (tetherNetwork.paradox_activations ?? [])
    .filter((item) => item.status === "ACTIVATED")
    .map((item) => item.id);
  return [...new Set(ids)].sort();
}

function buildJit(input: { artifactId: string; problemId: string; tenantId: string; entities: string[] }): UniversalSolutionReceipt["jitArtifact"] {
  const source = [
    JIT_HEADER.trimEnd(),
    `export const artifactId = ${JSON.stringify(input.artifactId)};`,
    `export const problemId = ${JSON.stringify(input.problemId)};`,
    `export const tenantId = ${JSON.stringify(input.tenantId)};`,
    `export const version = "1.0.0";`,
    `export const entities = ${JSON.stringify(input.entities)};`,
    "export function validateRecord(record) {",
    "  const missing = entities.filter((key) => record[key] === undefined || record[key] === null || record[key] === \"\");",
    "  return { ok: missing.length === 0, missing: missing.slice() };",
    "}",
    "export const deployment = { deployed: false, productionAuthorized: false };",
    "",
  ].join("\n");
  return {
    artifactId: input.artifactId,
    version: "1.0.0",
    language: "javascript",
    source,
    sha256: sha256(source),
    tenantId: input.tenantId,
    deployed: false,
    productionAuthorized: false,
  };
}

export function solveUniversally(
  submission: UniversalProblemSubmission,
  precomputed?: ReturnType<typeof ingestWithParadoxEater> | ReturnType<typeof ingestUniversalTriggers>,
): UniversalSolutionReceipt {
  const problemDigest = sha256(canonical(submission));
  const problemId = `PRB-${problemDigest.slice(0, 24)}`;
  const jobId = `JOB-${sha256(`job:${problemDigest}`).slice(0, 24)}`;
  const engineeringContext = submission.engineering_spec
    ? ENGINEERING_SPEC_FIELDS.map(field => `${field}: ${submission.engineering_spec?.[field] ?? ""}`).join("\n\n")
    : "";
  const text = [submission.title, submission.description, engineeringContext, submission.category ?? "", ...(submission.affectedSystems ?? []), ...(submission.constraints ?? [])].join(" ");
  const classification = classify(text);
  const extracted = contradictions([`${submission.title}. ${submission.description}. ${engineeringContext}`, ...(submission.constraints ?? [])].join(". "));
  const bundle = precomputed ?? ingestWithParadoxEater(
    { title: submission.title, description: engineeringContext || submission.description, category: submission.category ?? "unspecified", constraints: submission.constraints ?? [] },
    submission.hypotheses ?? [],
  );
  const tether = bundle.tetherNetwork as {
    paradox_activations?: Array<{ id: string; status: string }>;
    corpus: { considered: number; composition: { dfrl: number; dh: number }; activated: number };
    brain: { canonical_nodes: number; activated_nodes: number };
  };
  const nodeFreeMode = bundle.receipt.semantics === "UNIVERSAL_TRIGGER_EVALUATION_ONLY_NO_NODE_EXECUTION; NOT FACTUAL_EVIDENCE_OR_PROOF";
  const topologyValid = nodeFreeMode
    ? tether.brain.canonical_nodes === 0 && tether.brain.activated_nodes === 0
    : tether.brain.canonical_nodes === 54;
  if (tether.corpus.considered !== 120 || tether.corpus.composition.dfrl !== 88 || tether.corpus.composition.dh !== 32 || !topologyValid) {
    throw new Error("UNIVERSAL_ENGINE_BLOCKED: trigger corpus incomplete or requested execution topology invalid");
  }
  const ids = activatedIds(tether);
  const supportingDocumentReceipt = (submission.supportingDocuments ?? []).map(document => {
    const content = document.text.toLowerCase();
    const signals = [
      /\b\d+(?:\.\d+)?\s?(?:%|kg|g|lb|lbs|ton|tons|units?|hours?|days?|weeks?|months?)\b/.test(content) ? "MEASUREMENTS_OR_QUANTITIES_PRESENT" : "",
      /\b(?:deadline|due date|timeline|\d{4}-\d{2}-\d{2})\b/.test(content) ? "TIME_REFERENCE_PRESENT" : "",
      /(?:\$|€|£)\s?\d|\b(?:cost|price|budget|invoice|payment)\b/.test(content) ? "FINANCIAL_REFERENCE_PRESENT" : "",
      /\b(?:error|defect|incident|failure|mismatch|discrepancy|outage)\b/.test(content) ? "OPERATIONAL_ISSUE_REFERENCE_PRESENT" : "",
      /\b(?:supplier|vendor|customer|partner|warehouse|system|integration)\b/.test(content) ? "ENTITY_OR_SYSTEM_REFERENCE_PRESENT" : "",
    ].filter(Boolean);
    return { id: document.id, problemId: document.problemId, filename: document.filename, mimeType: document.mimeType,
      sizeBytes: document.sizeBytes, sha256: document.sha256, extractedSha256: document.extractedSha256,
      extractionStatus: "EXTRACTED" as const, includedInSolutionJob: true as const, independentlyVerified: false as const, signals };
  });
  const noiseSolution = buildEnvironmentalNoiseSolution({ title: submission.title, description: submission.description, category: submission.category ?? "" });
  const entities = noiseSolution
    ? ["receptorId", "metric", "observedValue", "unit", "equipmentState", "evidenceClass", "limitStatus"]
    : ["observation", "constraint", "decision", "evidenceReference", "outcomeMeasure"];
  const sequence = [
    "Restate the submitted problem, constraints, and desired outcomes without treating them as verified facts.",
    "Decompose the problem into observations, constraints, decisions, and missing evidence.",
    "Define the smallest reversible test that could falsify the candidate.",
    "Preserve a rollback to the prior operating state before any authorized change.",
  ];
  const solutionBody = {
    solutionId: `SOL-${sha256(`sol:${problemDigest}`).slice(0, 24)}`,
    kind: "UNIVERSAL_CANDIDATE" as const,
    // Preserve the exact customer submission so the independent verifier can
    // establish traceability without inferring facts or changing problem scope.
    problemRestatement: { title: submission.title, description: submission.description },
    engineeringSpecification: submission.engineering_spec ?? null,
    rootCauseAnalysis: submission.knownCauses?.length
      ? "Submitted causes are recorded as hypotheses. They are not established root causes."
      : "No cause was established. Symptom observations remain separate from root-cause hypotheses.",
    architecture: [
      "Tenant-scoped problem record and evidence references.",
      ...(submission.engineering_spec ? ["Structured 17-section engineering specification preserved and supplied to solution reasoning."] : []),
      "Measurement ledger for the verification criteria below.",
      "Change proposal with an explicit rollback.",
      noiseSolution ? "Environmental noise and vibration evidence-ledger design; no site measurements or compliance results are asserted." : "No problem-specific adapter is part of this candidate.",
    ],
    resources: ["Accountable owner", "Source evidence the customer can actually produce", "A reversible pilot environment"],
    implementationSequence: sequence,
    expectedOutcomes: (submission.desiredOutcomes?.length ? submission.desiredOutcomes :
      submission.expected_outcome ? [submission.expected_outcome] : ["A testable change with recorded before and after observations"]).map((statement) => ({
      statement,
      status: "PROPOSED_NOT_REALIZED" as const,
    })),
    supportingDocumentContext: {
      status: "UNTRUSTED_CUSTOMER_INFORMATION_NOT_EVIDENCE_OR_PROOF" as const,
      documents: supportingDocumentReceipt.map(({ id, problemId: documentProblemId, filename, mimeType, sizeBytes, sha256: originalSha256, extractedSha256, signals }) => ({
        id, problemId: documentProblemId, filename, mimeType, sizeBytes, originalSha256, extractedSha256, signals,
      })),
    },
    risks: [
      "A generated candidate can be wrong when evidence is missing.",
      "Acting on this receipt outside an authorized change window is not permitted.",
      "Financial or operational figures supplied with the problem are not realized results.",
    ],
    verificationCriteria: [
      ...(submission.engineering_spec ? ["All 17 engineering specification sections are preserved and bound to the generated solution source."] : []),
      "The original problem statement is unchanged and traceable to this problem identifier.",
      "Every accepted record satisfies the generated validator or is quarantined.",
      "Rollback restores the prior state in the pilot environment.",
      "An independent verifier attests the evidence before any release claim.",
    ],
    evidenceReferences: (submission.evidenceReferences ?? []).map((item) => ({ ...item, status: "UNVERIFIED_REFERENCE" as const })),
    unknowns: submission.unknowns?.length ? submission.unknowns : ["Evidence required to distinguish symptoms from causes was not supplied."],
    financialImpact: {
      stated: submission.financialImpact ?? null,
      status: submission.financialImpact ? "UNVERIFIED_CUSTOMER_STATEMENT" as const : "NOT_PROVIDED" as const,
    },
    domainSpecificDesign: noiseSolution as unknown as Record<string, unknown> | null,
  };
  const jitArtifact = buildJit({
    artifactId: `JIT-${sha256(`jit:${problemDigest}`).slice(0, 24)}`,
    problemId,
    tenantId: submission.tenantId ?? "tenant:unspecified",
    entities,
  });
  const jitArtifactSmokeTest = smokeTestGeneratedJitArtifact(jitArtifact, entities);
  const assessment = assessUniversalCandidate({
    tenantId: submission.tenantId ?? "tenant:unspecified",
    jobId,
    artifactSource: jitArtifact.source,
    artifactSha256: jitArtifact.sha256,
  });
  const solutionSha = sha256(JSON.stringify(solutionBody));
  const integrity = {
    problemSha256: problemDigest,
    solutionSha256: solutionSha,
    manifestSha256: sha256(JSON.stringify({ problemDigest, solutionSha, artifactSha256: jitArtifact.sha256 })),
    signatureStatus: "HASHED_NOT_SIGNED" as const,
    immutability: "NOT_ESTABLISHED" as const,
  };
  const fixtureClass = submission.fixtureClass === "SYNTHETIC"
    ? "SYNTHETIC"
    : submission.fixtureClass ? "CLIENT_ASSERTED_NOT_VERIFIED" : "UNSPECIFIED";
  const receipt: UniversalSolutionReceipt = {
    contract: UNIVERSAL_ENGINE_CONTRACT,
    problemId,
    jobId,
    tenantId: submission.tenantId ?? "tenant:unspecified",
    enterpriseAssociation: { problemId: submission.enterpriseProblemId ?? null, jobId: submission.enterpriseJobId ?? null },
    supportingDocumentReceipt,
    fixtureClass,
    classification: {
      primaryDomain: classification.primary,
      matchedDomains: classification.matched,
      domainScores: classification.scores,
      limit: "CLASSIFICATION_DOES_NOT_RESTRICT_SOLUTION_PATH",
    },
    decomposition: {
      symptoms: [submission.title],
      rootCauseHypotheses: (submission.knownCauses?.length ? submission.knownCauses : ["Cause not identified from the submission"]).map((cause) => ({
        cause,
        status: "HYPOTHESIS_NOT_FACT" as const,
      })),
      contradictions: extracted,
      unknowns: solutionBody.unknowns,
      capabilitiesRequired: entities,
    },
    paradoxEater: {
      status: bundle.receipt.status,
      inputSha256: bundle.receipt.inputSha256,
      considered: tether.corpus.considered,
      composition: tether.corpus.composition,
      activatedParadoxIds: ids,
      activatedCount: ids.length,
      canonicalNodes: tether.brain.canonical_nodes,
      activatedNodes: tether.brain.activated_nodes,
      semantics: bundle.receipt.semantics,
    },
    novelContradictionDisposition: extracted.length
      ? { count: extracted.length, status: "CANDIDATE_NOT_ADMITTED", registryAdmission: "REFUSED", registryMutation: false, trustedRegistrySize: 120 }
      : { count: 0, status: "NO_NOVEL_CONTRADICTION_FORMALIZED", registryAdmission: "NOT_ATTEMPTED", registryMutation: false, trustedRegistrySize: 120 },
    domainAdapter: noiseSolution
      ? { invoked: true, id: "ENVIRONMENTAL_NOISE_VIBRATION_V1", solutionKind: String(noiseSolution.solutionKind), reason: "Submission matched the noise and vibration operating-design signature. Site telemetry was not supplied." }
      : { invoked: false, id: null, solutionKind: null, reason: "UNIVERSAL_PATH_HAS_NO_PROBLEM_SPECIFIC_ADAPTER" },
    solution: solutionBody,
    jitArtifact,
    jitArtifactSmokeTest,
    verification: {
      status: "NOT_VERIFIED",
      independentVerifier: "LOCAL_STRUCTURAL_ASSESSMENT_ONLY",
      factualVerification: "UNVERIFIED",
      structuralState: assessment.state,
      structuralIntegrity: assessment.integrity,
      attestation: "NOT_ISSUED",
      releaseAuthorization: "BLOCKED",
      blockers: assessment.blockers,
      remoteSubmission: "NOT_CONFIGURED",
      reason: "Local intake assessment verifies only the candidate artifact digest and non-empty tenant/job binding. The separate enterprise worker pipeline must produce 21 ordered source-bound passed-stage receipts before release verification; factual verification and human authorization remain blocked. Remote problem-solution assessment requires SOLVEX_VERIFIER_BASE_URL and SOLVEX_VERIFIER_REQUEST_TOKEN.",
    },
    authorization: {
      distribution: "BLOCKED",
      humanAuthorization: "NOT_RECORDED",
      productionExecution: "NOT_AUTHORIZED",
      releaseStatus: "SOLUTION_GENERATED_DISTRIBUTION_BLOCKED",
    },
    integrity,
    persistence: {
      backend: "PROCESS_MEMORY_NOT_NEON",
      neon: process.env.SOLVEX_ENTERPRISE_DATABASE_URL ? "CONFIGURED_NOT_WRITTEN_BY_GENERATION" : "NOT_CONFIGURED",
      readBack: "SAME_PROCESS_ONLY",
      durableRecordId: null,
      durableWritePlan: durableWritePlan({
        title: submission.title,
        description: submission.description,
        industry: classification.primary,
      }),
    },
  };
  memoryReceipts.set(problemId, receipt);
  return receipt;
}

export function readBackUniversalReceipt(problemId: string): UniversalSolutionReceipt | null {
  return memoryReceipts.get(problemId) ?? null;
}
