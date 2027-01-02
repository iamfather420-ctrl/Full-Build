import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  deriveStage22Eligibility,
  projectStage22ProductFields,
  stage22BlockedProductId,
  verifyStage22ArtifactReadback,
} from "./stage22-wiring.js";
import {
  getStage22Product,
  getStage22ProductForJob,
  recordStage22Blocked,
  type Stage22Sql,
} from "./stage22-persistence.js";
import { zipStore } from "./platform-packaging.js";

const sha = (v: string | Uint8Array) => createHash("sha256").update(v).digest("hex");
const JOB_ID = "123e4567-e89b-42d3-a456-426614174000";
const PROBLEM_ID = "123e4567-e89b-42d3-a456-426614174001";
const SOURCE_SHA = "a".repeat(64);

function stages(evidence: Record<number, Record<string, unknown>> = {}, status = "PASSED") {
  return Array.from({ length: 21 }, (_, i) => ({
    stage_number: i + 1, status, customer_evidence: evidence[i + 1] ?? {},
  }));
}
const GOOD_EVIDENCE = {
  6: { sandbox_started: true, sandbox_image_digest: `sha256:${"b".repeat(64)}` },
  14: { independent_attestation_id: "att-123" },
};

test("product fields fail closed when absent, productUrl derived when present", () => {
  assert.deepEqual(projectStage22ProductFields(null), {
    productId: null, productUrl: null, productStatus: null,
    productAvailability: null, artifactSha256: null, releaseAuthorization: null,
  });
  assert.deepEqual(projectStage22ProductFields({
    product_id: "prod-abc", status: "PASSED", availability: "GENERATED_VERIFIED_LOCAL",
    release_authorization: "NOT_AUTHORIZED", artifact_sha256: "c".repeat(64),
  }), {
    productId: "prod-abc", productUrl: "/products/prod-abc", productStatus: "PASSED",
    productAvailability: "GENERATED_VERIFIED_LOCAL", artifactSha256: "c".repeat(64),
    releaseAuthorization: "NOT_AUTHORIZED",
  });
  // Malformed product id never leaks into a URL.
  assert.equal(projectStage22ProductFields({ product_id: "../etc" }).productId, null);
});

test("eligibility: REVIEW_REQUIRED 21/21 with sandbox receipt + persisted attestation is eligible", () => {
  const result = deriveStage22Eligibility({
    jobStatus: "REVIEW_REQUIRED", stages: stages(GOOD_EVIDENCE),
    attestation: { id: "att-123", verdict: "VERIFIED", source_sha256: SOURCE_SHA },
    sourceSha256: SOURCE_SHA,
  });
  assert.equal(result.eligible, true);
  assert.deepEqual(result.blockers, []);
  assert.equal(result.independentAttestationId, "att-123");
  assert.deepEqual(result.gates, [
    { gateId: "STAGE6_SANDBOX_RECEIPT", status: "PASSED" },
    { gateId: "STAGE14_INDEPENDENT_ATTESTATION", status: "PASSED" },
  ]);
});

