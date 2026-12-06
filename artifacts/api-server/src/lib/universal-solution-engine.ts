import { createHash, randomUUID } from "node:crypto";
import vm from "node:vm";
import { assessEnterpriseVerificationInput, canonicalEnterpriseVerifierJson } from "../../../../src/enterprise/independent-verifier.js";
import { ingestWithParadoxEater, type ParadoxEaterHypothesis } from "./paradox-eater";

/**
 * Domain-neutral intake and synthesis for the Infinite Space Solution Engine.
 *
 * SAP and other playbooks are optional adapters. An unrecognized problem still
 * receives a general-purpose decomposition, a candidate solution, and a JIT
 * artifact. Nothing here admits a paradox into the trusted 120-contract
 * registry, signs a manifest, or authorizes production execution.
 */

export const UNIVERSAL_ENGINE_CONTRACT = "SOLVEX_UNIVERSAL_PROBLEM_V1";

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
  fixtureClass?: string;
  hypotheses?: ParadoxEaterHypothesis[];
}

type DomainId =
  | "ENTERPRISE_SOFTWARE_INTEGRATION"
  | "MANUFACTURING_BOTTLENECK"
  | "HEALTHCARE_SCHEDULING"
  | "FINANCIAL_RECONCILIATION"
  | "CYBERSECURITY_REMEDIATION"
  | "SUPPLY_CHAIN_DISRUPTION"
  | "REGULATORY_COMPLIANCE"
  | "CUSTOMER_SERVICE_OPERATIONS"
  | "DATA_QUALITY_INTEROPERABILITY"
  | "GENERAL_PURPOSE";

