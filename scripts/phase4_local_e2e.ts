/**
 * SOLVEX Phase 4 — true LOCAL end-to-end harness (NOT production proof).
 *
 * Chain exercised through real code paths:
 *   single natural-language text
 *   -> extractEngineeringSpecFromText (17-section intake extraction)
 *   -> enterprise job record in a LABELLED local JSON store substitute
 *      (NOT Neon/Postgres; no RLS, no signed dispatch)
 *   -> runEnterpriseAnalysis stages 1-21 (real ordered runner, receipts
 *      persisted to the local store via the real callbacks)
 *   -> deriveStage22Eligibility from those receipts (real Phase 3 gate)
 *   -> runStage22 (real generators, runtime tests, independent verifier)
 *   -> bundle stored in a LABELLED filesystem artifact-store substitute
 *      (NOT S3) -> verifyStage22ArtifactReadback -> MATCH
 *   -> product-open bytes (index.html entry, same contract as
 *      GET /products/:id/open)
 *
 * Fail-closed control: the pipeline is FIRST run with NO sandbox receipt
 * and NO independent attestation and must BLOCK at Stage 6. Only then is
 * it re-run with LABELLED local test doubles wired through the real
 * `sandboxExecution` / `independentAttestation` inputs of
 * runEnterpriseAnalysis. Those doubles are NOT a cleanroom sandbox and
 * NOT independent attestation; they prove only that the wiring, receipt
 * binding, eligibility, Stage 22 build/verify/readback/open chain works
 * locally. Production gates are not weakened: production still requires
 * a real digest-pinned sandbox image and a real independent attestation.
 * Release authorization stays NOT_AUTHORIZED throughout.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { extractEngineeringSpecFromText } from "../src/enterprise/problem-intake-extraction.js";
import { runEnterpriseAnalysis, type EnterpriseAnalysisStage } from "../src/enterprise/pipeline.js";
import {
  engineeringSpecToUniversalProblem,
  extractZipStoreEntry,
  runStage22,
  STAGE22_BUILDER_ID,
} from "../src/enterprise/stage22-product.js";
import {
  deriveStage22Eligibility,
  verifyStage22ArtifactReadback,
} from "../src/enterprise/stage22-wiring.js";

const sha256 = (v: string | Uint8Array) => createHash("sha256").update(v).digest("hex");
const outRoot = process.env.PHASE4_E2E_OUTPUT ?? path.join(process.cwd(), ".phase4-e2e");
await mkdir(outRoot, { recursive: true });

const evidence: Record<string, unknown> = {
  harness: "scripts/phase4_local_e2e.ts",
  label: "LOCAL_ONLY_NOT_PRODUCTION_PROOF",
  substitutes: {
    jobStore: "local JSON file (NOT Neon/Postgres, no RLS, no signed dispatch)",
    artifactStore: "filesystem (NOT S3)",
    sandbox: "LOCAL_TEST_DOUBLE_NOT_A_CLEANROOM_SANDBOX",
    attestation: "LOCAL_TEST_DOUBLE_NOT_INDEPENDENT_ATTESTATION",
    tenantRootKey: "local test value set in-process only if unset (NOT a production secret)",
  },
  startedAt: new Date().toISOString(),
};
const fail = (msg: string): never => {
  console.error("PHASE4 E2E FAILED:", msg);
  process.exit(1);
};

// Local-only tenant root key for Stage 19 partition crypto (labelled).
if (!process.env.SOLVEX_TENANT_ROOT_KEY || Buffer.byteLength(process.env.SOLVEX_TENANT_ROOT_KEY) < 32) {
  process.env.SOLVEX_TENANT_ROOT_KEY = "phase4-local-e2e-root-key-not-production";
}

// 1) Single-text problem -> intake extraction.
const text = [
  "Clinic appointment tracker for a small dental practice.",
  "Our receptionists lose track of appointments in a paper diary and patients miss visits.",
  "The system must be able to let staff create, edit, search and manage appointment records in a web app dashboard in the browser.",
  "Inputs are patient appointment records entered by staff and imported from CSV files.",
  "Processing logic must sort appointments by time, filter by dentist, and score overdue follow-ups with clear rules.",
  "It must integrate via an API interface and export to CSV for the practice manager.",
  "Security requires login, permission-based access control, tenant isolation and privacy for patient data.",
  "Functional requirements: users can create appointments, search patients, view daily schedules and track follow-ups.",
  "It must be fast and reliable with good performance and uptime during clinic hours.",
  "Constraints: it must not send patient data to third parties and must never delete records without confirmation.",
  "Failure handling: if saving fails it must retry, show an error, and recover from backup without losing records.",
  "Deliverables: a working web app dashboard with downloadable records report output.",
  "Acceptance criteria: staff can verify a booking end to end and success when a created appointment appears in search results.",
  "Deployment: deploy to production hosting on Render and launch for the clinic team.",
  "Final end result: a finished product so that no appointment is lost and every follow-up is tracked.",
  "Operating environment: runs in the browser on clinic desktop computers and a cloud server.",
].join(" ");

const extracted = extractEngineeringSpecFromText(text, { industry: "healthcare" });
if (!extracted.ok) fail(`intake extraction BLOCKED missing=${extracted.missing.join(",")}`);
evidence.intake = {
  originalSha256: extracted.originalSha256,
  specSha256: extracted.specSha256,
  sections: Object.keys(extracted.spec).length,
  extraction: extracted.extraction,
};
console.log(`intake ok sections=${Object.keys(extracted.spec).length} originalSha256=${extracted.originalSha256} specSha256=${extracted.specSha256}`);

// 2) Enterprise job in labelled local store substitute.
const tenantId = "tenant-phase4-local";
const problemId = `PRB-${sha256(extracted.originalSha256).slice(0, 24)}`;
const jobId = `job-phase4-${randomUUID().slice(0, 8)}`;
const storePath = path.join(outRoot, "local-job-store.json");
const job: Record<string, unknown> = {
  label: "LOCAL_STORE_SUBSTITUTE_NOT_NEON",
  jobId, tenantId, problemId, status: "QUEUED",
  sourceOriginalSha256: extracted.originalSha256, specSha256: extracted.specSha256,
  stageReceipts: [] as unknown[],
};
const persistJob = () => writeFile(storePath, JSON.stringify(job, null, 2));
await persistJob();

const title = extracted.spec.businessProblemTitle.slice(0, 160);
const description = extracted.spec.completeProblemDescription.slice(0, 20000);
const industry = extracted.spec.industry;
const constraints = extracted.spec.constraintsProhibitedBehaviors
  .split(/\n|;/).map((s) => s.trim()).filter(Boolean).slice(0, 40);
// Canonical source digest exactly as pipeline.ts canonicalProblem computes it,
// so the labelled doubles can be source-bound through the real checks.
const canonicalPayload = JSON.stringify({
  title: title.trim(),
  description: description.replace(/\r\n/g, "\n").trim(),
  industry: industry.trim(),
  constraints: constraints.map((c) => c.trim()),
});
const sourceSha256 = sha256(canonicalPayload);
evidence.job = { jobId, tenantId, problemId, sourceSha256, store: storePath };
console.log(`job ${jobId} tenant=${tenantId} problem=${problemId} sourceSha256=${sourceSha256}`);

// 3a) Fail-closed control: no sandbox receipt, no attestation -> BLOCK Stage 6.
job.status = "RUNNING";
await persistJob();
const control = await runEnterpriseAnalysis({ tenantId, problemId, jobId, title, description, industry, constraints });
const controlStage6 = control.stages[5];
evidence.failClosedControl = {
  label: "NO_DOUBLES_PRODUCTION_LIKE_INPUTS",
  stage6Status: controlStage6.status,
  stage6Reason: controlStage6.reason ?? null,
  passedStages: control.stages.filter((s) => s.status === "PASSED").length,
};
console.log(`control (no doubles): stage6=${controlStage6.status} reason=${controlStage6.reason}`);
if (controlStage6.status !== "BLOCKED") fail("fail-closed control did not BLOCK at Stage 6 without sandbox receipt");

// 3b) Real stages 1-21 with labelled doubles through real input paths.
const sandboxDouble = {
  sandboxStarted: true as const,
  // Digest of a label string, NOT a real image: proves binding logic only.
  imageDigest: `sha256:${sha256("LOCAL_TEST_DOUBLE_SANDBOX_IMAGE_NOT_PRODUCTION")}`,
  sourceSha256,
  exitCode: 0 as const,
  memoryLimitBytes: 256 * 1024 * 1024,
  cgroupMemoryPeakBytes: 1024,
  cgroupOomEvents: 0 as const,
};
const attestationDouble = {
  attestationId: `local-double-attestation-${sha256(sourceSha256).slice(0, 16)}`,
  verifierId: "LOCAL_TEST_DOUBLE_INDEPENDENT_VERIFIER_NOT_PRODUCTION",
  sourceSha256,
  verdict: "ACCEPT" as const,
};
const receipts: EnterpriseAnalysisStage[] = [];
const analysis = await runEnterpriseAnalysis(
  {
    tenantId, problemId, jobId, title, description, industry, constraints,
    sandboxExecution: sandboxDouble,
    independentAttestation: attestationDouble,
  },
  {
    onStageStarted: async (n) => { console.log(`stage ${n} started`); },
    onStageCompleted: async (stage) => {
      receipts.push(stage);
      job.stageReceipts = receipts.map((s) => ({
        stageNumber: s.stageNumber, status: s.status, durationMs: s.durationMs,
        customerEvidence: s.customerEvidence, reason: s.reason ?? null,
      }));
      await persistJob();
    },
  },
);
if (analysis.sourceSha256 !== sourceSha256) fail("source digest drift between harness and pipeline");
const notPassed = analysis.stages.filter((s) => s.status !== "PASSED");
evidence.stages1to21 = analysis.stages.map((s) => ({
  stage: s.stageNumber, status: s.status, durationMs: s.durationMs, reason: s.reason ?? null,
}));
console.log("stages:", analysis.stages.map((s) => `${s.stageNumber}:${s.status}`).join(" "));
if (notPassed.length) {
  fail(`stages not 21/21 PASSED: ${notPassed.map((s) => `${s.stageNumber}:${s.status}:${s.reason}`).join(" | ")}`);
}
job.status = "REVIEW_REQUIRED"; // local-store transition label; production does this in DB
await persistJob();

// 4) Real eligibility derivation from receipts. The attestation input is
// the labelled double shaped as the persisted solution_job_verifications
// record (verdict VERIFIED, source-bound); a bare receipt
// independent_attestation_id is not accepted.
const eligibility = deriveStage22Eligibility({
  jobStatus: "REVIEW_REQUIRED",
  stages: analysis.stages.map((s) => ({
    stageNumber: s.stageNumber, status: s.status, customerEvidence: s.customerEvidence,
  })),
  attestation: {
    id: attestationDouble.attestationId, verdict: "VERIFIED", source_sha256: sourceSha256,
  },
  sourceSha256,
});
evidence.eligibility = eligibility;
console.log(`eligibility eligible=${eligibility.eligible} gates=${eligibility.gates.map((g) => `${g.gateId}:${g.status}`).join(",")}`);
if (!eligibility.eligible) fail(`Stage 22 eligibility BLOCKED: ${eligibility.blockers.join(",")}`);

// 5) Stage 22 real build/verify with real traces + real evidence gates.
const stage22 = await runStage22({
  problem: engineeringSpecToUniversalProblem(extracted.spec),
  submissionId: problemId,
  upstream: {
    runId: jobId, tenantId,
    stageTraces: analysis.stages.map((s) => ({ stage: s.stageNumber, status: s.status })),
    gates: eligibility.gates,
    releaseAuthorization: "NOT_AUTHORIZED",
    verificationRefs: [
      "LOCAL_TEST_DOUBLE_SANDBOX_NOT_PRODUCTION",
      "LOCAL_TEST_DOUBLE_ATTESTATION_NOT_PRODUCTION",
      `sourceSha256:${sourceSha256}`,
    ],
  },
  outputRoot: outRoot,
});
if (stage22.status !== "PASSED") fail(`Stage 22 ${stage22.status}: ${stage22.reason}`);
const bundleSha256 = String(stage22.provenance.bundleSha256);
evidence.stage22 = {
  productId: stage22.productId, productType: stage22.productType, buildId: stage22.buildId,
  artifactSha256: stage22.artifactSha256, bundleSha256,
  bundleBytes: stage22.artifactBytes.length,
  functionalTests: stage22.functionalTests, securityTests: stage22.securityTests,
  independentVerification: stage22.independentVerification,
  builderId: STAGE22_BUILDER_ID,
  availability: stage22.availability, releaseAuthorization: stage22.releaseAuthorization,
};
console.log(`stage22 PASSED product=${stage22.productId} type=${stage22.productType} artifactSha256=${stage22.artifactSha256} bundleSha256=${bundleSha256} bytes=${stage22.artifactBytes.length}`);
console.log(`independentVerification verifier=${stage22.independentVerification.verifierId} builder=${stage22.independentVerification.builderId} verdict=${stage22.independentVerification.verdict}`);
if (stage22.independentVerification.verifierId === STAGE22_BUILDER_ID) fail("verifier identity not distinct from builder");

// 6) Filesystem artifact-store substitute (tenant-namespaced, SHA-enforcing,
//    same error contract the real S3 store exposes to the verifier).
const objectKey = `${tenantId}/products/${stage22.productId}/${stage22.artifactFileName}`;
const objectPath = path.join(outRoot, "artifact-store", objectKey);
await mkdir(path.dirname(objectPath), { recursive: true });
await writeFile(objectPath, stage22.artifactBytes);
const fsStore = {
  async get(input: { tenantId: string; objectKey: string; expectedSha256: string }): Promise<Buffer> {
    if (!input.objectKey.startsWith(`${input.tenantId}/`)) {
      throw new Error("object key outside the authenticated tenant namespace");
    }
    const bytes = await readFile(path.join(outRoot, "artifact-store", input.objectKey));
    if (sha256(bytes) !== input.expectedSha256) {
      throw new Error("SHA-256 integrity check failed for stored artifact");
    }
    return bytes;
  },
};
const record = {
  product_id: stage22.productId, status: "PASSED", object_key: objectKey,
  bundle_sha256: bundleSha256, artifact_sha256: stage22.artifactSha256,
  size_bytes: stage22.artifactBytes.length,
};
const verification = await verifyStage22ArtifactReadback({ tenantId, record, store: fsStore });
evidence.readbackVerification = { ...verification, store: "filesystem substitute NOT S3", objectKey };
console.log(`readback verify status=${verification.status} reason=${verification.reason} sizeBytes=${verification.sizeBytes}`);
if (verification.status !== "MATCH") fail(`readback verification not MATCH: ${verification.reason}`);

// Negative control: cross-tenant read must not MATCH.
const crossTenant = await verifyStage22ArtifactReadback({ tenantId: "other-tenant", record, store: fsStore });
evidence.crossTenantControl = crossTenant;
console.log(`cross-tenant control status=${crossTenant.status} reason=${crossTenant.reason}`);
if (crossTenant.status === "MATCH") fail("cross-tenant readback incorrectly MATCHed");

// 7) Product-open bytes from the read-back bundle.
const backBytes = await fsStore.get({ tenantId, objectKey, expectedSha256: bundleSha256 });
const html = extractZipStoreEntry(backBytes, "index.html");
if (!html || html.length === 0) fail("product-open index.html entry missing from bundle");
evidence.productOpen = {
  entry: "index.html", bytes: html.length, sha256: sha256(html),
  containsTitle: html.toString("utf8").includes(title),
};
console.log(`product-open index.html bytes=${html.length} sha256=${sha256(html)} containsTitle=${evidence.productOpen.containsTitle}`);
await writeFile(path.join(outRoot, "product-open-index.html"), html);

job.status = "REVIEW_REQUIRED";
job.stage22 = { productId: stage22.productId, status: "PASSED", bundleSha256, artifactSha256: stage22.artifactSha256, label: "LOCAL_ONLY_NOT_PRODUCTION_PROOF" };
await persistJob();
evidence.finishedAt = new Date().toISOString();
evidence.verdict = "PASSED_LOCAL_ONLY";
await writeFile(path.join(outRoot, "evidence.json"), JSON.stringify(evidence, null, 2));
console.log(`evidence written ${path.join(outRoot, "evidence.json")}`);
console.log("PHASE4 LOCAL E2E PASSED (labelled doubles/substitutes; NOT production proof; release NOT_AUTHORIZED)");
