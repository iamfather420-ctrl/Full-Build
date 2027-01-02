import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { normalizeEnterpriseIntakeBody } from "./http";
import { validateEnterpriseProblem } from "./persistence";
import { runEnterpriseAnalysis, enterpriseCanonicalProblemSha256 } from "./pipeline";
import { deriveStage22Eligibility } from "./stage22-wiring";
import { runStage6Sandbox, sandboxEvidenceFromReceipt } from "./stage6-sandbox";
import { isStaleRunningJob } from "./solution-jobs";
import { MemorySafetyInstrumentation } from "../security/MemorySafetyInstrumentation.js";

const read = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");

const SINGLE_TEXT = [
  "Title: Clinic appointment reminders",
  "Industry: healthcare",
  "Problem: Patients miss appointments because reminders are manual and inconsistent across clinics.",
  "Environment: Runs in the browser on clinic desktops and Android phones, hosted on Render.",
  "Capabilities: The system should be able to send reminders, track confirmations, and manage waitlists.",
  "Inputs: Patient records from CSV uploads and the clinic database feed.",
  "Logic: Rules decide reminder timing, sort by appointment time, and match cancellations to waitlist patients.",
  "Integrations: Connect to the clinic API and export to a calendar webhook.",
  "Security: Login with tenant access control, encrypt patient data, privacy permissions per clinic.",
  "Features: Users can create, edit, search and view appointments and manage reminder templates.",
  "Performance: Fast response time, reliable and available during clinic hours, accessible interface.",
  "Constraints: Must not send messages without consent, never share patient data, budget limit applies.",
  "Failure handling: When something goes wrong, retry sending, recover from offline mode, backup records.",
  "Deliverables: A web app dashboard and a downloadable report for clinic managers.",
  "Acceptance criteria: Success when reminders are sent and verified by tests that prove delivery.",
  "Deployment: Deploy to production hosting on Render and publish after verification.",
  "Outcome: The end result is fewer missed appointments so that clinics run on schedule.",
].join("\n");

test("single-text intake extracts 17 sections and validates", () => {
  const body = normalizeEnterpriseIntakeBody({ submission_text: SINGLE_TEXT }) as Record<string, unknown>;
  const input = validateEnterpriseProblem(body);
  assert.ok(input.engineeringSpec);
  assert.equal(input.title, input.engineeringSpec!.businessProblemTitle);
  assert.equal(input.description, input.engineeringSpec!.completeProblemDescription);
  assert.ok(input.engineeringSpec!.industry.startsWith(input.industry));
});

test("single-text intake with missing content requests clarification, invents nothing", () => {
  assert.throws(
    () => normalizeEnterpriseIntakeBody({ submission_text: "Fix my warehouse please, it is broken and slow." }),
    /Clarification required; essential content missing for:/);
});

