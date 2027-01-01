/**
 * Local Stage 22 E2E: single-text problem -> 17-section extraction ->
 * Stage 22 web product -> runtime tests -> independent verification ->
 * artifact store/readback (filesystem store, LABELLED local substitute for
 * S3) -> product-open entry extraction (same contract as
 * GET /products/:id/open).
 * HONEST BOUNDARIES: upstream 21-stage + 46-gate evidence here is a labelled
 * fixture (all PASSED) to exercise Stage 22; it is NOT proof the real
 * pipeline/gates passed, and NOT production evidence. DB persistence
 * (migration 0041) and S3 are not exercised without Neon/S3 configuration.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { extractEngineeringSpecFromText } from "../src/enterprise/problem-intake-extraction.js";
import {
  engineeringSpecToUniversalProblem,
  extractZipStoreEntry,
  runStage22,
} from "../src/enterprise/stage22-product.js";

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
if (!extracted.ok) { console.error("EXTRACTION BLOCKED", extracted); process.exit(1); }
console.log("extraction ok originalSha256=" + extracted.originalSha256 + " specSha256=" + extracted.specSha256);

const outputRoot = process.env.STAGE22_E2E_OUTPUT ?? path.join(process.cwd(), ".stage22-e2e");
await mkdir(outputRoot, { recursive: true });
const result = await runStage22({
  problem: engineeringSpecToUniversalProblem(extracted.spec),
  submissionId: "e2e-problem-1",
  upstream: {
    runId: "e2e-job-1", tenantId: "tenant-e2e",
    stageTraces: Array.from({ length: 21 }, (_, i) => ({ stage: i + 1, status: "PASSED" })),
    gates: Array.from({ length: 46 }, (_, i) => ({ gateId: `GATE-${i}`, status: "PASSED" })),
    releaseAuthorization: "NOT_AUTHORIZED",
    verificationRefs: ["FIXTURE_UPSTREAM_EVIDENCE_NOT_PRODUCTION"],
  },
  outputRoot,
});
if (result.status !== "PASSED") { console.error("STAGE22", result); process.exit(1); }
console.log(`stage22 PASSED product=${result.productId} type=${result.productType} artifactSha256=${result.artifactSha256} bundleSha256=${result.provenance.bundleSha256}`);
console.log("functional", result.functionalTests.map((t) => `${t.name}:${t.passed}`).join(" "));
console.log("security", result.securityTests.map((t) => `${t.name}:${t.passed}`).join(" "));
console.log("independentVerification", JSON.stringify(result.independentVerification));

// Filesystem store/readback (labelled local substitute for S3 EnterpriseArtifactStore).
const storePath = path.join(outputRoot, result.artifactFileName);
await writeFile(storePath, result.artifactBytes);
const back = await readFile(storePath);
const backSha = createHash("sha256").update(back).digest("hex");
if (backSha !== result.provenance.bundleSha256) { console.error("READBACK MISMATCH"); process.exit(1); }
console.log("store/readback ok (filesystem substitute, not S3) sha256=" + backSha);

// Product-open contract: index.html entry served full-screen by terminal route.
const html = extractZipStoreEntry(back, "index.html");
if (!html || !html.toString("utf8").includes("Clinic")) { console.error("OPEN ENTRY MISSING"); process.exit(1); }
console.log("product-open entry ok bytes=" + html.length);
console.log("E2E PASSED (local; upstream fixture; DB/S3/Render not exercised)");