const DOMAINS: Array<{ id: Exclude<DomainId, "GENERAL_PURPOSE">; patterns: RegExp[]; entities: string[]; steps: string[] }> = [
  {
    id: "ENTERPRISE_SOFTWARE_INTEGRATION",
    patterns: [/\berp\b/i, /\bsaas\b/i, /\bconnector\b/i, /\bodata\b/i, /\bintegration\b/i, /\bmapping\b/i],
    entities: ["sourceSystem", "targetSystem", "businessKey", "mappingVersion", "idempotencyKey"],
    steps: [
      "Collect both interface contracts and redacted representative payloads.",
      "Define a versioned canonical model and system-of-record ownership per field.",
      "Implement tenant-scoped adapters, idempotent delivery, retry bounds, and quarantine.",
      "Reconcile business keys before any production cutover.",
    ],
  },
  {
    id: "MANUFACTURING_BOTTLENECK",
    patterns: [/\bbottleneck\b/i, /\bthroughput\b/i, /\bwork\s*center\b/i, /\bcycle time\b/i, /\boee\b/i, /\bproduction line\b/i],
    entities: ["workCenter", "constraintResource", "cycleTime", "queueTime", "goodOutput"],
    steps: [
      "Measure cycle time, queue time, and good output at each work center.",
      "Identify the constraint with the measured throughput limit, not the loudest symptom.",
      "Pilot one reversible change at the constraint and hold other changes constant.",
      "Compare matched periods before claiming a throughput change.",
    ],
  },
  {
    id: "HEALTHCARE_SCHEDULING",
    patterns: [/\bclinic\b/i, /\bpatient\b/i, /\bappointment\b/i, /\bstaffing\b/i, /\bschedul/i, /\bhospital\b/i],
    entities: ["resource", "appointmentSlot", "demand", "constraint", "noShowFlag"],
    steps: [
      "Separate demand, capacity, and no-show observations by resource and time window.",
      "Do not move patient care on a generated schedule without clinical and operational authorization.",
      "Pilot slot rules on a limited service line with a rollback to the prior template.",
    ],
  },
  {
    id: "FINANCIAL_RECONCILIATION",
    patterns: [/\breconcil/i, /\bledger\b/i, /\bjournal\b/i, /\bsubledger\b/i, /\bbreak\b/i, /\baccounts?\b/i],
    entities: ["sourceLedger", "targetLedger", "businessKey", "amount", "breakReason"],
    steps: [
      "Tie source and target balances to an agreed cutoff and business key.",
      "Classify breaks as timing, mapping, missing source, or unknown.",
      "Do not post adjusting entries from this candidate without finance authorization.",
    ],
  },
  {
    id: "CYBERSECURITY_REMEDIATION",
    patterns: [/\bcve\b/i, /\bvulnerabilit/i, /\bpatch\b/i, /\bexploit\b/i, /\bremediat/i],
    entities: ["assetId", "findingId", "severity", "exposure", "remediationState"],
    steps: [
      "Bind each finding to an owned asset, exposure path, and evidence source.",
      "Sequence containment, patch or compensating control, and verification.",
      "Do not claim the finding is closed without an independent retest.",
    ],
  },
  {
    id: "SUPPLY_CHAIN_DISRUPTION",
    patterns: [/\bsupplier\b/i, /\bdisruption\b/i, /\blead time\b/i, /\bshipment\b/i, /\bshortage\b/i],
    entities: ["supplierId", "itemId", "leadTimeDays", "alternateSource", "shortageQuantity"],
    steps: [
      "Map the disrupted item to demand, on-hand quantity, and confirmed lead time.",
      "Evaluate alternate sources as hypotheses until quality and capacity evidence exists.",
      "Do not promise recovered revenue or on-time delivery from this candidate.",
    ],
  },
  {
    id: "REGULATORY_COMPLIANCE",
    patterns: [/\bcompliance\b/i, /\bregulat/i, /\baudit finding\b/i, /\bcontrol gap\b/i, /\bpolicy\b/i],
    entities: ["obligation", "controlId", "evidenceRecord", "gapStatus", "owner"],
    steps: [
      "Cite the specific obligation and the control that is claimed to meet it.",
      "Separate a missing control from missing evidence of a control that exists.",
      "Require the compliance owner to accept or reject the gap classification.",
    ],
  },
  {
    id: "CUSTOMER_SERVICE_OPERATIONS",
    patterns: [/\bticket\b/i, /\bcontact center\b/i, /\bsla\b/i, /\bcustomer service\b/i, /\bbacklog\b/i],
    entities: ["caseId", "queue", "arrivalTime", "resolutionTime", "causeCode"],
    steps: [
      "Measure arrival, handle time, and reopen rate before changing staffing or scripts.",
      "Assign a cause code or UNKNOWN to aged cases.",
      "Pilot one queue change and keep a rollback to the prior routing rules.",
    ],
  },
  {
    id: "DATA_QUALITY_INTEROPERABILITY",
    patterns: [/\bdata quality\b/i, /\bduplicate\b/i, /\binteroperab/i, /\bschema\b/i, /\bmaster data\b/i],
    entities: ["recordId", "sourceSystem", "fieldName", "qualityRule", "disposition"],
    steps: [
      "Define the business key and the quality rule that failed.",
      "Quarantine records that fail the rule instead of silently dropping them.",
      "Reconcile accepted records to the source count before downstream use.",
    ],
  },
];

const memoryReceipts = new Map<string, UniversalSolutionReceipt>();

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

const JIT_HEADER = "// SOLVEX just-in-time artifact. Generated for this problem only.\n// Deployment and production execution are not authorized.\n";