test("eligibility SECURITY: bare receipt independent_attestation_id never suffices", () => {
  // GOOD_EVIDENCE stage 14 carries independent_attestation_id "att-123" but
  // no persisted attestation record is supplied: must BLOCK, not fall back.
  const bare = deriveStage22Eligibility({
    jobStatus: "REVIEW_REQUIRED", stages: stages(GOOD_EVIDENCE), sourceSha256: SOURCE_SHA,
  });
  assert.equal(bare.eligible, false);
  assert.equal(bare.independentAttestationId, null);
  assert.ok(bare.blockers.includes("STAGE14_INDEPENDENT_ATTESTATION_MISSING"));
  // Source-binding is mandatory: a VERIFIED record with no job source
  // digest to bind against fails closed.
  const noSource = deriveStage22Eligibility({
    jobStatus: "REVIEW_REQUIRED", stages: stages(GOOD_EVIDENCE),
    attestation: { id: "att-123", verdict: "VERIFIED", source_sha256: SOURCE_SHA },
  });
  assert.equal(noSource.eligible, false);
  assert.equal(noSource.independentAttestationId, null);
  // Malformed source digest, wrong-source record, and non-VERIFIED verdict
  // all fail closed.
  for (const input of [
    { attestation: { id: "att-123", verdict: "VERIFIED", source_sha256: SOURCE_SHA }, sourceSha256: "not-a-digest" },
    { attestation: { id: "att-123", verdict: "VERIFIED", source_sha256: "d".repeat(64) }, sourceSha256: SOURCE_SHA },
    { attestation: { id: "att-123", verdict: "REJECTED", source_sha256: SOURCE_SHA }, sourceSha256: SOURCE_SHA },
    { attestation: { verdict: "VERIFIED", source_sha256: SOURCE_SHA }, sourceSha256: SOURCE_SHA },
  ]) {
    const result = deriveStage22Eligibility({
      jobStatus: "REVIEW_REQUIRED", stages: stages(GOOD_EVIDENCE), ...input,
    });
    assert.equal(result.eligible, false, JSON.stringify(input));
    assert.equal(result.independentAttestationId, null);
  }
});

test("eligibility: legacy prod receipts (sandbox_started=false, no attestation) BLOCK", () => {
  const result = deriveStage22Eligibility({
    jobStatus: "REVIEW_REQUIRED",
    stages: stages({ 6: { sandbox_started: false }, 14: { independent_attestation_present: false } }),
  });
  assert.equal(result.eligible, false);
  assert.ok(result.blockers.includes("STAGE6_SANDBOX_RECEIPT_MISSING"));
  assert.ok(result.blockers.includes("STAGE14_INDEPENDENT_ATTESTATION_MISSING"));
  assert.ok(result.required.some(r => r.includes("sandbox_started=true")));
  assert.ok(result.required.some(r => r.includes("solution_job_verifications")));
  assert.ok(result.gates.every(g => g.status === "BLOCKED"));
});

test("eligibility: blocked job / missing stages BLOCK with exact stages", () => {
  const result = deriveStage22Eligibility({ jobStatus: "BLOCKED", stages: stages(GOOD_EVIDENCE).slice(0, 5) });
  assert.equal(result.eligible, false);
  assert.ok(result.blockers[0].startsWith("JOB_NOT_REVIEW_REQUIRED:BLOCKED"));
  assert.ok(result.blockers.some(b => b.startsWith("STAGES_NOT_21_OF_21_PASSED:6,7")));
});

test("blocked product id is deterministic per job/source (idempotent retry)", () => {
  assert.equal(stage22BlockedProductId(JOB_ID, SOURCE_SHA), stage22BlockedProductId(JOB_ID, SOURCE_SHA));
  assert.notEqual(stage22BlockedProductId(JOB_ID, SOURCE_SHA), stage22BlockedProductId(JOB_ID, "d".repeat(64)));
});

// --- Fake tenant-scoped SQL: rows keyed by tenant, honoring the tenant param.
function fakeSql(rows: Array<Record<string, unknown>>) {
  const calls: Array<{ text: string; values: unknown[] }> = [];
  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = { text: strings.join("?"), values };
    calls.push(query);
    const promise = Promise.resolve([]) as Promise<unknown[]> & { __query?: typeof query };
    promise.__query = query;
    return promise;
  }) as unknown as Stage22Sql & { transaction: (qs: unknown[]) => Promise<unknown[]> };
  sql.transaction = async (queries: unknown[]) => {
    const op = (queries[1] as { __query: { text: string; values: unknown[] } }).__query;
    if (op.text.includes("INSERT INTO solvex_enterprise.stage22_products")) {
      assert.ok(op.text.includes("ON CONFLICT (tenant_id, solution_job_id, source_sha256)"),
        "blocked record must upsert on the idempotency key");
      const [tenantId, jobId, problemId, productId] = [op.values[7], op.values[8], op.values[9], op.values[10]];
      return [[], [{
        product_id: productId, solution_job_id: jobId, problem_id: problemId,
        product_type: "undetermined", status: "BLOCKED", availability: "NOT_AVAILABLE",
        release_authorization: "NOT_AUTHORIZED", source_sha256: SOURCE_SHA,
        artifact_sha256: null, bundle_sha256: null, object_key: null, size_bytes: null,
        manifest: {}, provenance: {}, sbom: {}, independent_verification: {},
        functional_tests: [], security_tests: [], failure_reason: "blocked", created_at: "2027-01-01",
        tenant_id: tenantId,
      }]];
    }
    // SELECT: tenant is first bound value; only that tenant's rows are visible.
    const tenantId = op.values[0];
    const visible = rows.filter(row => row.tenant_id === tenantId);
    const byProduct = op.text.includes("product_id =");
    const wanted = op.values[1];
    return [[], visible.filter(row => byProduct ? row.product_id === wanted : row.solution_job_id === wanted)];
  };
  return { sql, calls };
}