test("stage6 sandbox receipt validation is fail-closed", async () => {
  const source = "process.stdout.write('ok')";
  const sha = createHash("sha256").update(source).digest("hex");
  const good = {
    accepted: true, input_sha256: sha, exit_code: 0, timed_out: false,
    cgroup_memory_peak_bytes: 1024, cgroup_memory_limit_bytes: 268435456, cgroup_oom_events: 0,
  };
  const base = {
    imageDigest: "sha256:" + "a".repeat(64), canonicalSourceSha256: "b".repeat(64),
    expectedInputSha256: sha, containerPassed: true, containerExitCode: 0, containerOomKilled: false,
    expectedMemoryLimitBytes: 268435456,
  };
  assert.ok(sandboxEvidenceFromReceipt({ receipt: good, ...base }));
  assert.equal(sandboxEvidenceFromReceipt({ receipt: { ...good, cgroup_oom_events: 1 }, ...base }), null);
  assert.equal(sandboxEvidenceFromReceipt({ receipt: { ...good, input_sha256: "c".repeat(64) }, ...base }), null);
  assert.equal(sandboxEvidenceFromReceipt({ receipt: { ...good, cgroup_memory_peak_bytes: null }, ...base }), null);
  // Receipt cgroup limit must equal the requested limit exactly: a larger
  // (or smaller) limit means a differently-limited container ran.
  assert.equal(sandboxEvidenceFromReceipt({ receipt: { ...good, cgroup_memory_limit_bytes: 536870912 }, ...base }), null);
  assert.equal(sandboxEvidenceFromReceipt({ receipt: { ...good, cgroup_memory_limit_bytes: 134217728 }, ...base }), null);
  assert.equal(sandboxEvidenceFromReceipt({ receipt: good, ...base, expectedMemoryLimitBytes: 0 }), null);
  // Unpinned image never invokes the runner.
  let invoked = false;
  const none = await runStage6Sandbox({
    jitArtifactSource: source, jitArtifactSha256: sha, canonicalSourceSha256: "b".repeat(64),
    image: "solvex-sandbox:latest",
    runSandbox: async () => { invoked = true; throw new Error("must not run"); },
  });
  assert.equal(none, undefined);
  assert.equal(invoked, false);
  // Pinned image + real receipt shape yields evidence.
  const evidence = await runStage6Sandbox({
    jitArtifactSource: source, jitArtifactSha256: sha, canonicalSourceSha256: "b".repeat(64),
    image: "ghcr.io/example/solvex-sandbox@sha256:" + "a".repeat(64),
    runSandbox: async () => ({
      passed: true, containerId: "x", exitCode: 0, timedOut: false, oomKilled: false,
      memoryLimitBytes: 268435456,
      stdout: JSON.stringify(good), stderr: "docker: warning noise\n",
      output: JSON.stringify(good) + "docker: warning noise\n",
    }),
  });
  assert.equal(evidence?.sandboxStarted, true);
  assert.equal(evidence?.inputSha256, sha);
  // Receipt JSON is parsed from stdout only: a receipt that appears only
  // on stderr (stdout empty) is invalid, however well-formed.
  const stderrOnly = await runStage6Sandbox({
    jitArtifactSource: source, jitArtifactSha256: sha, canonicalSourceSha256: "b".repeat(64),
    image: "ghcr.io/example/solvex-sandbox@sha256:" + "a".repeat(64),
    runSandbox: async () => ({
      passed: true, containerId: "x", exitCode: 0, timedOut: false, oomKilled: false,
      memoryLimitBytes: 268435456,
      stdout: "", stderr: JSON.stringify(good), output: JSON.stringify(good),
    }),
  });
  assert.equal(stderrOnly, undefined);
  // Runner-reported memory limit differing from the requested limit fails.
  const wrongLimit = await runStage6Sandbox({
    jitArtifactSource: source, jitArtifactSha256: sha, canonicalSourceSha256: "b".repeat(64),
    image: "ghcr.io/example/solvex-sandbox@sha256:" + "a".repeat(64),
    runSandbox: async () => ({
      passed: true, containerId: "x", exitCode: 0, timedOut: false, oomKilled: false,
      memoryLimitBytes: 536870912,
      stdout: JSON.stringify(good), stderr: "", output: JSON.stringify(good),
    }),
  });
  assert.equal(wrongLimit, undefined);
});