export function executeGeneratedValidator(source: string, record: Record<string, unknown>): { ok: boolean; missing: string[] } {
  if (!source.startsWith(JIT_HEADER) || !source.includes("productionAuthorized: false")) {
    throw new Error("JIT_EXECUTION_REFUSED");
  }
  if (/\beval\s*\(|\bFunction\s*\(|\brequire\s*\(|\bimport\s+|process\.|child_process|\bfs\b|globalThis|\bwhile\s*\(|\bfor\s*\(/.test(source)) {
    throw new Error("JIT_EXECUTION_REFUSED");
  }
  const transformed = source.replace(/^export const /gm, "const ").replace(/^export function /gm, "function ");
  const sandbox: { record: Record<string, unknown>; result?: { ok: boolean; missing: string[] } } = { record };
  vm.runInNewContext(`${transformed}\nresult = validateRecord(record);`, sandbox, { timeout: 50 });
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

export function assessUniversalCandidate(input: {
  tenantId: string;
  jobId: string;
  artifactSource: string;
  artifactSha256: string;
}): StructuralAssessment {
  const bytes = Buffer.from(input.artifactSource);
  const bundle = {
    tenant_id: input.tenantId,
    job_id: input.jobId,
    worker_id: "solvex-universal-engine",
    source_sha256: input.artifactSha256,
    artifact: { artifact_sha256: input.artifactSha256, size_bytes: bytes.length },
    stages: [] as unknown[],
  };
  const evidence_bundle_sha256 = sha256(canonicalEnterpriseVerifierJson(bundle));
  const assessment = assessEnterpriseVerificationInput({
    bundle,
    source_artifact_base64: bytes.toString("base64"),
    evidence_bundle_sha256,
  }, "solvex-kinetic-local-structural");
  return {
    state: assessment.state,
    integrity: assessment.integrity,
    factual_verdict: "UNVERIFIED",
    release_authorization: "BLOCKED",
    attestation: "NOT_ISSUED",
    blockers: assessment.blockers,
    verifier_id: assessment.verifier_id,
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
    return { submitted: true, accepted: response.ok, httpStatus: response.status, assessment };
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
  if (title.length > 300 || description.length > 12000 || category.length > 80) {
    throw new UniversalSubmissionError("INPUT_TOO_LARGE", "problem input exceeds supported length");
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
    fixtureClass: typeof body.fixtureClass === "string" ? body.fixtureClass : undefined,
    hypotheses,
  };
}

function classify(text: string): { primary: DomainId; matched: DomainId[]; scores: Record<string, number> } {
  const scores: Record<string, number> = {};
  const matched: DomainId[] = [];
  for (const domain of DOMAINS) {
    const score = domain.patterns.filter((pattern) => pattern.test(text)).length;
    scores[domain.id] = score;
    if (score > 0) matched.push(domain.id);
  }
  matched.sort((a, b) => (scores[b] - scores[a]) || a.localeCompare(b));
  return { primary: matched[0] ?? "GENERAL_PURPOSE", matched, scores };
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
    desiredOutcomes: submission.desiredOutcomes ?? [],
  });
}

export interface UniversalSolutionReceipt {
  contract: typeof UNIVERSAL_ENGINE_CONTRACT;
  problemId: string;
  jobId: string;
  tenantId: string;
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
    rootCauseAnalysis: string;
    architecture: string[];
    resources: string[];
    implementationSequence: string[];
    expectedOutcomes: Array<{ statement: string; status: "PROPOSED_NOT_REALIZED" }>;
    risks: string[];
    verificationCriteria: string[];
    evidenceReferences: Array<{ label: string; provenance: string; status: "UNVERIFIED_REFERENCE" }>;
    unknowns: string[];
    financialImpact: { stated: string | null; status: "UNVERIFIED_CUSTOMER_STATEMENT" | "NOT_PROVIDED" };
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
  precomputed?: ReturnType<typeof ingestWithParadoxEater>,
): UniversalSolutionReceipt {
  const problemDigest = sha256(canonical(submission));
  const problemId = `PRB-${problemDigest.slice(0, 24)}`;
  const jobId = `JOB-${sha256(`job:${problemDigest}`).slice(0, 24)}`;
  const text = [submission.title, submission.description, submission.category ?? "", ...(submission.affectedSystems ?? [])].join(" ");
  const classification = classify(text);
  const domain = DOMAINS.find((item) => item.id === classification.primary);
  const extracted = contradictions(`${submission.title}. ${submission.description}`);
  const bundle = precomputed ?? ingestWithParadoxEater(
    { title: submission.title, description: submission.description, category: submission.category ?? "unspecified" },
    submission.hypotheses ?? [],
  );
  const tether = bundle.tetherNetwork as {
    paradox_activations?: Array<{ id: string; status: string }>;
    corpus: { considered: number; composition: { dfrl: number; dh: number }; activated: number };
    brain: { canonical_nodes: number; activated_nodes: number };
  };
  if (tether.corpus.considered !== 120 || tether.corpus.composition.dfrl !== 88 || tether.corpus.composition.dh !== 32 || tether.brain.canonical_nodes !== 54) {
    throw new Error("UNIVERSAL_ENGINE_BLOCKED: canonical 120-contract / 54-node topology is incomplete");
  }
  const ids = activatedIds(tether);
  const entities = domain?.entities ?? ["observation", "constraint", "decision", "evidenceReference", "outcomeMeasure"];
  const sequence = [
    "Restate the submitted problem, constraints, and desired outcomes without treating them as verified facts.",
    ...(domain?.steps ?? [
      "Decompose the problem into observations, constraints, decisions, and missing evidence.",
      "Use the general-purpose pathway because no domain adapter matched.",
      "Define the smallest reversible test that could falsify the candidate.",
    ]),
    ids.length
      ? `Use activated routing pathways ${ids.join(", ")} as constraints to inspect, not as proof.`
      : "No corpus pathway activated. Do not invent a paradox match; continue on the general-purpose pathway.",
    "Preserve a rollback to the prior operating state before any authorized change.",
  ];
  const solutionBody = {
    solutionId: `SOL-${sha256(`sol:${problemDigest}`).slice(0, 24)}`,
    kind: "UNIVERSAL_CANDIDATE" as const,
    rootCauseAnalysis: submission.knownCauses?.length
      ? "Submitted causes are recorded as hypotheses. They are not established root causes."
      : "No cause was established. Symptom observations remain separate from root-cause hypotheses.",
    architecture: [
      "Tenant-scoped problem record and evidence references.",
      "Measurement ledger for the verification criteria below.",
      "Change proposal with an explicit rollback.",
      "Universal connector configuration is separate from problem synthesis; no vendor-specific connector is required here.",
    ],
    resources: ["Accountable owner", "Source evidence the customer can actually produce", "A reversible pilot environment"],
    implementationSequence: sequence,
    expectedOutcomes: (submission.desiredOutcomes?.length ? submission.desiredOutcomes : ["A testable change with recorded before and after observations"]).map((statement) => ({
      statement,
      status: "PROPOSED_NOT_REALIZED" as const,
    })),
    risks: [
      "A generated candidate can be wrong when evidence is missing.",
      "Acting on this receipt outside an authorized change window is not permitted.",
      "Financial or operational figures supplied with the problem are not realized results.",
    ],
    verificationCriteria: [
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
  };
  const jitArtifact = buildJit({
    artifactId: `JIT-${sha256(`jit:${problemDigest}`).slice(0, 24)}`,
    problemId,
    tenantId: submission.tenantId ?? "tenant:unspecified",
    entities,
  });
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
    domainAdapter: { invoked: false, id: null, solutionKind: null, reason: "NO_VENDOR_SPECIFIC_ADAPTER_REQUIRED_FOR_UNIVERSAL_SYNTHESIS" },
    solution: solutionBody,
    jitArtifact,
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
      reason: "Local structural assessment does not establish facts. No 21 passed stage receipts were fabricated. Remote verifier submission requires SOLVEX_VERIFIER_BASE_URL and SOLVEX_VERIFIER_REQUEST_TOKEN.",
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

export const UNIVERSAL_ACCEPTANCE_FIXTURES: Array<{ id: string; expectedDomain: DomainId; submission: UniversalProblemSubmission }> = [
  {
    id: "enterprise-software-integration",
    expectedDomain: "ENTERPRISE_SOFTWARE_INTEGRATION",
    submission: {
      title: "Customer order platform to vendor fulfillment integration",
      description: "Bidirectional integration must map order records from a customer-managed source system to a vendor-managed fulfillment API. Field ownership and schemas are unresolved; financial impact is unknown.",
      category: "integration",
      tenantId: "tenant:synthetic-1",
      fixtureClass: "SYNTHETIC",
      affectedSystems: ["Customer order platform", "Vendor fulfillment API"],
      unknowns: ["Private connectivity approval", "Actual schemas", "Field ownership"],
    },
  },
  {
    id: "manufacturing-bottleneck",
    expectedDomain: "MANUFACTURING_BOTTLENECK",
    submission: {
      title: "Pack line throughput bottleneck",
      description: "The packaging work center limits good output. Cycle time is suspected but not measured. Do not claim recovered production.",
      tenantId: "tenant:synthetic-2",
      fixtureClass: "SYNTHETIC",
      desiredOutcomes: ["Measured constraint and one reversible pilot"],
    },
  },
  {
    id: "healthcare-scheduling",
    expectedDomain: "HEALTHCARE_SCHEDULING",
    expectSapAdapter: false,
    submission: {
      title: "Clinic appointment scheduling overrun",
      description: "Patient appointment slots overrun staffing capacity at the afternoon clinic. No-show rate is unknown.",
      tenantId: "tenant:synthetic-3",
      fixtureClass: "SYNTHETIC",
    },
  },
  {
    id: "financial-reconciliation",
    expectedDomain: "FINANCIAL_RECONCILIATION",
    expectSapAdapter: false,
    submission: {
      title: "Subledger reconciliation breaks",
      description: "The cash subledger does not tie to the general ledger at cutoff. Break reasons are unclassified.",
      tenantId: "tenant:synthetic-4",
      fixtureClass: "SYNTHETIC",
    },
  },
  {
    id: "cybersecurity-remediation",
    expectedDomain: "CYBERSECURITY_REMEDIATION",
    expectSapAdapter: false,
    submission: {
      title: "CVE remediation backlog",
      description: "A vulnerability scan reports unpatched assets. Exploitability and asset ownership are not confirmed.",
      tenantId: "tenant:synthetic-5",
      fixtureClass: "SYNTHETIC",
    },
  },
  {
    id: "supply-chain-disruption",
    expectedDomain: "SUPPLY_CHAIN_DISRUPTION",
    expectSapAdapter: false,
    submission: {
      title: "Supplier shipment disruption",
      description: "A single supplier missed a shipment and lead time increased. Alternate capacity is unknown.",
      tenantId: "tenant:synthetic-6",
      fixtureClass: "SYNTHETIC",
    },
  },
  {
    id: "regulatory-compliance",
    expectedDomain: "REGULATORY_COMPLIANCE",
    expectSapAdapter: false,
    submission: {
      title: "Control gap against a stated policy",
      description: "An internal audit finding says a required compliance control has no retained evidence. The obligation text was not attached.",
      tenantId: "tenant:synthetic-7",
      fixtureClass: "SYNTHETIC",
    },
  },
  {
    id: "customer-service-operations",
    expectedDomain: "CUSTOMER_SERVICE_OPERATIONS",
    expectSapAdapter: false,
    submission: {
      title: "Customer service ticket backlog",
      description: "The contact center SLA is missed. Ticket arrival and reopen causes are not classified.",
      tenantId: "tenant:synthetic-8",
      fixtureClass: "SYNTHETIC",
    },
  },
  {
    id: "data-quality-interoperability",
    expectedDomain: "DATA_QUALITY_INTEROPERABILITY",
    expectSapAdapter: false,
    submission: {
      title: "Master data interoperability failures",
      description: "Duplicate customer master records fail schema checks between two systems. Survivorship rules are unknown.",
      tenantId: "tenant:synthetic-9",
      fixtureClass: "SYNTHETIC",
    },
  },
  {
    id: "uncategorized-problem",
    expectedDomain: "GENERAL_PURPOSE",
    expectSapAdapter: false,
    submission: {
      title: "Municipal orchestra humidity conflict",
      description: "Rehearsal-room humidity required for antique instruments conflicts with performer comfort, but no measurement protocol exists. This problem has no industry adapter.",
      tenantId: "tenant:synthetic-10",
      fixtureClass: "SYNTHETIC",
      constraints: ["No instrument may be exposed to an unapproved climate change"],
    },
  },
];

export function runUniversalAcceptance(): { contract: "SOLVEX_UNIVERSAL_ACCEPTANCE_V1"; cases: Array<{ id: string; passed: boolean; problemId: string; domain: string; adapterInvoked: boolean; observed: string }>; externalSystemsContacted: false } {
  const cases = UNIVERSAL_ACCEPTANCE_FIXTURES.map((fixture) => {
    const receipt = solveUniversally(fixture.submission);
    const readBack = readBackUniversalReceipt(receipt.problemId);
    const complete = Object.fromEntries(receipt.decomposition.capabilitiesRequired.map((key) => [key, "observed"]));
    const executed = executeGeneratedValidator(receipt.jitArtifact.source, complete);
    const incomplete = executeGeneratedValidator(receipt.jitArtifact.source, {});
    const passed = Boolean(readBack)
      && readBack?.problemId === receipt.problemId
      && readBack.jobId === receipt.jobId
      && receipt.classification.primaryDomain === fixture.expectedDomain
      && receipt.domainAdapter.invoked === false
      && receipt.paradoxEater.considered === 120
      && receipt.paradoxEater.composition.dfrl === 88
      && receipt.paradoxEater.composition.dh === 32
      && receipt.paradoxEater.canonicalNodes === 54
      && receipt.paradoxEater.activatedCount === receipt.paradoxEater.activatedParadoxIds.length
      && receipt.novelContradictionDisposition.registryMutation === false
      && receipt.novelContradictionDisposition.trustedRegistrySize === 120
      && receipt.verification.status === "NOT_VERIFIED"
      && receipt.verification.factualVerification === "UNVERIFIED"
      && receipt.verification.attestation === "NOT_ISSUED"
      && receipt.verification.releaseAuthorization === "BLOCKED"
      && receipt.verification.blockers.includes("21_ORDERED_SOURCE_BOUND_PASSED_STAGE_RECEIPTS_REQUIRED")
      && receipt.authorization.distribution === "BLOCKED"
      && receipt.authorization.releaseStatus === "SOLUTION_GENERATED_DISTRIBUTION_BLOCKED"
      && receipt.integrity.signatureStatus === "HASHED_NOT_SIGNED"
      && receipt.integrity.immutability === "NOT_ESTABLISHED"
      && receipt.jitArtifact.deployed === false
      && receipt.jitArtifact.productionAuthorized === false
      && receipt.jitArtifact.language === "javascript"
      && executed.ok === true
      && incomplete.ok === false
      && incomplete.missing.length === receipt.decomposition.capabilitiesRequired.length
      && /^[a-f0-9]{64}$/.test(receipt.jitArtifact.sha256)
      && receipt.persistence.durableRecordId === null
      && receipt.persistence.backend === "PROCESS_MEMORY_NOT_NEON"
      && receipt.persistence.durableWritePlan.problem_submissions === "ELIGIBLE_NOT_WRITTEN"
      && receipt.persistence.durableWritePlan.solution_jobs === "BLOCKED_REQUIRES_HUMAN_REVIEW_ROW"
      && receipt.persistence.durableWritePlan.solution_job_verifications === "REFUSED_NO_AUTHORIZED_SIGNATURE"
      && receipt.persistence.durableWritePlan.humanReviewInvented === false
      && receipt.persistence.durableWritePlan.signatureInvented === false
      && receipt.fixtureClass === "SYNTHETIC"
      && (receipt.solution.financialImpact.status === (receipt.solution.financialImpact.stated ? "UNVERIFIED_CUSTOMER_STATEMENT" : "NOT_PROVIDED"));
    return {
      id: fixture.id,
      passed,
      problemId: receipt.problemId,
      domain: receipt.classification.primaryDomain,
      adapterInvoked: receipt.domainAdapter.invoked,
      observed: passed ? "constraints_held" : "acceptance_constraint_failed",
    };
  });
  return { contract: "SOLVEX_UNIVERSAL_ACCEPTANCE_V1", cases, externalSystemsContacted: false };
}