const RECORD = {
  tenant_id: "tenant-a", product_id: "prod-abc", solution_job_id: JOB_ID, problem_id: PROBLEM_ID,
  product_type: "web_app", status: "PASSED", availability: "GENERATED_VERIFIED_LOCAL",
  release_authorization: "NOT_AUTHORIZED", source_sha256: SOURCE_SHA,
  artifact_sha256: "c".repeat(64), bundle_sha256: "e".repeat(64),
  object_key: "tenant-x/jobs/y/artifacts/z", size_bytes: 10, manifest: {}, provenance: {},
  sbom: {}, independent_verification: {}, functional_tests: [], security_tests: [],
  failure_reason: null, created_at: "2027-01-01",
};

test("tenant-scoped lookup: owner sees product, cross-tenant sees null", async () => {
  const { sql } = fakeSql([RECORD]);
  assert.equal((await getStage22Product({ tenantId: "tenant-a" }, "prod-abc", { sql }))?.product_id, "prod-abc");
  assert.equal(await getStage22Product({ tenantId: "tenant-b" }, "prod-abc", { sql }), null);
  assert.equal((await getStage22ProductForJob({ tenantId: "tenant-a" }, JOB_ID, { sql }))?.product_id, "prod-abc");
  assert.equal(await getStage22ProductForJob({ tenantId: "tenant-b" }, JOB_ID, { sql }), null);
  assert.deepEqual(projectStage22ProductFields(
    await getStage22ProductForJob({ tenantId: "tenant-b" }, JOB_ID, { sql }),
  ).productId, null);
});

test("recordStage22Blocked upserts a deterministic BLOCKED row", async () => {
  const { sql } = fakeSql([]);
  const record = await recordStage22Blocked({
    tenantId: "tenant-a", jobId: JOB_ID, problemId: PROBLEM_ID, sourceSha256: SOURCE_SHA,
    reason: "Stage 22 blocked: STAGE6_SANDBOX_RECEIPT_MISSING",
    blockers: ["STAGE6_SANDBOX_RECEIPT_MISSING"], scope: "runtime", sql,
  });
  assert.equal(record.status, "BLOCKED");
  assert.equal(record.product_id, stage22BlockedProductId(JOB_ID, SOURCE_SHA));
  assert.equal(projectStage22ProductFields(record).productUrl, `/products/${record.product_id}`);
});

// --- Artifact readback verification with a mocked store.
function bundleWithManifest(artifactSha256: string): Buffer {
  return zipStore([
    { path: "manifest.json", bytes: Buffer.from(JSON.stringify({ artifactSha256 })) },
    { path: "index.html", bytes: Buffer.from("<h1>hi</h1>") },
  ]);
}

test("verify readback MATCH: real bytes hash equals DB bundle + manifest digests", async () => {
  const bytes = bundleWithManifest("c".repeat(64));
  const store = {
    async get(input: { tenantId: string; objectKey: string; expectedSha256: string }) {
      assert.equal(input.tenantId, "tenant-a");
      if (sha(bytes) !== input.expectedSha256) throw new Error("Artifact size or SHA-256 integrity check failed.");
      return bytes;
    },
  };
  const result = await verifyStage22ArtifactReadback({
    tenantId: "tenant-a",
    record: { ...RECORD, bundle_sha256: sha(bytes) },
    store,
  });
  assert.equal(result.status, "MATCH");
  assert.equal(result.actualBundleSha256, sha(bytes));
  assert.equal(result.actualArtifactSha256, "c".repeat(64));
});