test("stage14 passes first-party evidence without attestation; release stays blocked", async () => {
  process.env.SOLVEX_TENANT_ROOT_KEY = "enterprise-test-root-key-32b-minimum";
  const originalSnapshot = MemorySafetyInstrumentation.snapshot;
  MemorySafetyInstrumentation.snapshot = async () => ({
    rssBytes: 1024, heapUsedBytes: 512, heapLimitBytes: 1024 * 1024, externalBytes: 0,
    arrayBuffersBytes: 0, maxRssBytes: 1024, withinLimit: true, instrumentationAvailable: true,
  });
  const input = {
    title: "Late warehouse transfers",
    description: "Inbound transfers arrive after the promised window and the dock cannot tell which shipment is late.",
    industry: "logistics", constraints: [] as string[],
  };
  const result = await runEnterpriseAnalysis({
    tenantId: "tenant-a", problemId: "00000000-0000-4000-8000-000000000051",
    jobId: "00000000-0000-4000-8000-000000000051", ...input,
    sandboxExecution: {
      sandboxStarted: true, imageDigest: "sha256:" + "a".repeat(64),
      sourceSha256: enterpriseCanonicalProblemSha256(input),
      exitCode: 0, memoryLimitBytes: 268435456, cgroupMemoryPeakBytes: 1024, cgroupOomEvents: 0,
    },
  });
  assert.equal(result.stages[13].status, "PASSED");
  assert.equal(result.stages[13].customerEvidence.independent_attestation_present, false);
  assert.equal(result.stages[13].customerEvidence.independent_attestation_id, null);
  assert.equal(result.stages[13].customerEvidence.release_gate, "BLOCKED");
  assert.equal(result.stages[20].status, "PASSED");
  MemorySafetyInstrumentation.snapshot = originalSnapshot;
});

test("stage22 eligibility accepts persisted attestation record bound to source", () => {
  const stages = Array.from({ length: 21 }, (_, i) => ({
    stage_number: i + 1, status: "PASSED",
    customer_evidence: i === 5
      ? { sandbox_started: true, sandbox_image_digest: "sha256:" + "a".repeat(64) }
      : {},
  }));
  const source = "b".repeat(64);
  const blocked = deriveStage22Eligibility({ jobStatus: "REVIEW_REQUIRED", stages, sourceSha256: source });
  assert.equal(blocked.eligible, false);
  assert.ok(blocked.blockers.includes("STAGE14_INDEPENDENT_ATTESTATION_MISSING"));
  const wrongSource = deriveStage22Eligibility({
    jobStatus: "REVIEW_REQUIRED", stages, sourceSha256: source,
    attestation: { id: "att-1", verdict: "VERIFIED", source_sha256: "c".repeat(64) },
  });
  assert.equal(wrongSource.eligible, false);
  const ok = deriveStage22Eligibility({
    jobStatus: "HUMAN_REVIEW_ACCEPTED", stages, sourceSha256: source,
    attestation: { id: "att-1", verdict: "VERIFIED", source_sha256: source },
  });
  assert.equal(ok.eligible, true);
  assert.equal(ok.independentAttestationId, "att-1");
  assert.equal(new Set(ok.blockers).size, ok.blockers.length);
});

test("stale RUNNING job predicate", () => {
  const now = Date.parse("2027-01-01T12:00:00Z");
  assert.equal(isStaleRunningJob({ status: "RUNNING", startedAt: "2027-01-01T10:00:00Z", nowMs: now, staleAfterSeconds: 1800 }), true);
  assert.equal(isStaleRunningJob({ status: "RUNNING", startedAt: "2027-01-01T10:00:00Z", lastHeartbeatAt: "2027-01-01T11:59:00Z", nowMs: now, staleAfterSeconds: 1800 }), false);
  assert.equal(isStaleRunningJob({ status: "REVIEW_REQUIRED", startedAt: "2027-01-01T10:00:00Z", nowMs: now, staleAfterSeconds: 1800 }), false);
});

test("wiring: worker invokes sandbox, reviewer reserves, attestation triggers stage22", () => {
  const worker = read("./worker.ts");
  assert.match(worker, /runStage6SandboxDetailed\(/);
  assert.match(worker, /sandboxExecution,/);
  assert.match(worker, /ensureStage22ForVerifiedJob/);
  assert.match(worker, /getEnterpriseVerifierAttestationForJob/);
  const http = read("./http.ts");
  assert.match(http, /reserveEnterpriseSolutionJobDispatch/);
  assert.match(http, /ensureStage22ForVerifiedJob\(\{ tenantId: principal\.tenantId/);
  assert.match(http, /normalizeEnterpriseIntakeBody\(req\.body\)/);
  assert.match(http, /reap-stale/);
});
