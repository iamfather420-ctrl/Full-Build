import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { enterpriseWorkerConfigured, enterpriseWorkerDataReadinessGaps, normalizeKineticCategory, probeEnterpriseWorkerDatabases, readIntakeAttachments, stagesToPersist, workerAuthorityBodyRejected, buildKineticSoftwareProjectCandidate } from "./worker";
import type { EnterpriseAnalysisStage } from "./pipeline";

function stage(stageNumber: number, status: EnterpriseAnalysisStage["status"]): EnterpriseAnalysisStage {
  return { stageNumber, status, durationMs: 1, customerEvidence: { checked: true } };
}

test("worker dispatch trust is unconfigured until issuer, audience, policy, allowlist, public keys, and control database are set", () => {
  const keys = [
    "SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER",
    "SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE",
    "SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256",
    "SOLVEX_ENTERPRISE_WORKER_ALLOWED_PROFILES",
    "SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS",
    "SOLVEX_ENTERPRISE_WORKER_CONTROL_DATABASE_URL",
    "SOLVEX_ENTERPRISE_WORKER_DATABASE_URL",
    "SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN",
    "SOLVEX_TENANT_ROOT_KEY",
    "SOLVEX_FACTUAL_EVIDENCE_ISSUERS",
    "SOLVEX_FACTUAL_EVIDENCE_PUBLISHERS",
  ] as const;
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  try {
    assert.equal(enterpriseWorkerConfigured(), false);
    process.env.SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER = "solvex-enterprise-control";
    process.env.SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE = "solvex-enterprise-worker";
    process.env.SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256 = "ab".repeat(32);
    process.env.SOLVEX_ENTERPRISE_WORKER_ALLOWED_PROFILES = `solvex-enterprise@sha256:${"cd".repeat(32)}`;
    process.env.SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS = JSON.stringify({
      test: "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA\n-----END PUBLIC KEY-----",
    });
    assert.equal(enterpriseWorkerConfigured(), false);
    process.env.SOLVEX_ENTERPRISE_WORKER_CONTROL_DATABASE_URL = "postgres://disposable.example/control";
    assert.equal(enterpriseWorkerConfigured(), false);
    process.env.SOLVEX_ENTERPRISE_WORKER_DATABASE_URL = "postgres://disposable.example/worker";
    assert.equal(enterpriseWorkerConfigured(), false);
    process.env.SOLVEX_ENTERPRISE_WORKER_EXECUTION_TOKEN = "worker-service-token-at-least-32-bytes";
    assert.equal(enterpriseWorkerConfigured(), false);
    process.env.SOLVEX_TENANT_ROOT_KEY = "tenant-root-key-material-at-least-32-bytes";
    assert.equal(enterpriseWorkerConfigured(), true);
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});

test("Kinetic category normalization strips industry prefix and respects the 80-character contract", () => {
  const bdcIndustry = "Industry: Business Operations / Procurement / Project Management / SME Development";
  assert.equal(normalizeKineticCategory(bdcIndustry), "Business Operations / Procurement / Project Management / SME Development");
  assert.ok(normalizeKineticCategory(bdcIndustry).length <= 80);
  assert.equal(normalizeKineticCategory("   "), "business");
  assert.equal(normalizeKineticCategory("A".repeat(90)), "A".repeat(80));
});

test("worker database readiness fails closed without both database credentials and does not require external evidence registries", async () => {
  const keys = [
    "SOLVEX_ENTERPRISE_WORKER_CONTROL_DATABASE_URL",
    "SOLVEX_ENTERPRISE_WORKER_DATABASE_URL",
    "SOLVEX_FACTUAL_EVIDENCE_ISSUERS",
    "SOLVEX_FACTUAL_EVIDENCE_PUBLISHERS",
  ] as const;
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  try {
    const readiness = await probeEnterpriseWorkerDatabases();
    assert.equal(readiness.ready, false);
    assert.equal(readiness.reason, "database_credentials_missing");
    assert.deepEqual(readiness.missing.sort(), [
      "SOLVEX_ENTERPRISE_WORKER_CONTROL_DATABASE_URL",
      "SOLVEX_ENTERPRISE_WORKER_DATABASE_URL",
    ]);
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});

test("worker data readiness requires tenant-isolated supporting-document read access", () => {
  const complete = {
    role_name: "solvex_enterprise_worker", jobs_table_exists: true, problems_table_exists: true,
    stages_table_exists: true, supporting_documents_table_exists: true,
    attachments_table_exists: true, jit_candidates_table_exists: true, engineering_spec_column_exists: true, data_rls_forced: true,
    queue_track_policy_isolated: true,
    can_read_jobs: true, can_read_problems: true, can_read_stages: true,
    can_read_supporting_documents: true, can_read_attachments: true,
    can_read_jit_candidates: true, can_update_job_state: true, can_update_stage_state: true,
    is_superuser: false, bypass_rls: false, can_login: true, has_no_inherited_roles: true,
  };
  assert.deepEqual(enterpriseWorkerDataReadinessGaps(complete), []);
  assert.ok(enterpriseWorkerDataReadinessGaps({ ...complete, supporting_documents_table_exists: false }).includes("WORKER_DATA_SCHEMA"));
  assert.ok(enterpriseWorkerDataReadinessGaps({ ...complete, data_rls_forced: false }).includes("WORKER_DATA_RLS"));
  assert.ok(enterpriseWorkerDataReadinessGaps({ ...complete, queue_track_policy_isolated: false }).includes("WORKER_DATA_QUEUE_TRACK_POLICY"));
  assert.ok(enterpriseWorkerDataReadinessGaps({ ...complete, can_read_supporting_documents: false }).includes("WORKER_DATA_SELECT"));
  assert.ok(enterpriseWorkerDataReadinessGaps({ ...complete, attachments_table_exists: false }).includes("WORKER_DATA_SCHEMA"));
  assert.ok(enterpriseWorkerDataReadinessGaps({ ...complete, jit_candidates_table_exists: false }).includes("WORKER_DATA_SCHEMA"));
  assert.ok(enterpriseWorkerDataReadinessGaps({ ...complete, can_read_attachments: false }).includes("WORKER_DATA_SELECT"));
  assert.ok(enterpriseWorkerDataReadinessGaps({ ...complete, can_read_jit_candidates: false }).includes("WORKER_DATA_SELECT"));
});

test("worker requests cannot supply tenant, role, image, or source authority", () => {
  assert.equal(workerAuthorityBodyRejected({}), false);
  assert.equal(workerAuthorityBodyRejected(undefined), false);
  assert.equal(workerAuthorityBodyRejected({ tenant_id: "other-tenant" }), true);
  assert.equal(workerAuthorityBodyRejected({ worker_profile: "image" }), true);
  assert.equal(workerAuthorityBodyRejected({ sourceSha256: "ab".repeat(32) }), true);
  assert.equal(workerAuthorityBodyRejected([]), true);
});

test("Kinetic failure receipt starts Stage 1 before recording BLOCKED and preserves original diagnostics", () => {
  const source = readFileSync(new URL("./worker.ts", import.meta.url), "utf8");
  const catchStart = source.indexOf("const originalFailureMessage = safeWorkerFailureMessage(error);");
  const catchEnd = source.indexOf("const blockedJob = await getEnterpriseSolutionJob", catchStart);
  assert.ok(catchStart >= 0 && catchEnd > catchStart);
  const failurePath = source.slice(catchStart, catchEnd);
  assert.ok(failurePath.indexOf("await markEnterpriseStageStarted(dispatch, 1, options.lease)") <
    failurePath.indexOf("await recordEnterpriseStageEvidence(dispatch"));
  assert.match(failurePath, /kinetic_failure_diagnostics/);
  assert.match(failurePath, /original_error_message: originalFailureMessage/);
  assert.match(source, /function safeWorkerFailureMessage\(error: unknown\)/);
});

test("scoring persistence stops at the first stage that is not PASSED", () => {
  const persisted = stagesToPersist([
    stage(1, "PASSED"),
    stage(2, "PASSED"),
    stage(3, "BLOCKED"),
    stage(4, "PASSED"),
  ]);
  assert.deepEqual(persisted.map(item => item.stageNumber), [1, 2, 3]);
});

test("customer software is built only after all 21 pipeline stages complete and the fixture platform builder is not used by the worker", () => {
  const source = readFileSync(new URL("./worker.ts", import.meta.url), "utf8");
  const pipeline = source.indexOf("await runEnterpriseAnalysis(");
  const productBuild = source.indexOf("softwareBuild = await buildKineticSoftwareProjectCandidate(");
  assert.ok(pipeline >= 0, "the canonical 21-stage pipeline must be present");
  assert.ok(productBuild > pipeline, "customer software must be built after the pipeline finishes");
  assert.match(source, /if \(!blocked\) \{\s*softwareBuild = await buildKineticSoftwareProjectCandidate/);
  assert.doesNotMatch(source, /runPlatformProductionLifecycle|SOLVEX_PLATFORM_PRODUCTION_HOST_TOOLCHAIN/);
});

test("the scoring worker does not verify its own output or choose the dispatch claims", () => {
  const source = readFileSync(new URL("./worker.ts", import.meta.url), "utf8");
  assert.match(source, /verifyEnterpriseWorkerDispatch/);
  assert.doesNotMatch(source, /recordEnterpriseVerifierAttestation|x-enterprise-tenant-id|TENANT_SOVEREIGN_ROOT|SolutionPipeline/);
  assert.match(source, /independent_verification: "NOT_PERFORMED"/);
  assert.match(source, /buildSoftwareArtifactCandidate/);
  assert.match(source, /software_artifact_build_status/);
  assert.match(source, /software_artifact_manifest/);
  assert.match(source, /software_artifact_bytes_base64/);
  assert.match(source, /runKineticEnterpriseCandidate/);
  assert.match(source, /requireJitArtifactExecution: true/);
  assert.match(source, /jitArtifactExecution: kinetic\.jitArtifactExecution/);
  assert.match(source, /kinetic_solution_sha256/);
  assert.match(source, /paradox_eater_receipt/);
  assert.match(source, /SOLUTION_JOB_BLOCKED/);
  assert.match(source, /authorizeCompletedEnterpriseDispatch/);
  assert.match(source, /createEnterpriseCompletedJobDispatchConfirmationStore/);
  assert.match(source, /storeEnterpriseJobArtifact/);
  assert.match(source, /source_artifact_persisted: true/);
  assert.match(source, /const source = await loadEnterpriseWorkItem\([\s\S]*completedDispatch\.claims\.job_id,\s*"runtime",\s*\)/);
});

test("enterprise isolation probe refuses to run without the disposable confirmation", () => {
  const result = spawnSync("bash", ["scripts/verify_enterprise_tenant_isolation.sh"], {
    cwd: fileURLToPath(new URL("../../", import.meta.url)),
    env: { ...process.env, SOLVEX_ENTERPRISE_DATABASE_URL: "postgres://example", SOLVEX_ENTERPRISE_ISOLATION_TEST_CONFIRM: "no" },
    encoding: "utf8",
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /DISPOSABLE_ENTERPRISE_ONLY/);
});


test("worker verifies intake attachment digest and includes bounded text content", async () => {
  const bytes = Buffer.from("device diagnostic: display resets", "utf8");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const result = await readIntakeAttachments([{
    id: "attachment-1",
    file_name: "diagnostic.txt",
    content_type: "text/plain",
    size_bytes: bytes.length,
    sha256,
    content_base64: bytes.toString("base64"),
  }]);
  assert.equal(result.manifest.length, 1);
  assert.equal(result.manifest[0].integrity, "VERIFIED");
  assert.match(result.extractedText, /device diagnostic/);
  await assert.rejects(readIntakeAttachments([{
    id: "attachment-1", file_name: "diagnostic.txt", content_type: "text/plain",
    size_bytes: bytes.length, sha256: "0".repeat(64), content_base64: bytes.toString("base64"),
  }]), /SHA-256 verification/);
});


test("worker extracts PDF native text after verifying attachment size and SHA-256", async () => {
  const bytes = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Length 44 >>\nstream\nBT (Offline network adapter requirements) Tj ET\nendstream\nendobj\n%%EOF");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const result = await readIntakeAttachments([{
    id: "attachment-pdf", file_name: "requirements.pdf", content_type: "application/pdf",
    size_bytes: bytes.length, sha256, content_base64: bytes.toString("base64"),
  }]);
  assert.equal(result.manifest[0].integrity, "VERIFIED");
  assert.equal(result.manifest[0].extraction, "NATIVE_TEXT");
  assert.match(result.extractedText, /Offline network adapter requirements/);
});

test("worker records image OCR as not performed without a local OCR engine", async () => {
  const bytes = Buffer.from([137,80,78,71,13,10,26,10]);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const result = await readIntakeAttachments([{
    id: "attachment-image", file_name: "diagram.png", content_type: "image/png",
    size_bytes: bytes.length, sha256, content_base64: bytes.toString("base64"),
  }]);
  assert.equal(result.manifest[0].integrity, "VERIFIED");
  assert.equal(result.manifest[0].extraction, "NOT_PERFORMED");
  assert.equal(result.manifest[0].extraction_reason, "LOCAL_OCR_ENGINE_REQUIRED");
  assert.equal(result.extractedText, "");
});

test("Kinetic worker blocks Android projects until a native APK recipe is verified", async () => {
  const key = "SOLVEX_ANDROID_BUILDER_IMAGE";
  const previous = process.env[key];
  delete process.env[key];
  try {
    const result = await buildKineticSoftwareProjectCandidate({
      project: {
        kind: "mobile_app", target: "android", format: "apk",
        displayName: "Generated Android App", version: "1.0.0",
        files: [{ path: "app.txt", contentBase64: Buffer.from("source").toString("base64") }],
        tenantId: "attacker-controlled-tenant",
        jobId: "00000000-0000-4000-8000-000000000000",
        sourceSha256: "f".repeat(64),
      },
      tenantId: "trusted-tenant",
      jobId: "123e4567-e89b-42d3-a456-426614174000",
      sourceSha256: "a".repeat(64),
    });
    assert.deepEqual(result, { status: "BUILD_BLOCKED", reason: "ANDROID_DEVICE_TARGET_REQUIRED" });
  } finally {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
});

test("Kinetic worker recognizes the tested service source-package recipe using signed dispatch bindings", async () => {
  const key = "SOLVEX_SERVICE_BUILDER_IMAGE";
  const previous = process.env[key];
  delete process.env[key];
  try {
    const result = await buildKineticSoftwareProjectCandidate({
      project: {
        kind: "cloud_service", target: "server", format: "zip",
        displayName: "Generated Service", version: "1.0.0",
        files: [
          { path: "package.json", contentBase64: Buffer.from(JSON.stringify({ name: "service", version: "1.0.0", main: "server.js" })).toString("base64") },
          { path: "server.js", contentBase64: Buffer.from("export const handler = () => ({ statusCode: 200 });").toString("base64") },
        ],
        tenantId: "attacker-controlled-tenant",
        jobId: "00000000-0000-4000-8000-000000000000",
        sourceSha256: "f".repeat(64),
      },
      tenantId: "trusted-tenant",
      jobId: "123e4567-e89b-42d3-a456-426614174000",
      sourceSha256: "a".repeat(64),
    });
    assert.equal(result.status, "BUILDER_NOT_CONFIGURED");
    if (result.status === "BUILDER_NOT_CONFIGURED") {
      assert.equal(result.family, "services");
      assert.equal(result.requiredImageEnv, key);
    }
  } finally {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
});

test("worker Stage 22 and control-plane artifact writes use authoritative lease fences", () => {
  const source = readFileSync(new URL("./worker.ts", import.meta.url), "utf8");
  assert.match(source, /getCurrentEnterpriseJobLeaseFence\(completedDispatch, expectedFence\)/);
  assert.match(source, /lease_fence: \{ owner: lease\.owner, fencingToken: lease\.fencingToken \}/);
  assert.match(source, /lease_fence: _privateLeaseFence/);
  assert.match(source, /scope: "worker", lease: options\.lease/);
  assert.match(source, /scope: "worker", lease: options\.lease/);
  assert.match(source, /storeEnterpriseJobArtifact\(completedDispatch, sourceArtifact, "application\/json", leaseFence\)/);
  assert.match(source, /storeEnterpriseJobJitCandidate\([\s\S]*?leaseFence/);
  assert.match(source, /persistEnterpriseSoftwareArtifactCandidate\([\s\S]*?leaseFence/);
  assert.match(source, /ensureStage22ForCompletedJob\(completedDispatch, \{ scope: "runtime", lease: leaseFence \}\)/);
});

test("isolated worker does not run runtime-credential maintenance; dedicated process owns the sweep", () => {
  const workerService = readFileSync(new URL("../../services/enterprise-worker.ts", import.meta.url), "utf8");
  const maintenanceService = readFileSync(new URL("../../services/enterprise-maintenance.ts", import.meta.url), "utf8");
  assert.doesNotMatch(workerService, /startJobMaintenanceLoop/);
  assert.match(maintenanceService, /SOLVEX_ENTERPRISE_DATABASE_URL/);
  assert.match(maintenanceService, /startJobMaintenanceLoop/);
});

test("artifact, JIT, software, and Stage 22 writes carry database-checked owner/token/expiry fences", () => {
  const jobs = readFileSync(new URL("./solution-jobs.ts", import.meta.url), "utf8");
  const software = readFileSync(new URL("./software-artifact-persistence.ts", import.meta.url), "utf8");
  const stage22 = readFileSync(new URL("./stage22-persistence.ts", import.meta.url), "utf8");
  for (const source of [jobs, software, stage22]) {
    assert.match(source, /lease_owner =/);
    assert.match(source, /lease_fencing_token =/);
    assert.match(source, /lease_expires_at > NOW\(\)/);
    assert.match(source, /FOR UPDATE OF j/);
  }
});
