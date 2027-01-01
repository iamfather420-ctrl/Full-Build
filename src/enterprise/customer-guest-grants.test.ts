import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  isCustomerGuestGrantAuthorizer,
  validateCustomerGuestGrantInput,
} from "./customer-guest-grants.js";

test("customer grant input accepts only job-bound bounded fields", () => {
  const value = validateCustomerGuestGrantInput({
    solutionJobId: "11111111-1111-4111-8111-111111111111",
    maxRuns: 5,
    expiresInSeconds: 600,
  });
  assert.deepEqual(value, {
    solutionJobId: "11111111-1111-4111-8111-111111111111",
    maxRuns: 5,
    expiresInSeconds: 600,
  });
  assert.throws(() => validateCustomerGuestGrantInput({
    solutionJobId: value.solutionJobId,
    artifactSha256: "a".repeat(64),
  }), /unsupported fields/);
  assert.throws(() => validateCustomerGuestGrantInput({ solutionJobId: value.solutionJobId, maxRuns: 21 }), /maxRuns/);
  assert.throws(() => validateCustomerGuestGrantInput({ solutionJobId: value.solutionJobId, expiresInSeconds: 59 }), /expiresInSeconds/);
});

test("grant authority is limited to verified tenant owner/admin or persisted job/problem owner", () => {
  const tenant = { tenantId: "tenant:a", userId: "user:a", role: "CUSTOMER" };
  assert.equal(isCustomerGuestGrantAuthorizer(tenant, { created_by: "user:a", submitted_by: "user:b" }), true);
  assert.equal(isCustomerGuestGrantAuthorizer(tenant, { created_by: "user:b", submitted_by: "user:a" }), true);
  assert.equal(isCustomerGuestGrantAuthorizer(tenant, { created_by: "user:b", submitted_by: "user:b" }), false);
  assert.equal(isCustomerGuestGrantAuthorizer({ ...tenant, role: "ADMIN" }, { created_by: "user:b", submitted_by: "user:b" }), true);
  assert.equal(isCustomerGuestGrantAuthorizer({ ...tenant, role: "OWNER" }, { created_by: "user:b", submitted_by: "user:b" }), true);
});

test("migration contains forced tenant RLS, atomic capability functions, and no execution enablement", async () => {
  const migration = await readFile(new URL("../../packages/db/migrations/0017_customer_job_bound_guest_grants.sql", import.meta.url), "utf8");
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /FORCE ROW LEVEL SECURITY/);
  assert.match(migration, /redeem_customer_guest_test_grant/);
  assert.match(migration, /reserve_customer_guest_test_run/);
  assert.match(migration, /record_customer_guest_stage4_receipt/);
  assert.match(migration, /solution_job_artifacts_tenant_job_id_unique/);
  assert.doesNotMatch(migration, /SOLVEX_GUEST_EXECUTION_ENABLED\s*=\s*'true'/);
});

test("customer Stage 4 remains separate from verification and release", async () => {
  const route = await readFile(new URL("../../artifacts/api-server/src/routes/guest-preview.ts", import.meta.url), "utf8");
  assert.match(route, /CUSTOMER_GUEST_STAGE4_COMPLETE/);
  assert.match(route, /independentVerification: "NOT_PERFORMED"/);
  assert.match(route, /releaseAuthorized: false/);
  assert.match(route, /marketplaceAuthorized: false/);
  assert.match(route, /record_customer_guest_stage4_receipt/);
  assert.doesNotMatch(route, /req\.body\.artifactSha256/);
  assert.doesNotMatch(route, /req\.body\.artifactObjectKey/);
});

test("Stage 5 source bundle requires persisted successful customer Stage 4 receipt when a grant exists", async () => {
  const source = await readFile(new URL("./solution-jobs.ts", import.meta.url), "utf8");
  assert.match(source, /customer_guest_stage4_required/);
  assert.match(source, /guest_stage4_receipt_sha256/);
  assert.match(source, /persisted successful Stage 4 receipt/);
  assert.match(source, /stage4_guest_receipt/);
});
