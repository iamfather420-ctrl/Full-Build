import { readFile } from "node:fs/promises";

const proofPath = new URL("../artifacts/independent-verification/neon-tenant-isolation-proof-2026-12-03.json", import.meta.url);
const proof = JSON.parse(await readFile(proofPath, "utf8"));
const check = (condition, message) => { if (!condition) throw new Error("NEON_PROOF_RECORD_INVALID: " + message); };

check(proof.schema === "solvex.neon-tenant-isolation-proof.v1", "schema");
check(proof.scope === "DISPOSABLE_SANDBOX_BRANCH_ONLY", "scope");
check(proof.migrations?.length === 6, "all six enterprise migrations");
check(proof.migrations.every(item => item.status === "APPLIED" && Number.isInteger(item.statements)), "migration execution receipts");
check(proof.migrationVerification?.result === "ENTERPRISE_MIGRATIONS_VERIFIED", "migration verifier result");
check(proof.migrationVerification.forcedRlsTables === 9, "nine forced-RLS tables");
check(proof.roles?.length === 4 && proof.roles.every(role =>
  role.login && !role.superuser && !role.bypassRls && !role.createRole && !role.createDb && !role.roleMembership
), "least-privilege role inventory");
check(proof.signedTenantIsolation?.result === "SIGNED_TENANT_ISOLATION_PASS", "signed tenant-isolation result");
check(proof.signedTenantIsolation.executedAs === "solvex_ci_isolation", "direct restricted test role");
check(proof.signedTenantIsolation.forcedRlsTables === 9 && proof.signedTenantIsolation.checks.length >= 9, "nine-table proof coverage");
check(proof.cleanup?.status === "PASS" && proof.cleanup.leftoverRowsByTable === 0 && proof.cleanup.tables.length === 9, "fixture cleanup");
check(proof.signing === "UNSIGNED_TEST_EXECUTION_RECORD; no production signing key used", "no false signing claim");

console.log(JSON.stringify({
  proof_record: "PASS",
  migration_verification: proof.migrationVerification.result,
  tenant_isolation: proof.signedTenantIsolation.result,
  forced_rls_tables: proof.signedTenantIsolation.forcedRlsTables,
  cleanup: "PASS",
  limitation: "This validates the committed execution record; it does not rerun Neon or independently verify customer-specific B2B facts."
}, null, 2));