test("verify readback MISMATCH: stored bytes diverge from DB digest", async () => {
  const bytes = bundleWithManifest("c".repeat(64));
  const store = {
    async get(input: { expectedSha256: string }) {
      if (sha(bytes) !== input.expectedSha256) throw new Error("Artifact size or SHA-256 integrity check failed.");
      return bytes;
    },
  };
  const result = await verifyStage22ArtifactReadback({
    tenantId: "tenant-a", record: { ...RECORD, bundle_sha256: "f".repeat(64) }, store,
  });
  assert.equal(result.status, "MISMATCH");
  assert.equal(result.reason, "STORED_BUNDLE_SHA256_MISMATCH");
});

test("verify readback MISMATCH: manifest inside bundle disagrees with DB", async () => {
  const bytes = bundleWithManifest("9".repeat(64));
  const store = { async get() { return bytes; } };
  const result = await verifyStage22ArtifactReadback({
    tenantId: "tenant-a", record: { ...RECORD, bundle_sha256: sha(bytes) }, store,
  });
  assert.equal(result.status, "MISMATCH");
  assert.equal(result.reason, "BUNDLE_MANIFEST_ARTIFACT_SHA256_MISMATCH");
});

test("verify readback BLOCKED: absent, not passed, store down, cross-tenant key", async () => {
  const down = { async get(): Promise<Buffer> { throw new Error("Artifact object read failed with HTTP 503."); } };
  assert.equal((await verifyStage22ArtifactReadback({ tenantId: "t", record: null, store: down })).status, "BLOCKED");
  assert.equal((await verifyStage22ArtifactReadback({
    tenantId: "t", record: { ...RECORD, status: "BLOCKED" }, store: down,
  })).reason, "PRODUCT_NOT_PASSED:BLOCKED");
  assert.equal((await verifyStage22ArtifactReadback({
    tenantId: "tenant-a", record: RECORD, store: down,
  })).reason, "ARTIFACT_STORE_READ_BLOCKED");
  const crossTenant = {
    async get(): Promise<Buffer> {
      throw new Error("Artifact key is outside the authenticated tenant namespace.");
    },
  };
  assert.equal((await verifyStage22ArtifactReadback({
    tenantId: "tenant-b", record: RECORD, store: crossTenant,
  })).reason, "ARTIFACT_KEY_OUTSIDE_TENANT_NAMESPACE");
});

test("regression: Stage 22 builder is invoked from both completion paths", () => {
  const worker = readFileSync(new URL("./worker.ts", import.meta.url), "utf8");
  const workerCalls = worker.match(/ensureStage22ForCompletedJob\(dispatch/g) ?? [];
  const remoteCalls = worker.match(/ensureStage22ForCompletedJob\(completedDispatch/g) ?? [];
  assert.equal(workerCalls.length, 0, "isolated worker must not write Stage 22 with its restricted database role");
  assert.equal(remoteCalls.length, 1, "runtime remote completion must invoke Stage 22 under the active lease");
  assert.ok(worker.includes("ensureStage22ForVerifiedJob"), "runtime reconciliation must handle terminal jobs");
  assert.ok(worker.includes("runStage22ForJobContext(context"), "runtime ensure must reach the Stage 22 builder");
  const http = readFileSync(new URL("./http.ts", import.meta.url), "utf8");
  assert.ok(http.includes('"/products/:productId/verify-artifact"'));
});

test("worker Stage 22 writes reject a missing lease fence before touching the database", async () => {
  await assert.rejects(recordStage22Blocked({
    tenantId: "tenant-a", jobId: JOB_ID, problemId: PROBLEM_ID,
    sourceSha256: SOURCE_SHA, reason: "must fail closed", scope: "worker",
  }), /valid lease owner and fencing token/);
});
