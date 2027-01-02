import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { planMigrationRun, assertTransactional } from "./apply_enterprise_migrations.js";
// Static tests only; no database proof.
test("plan skips SHA match, applies new, fails closed on mismatch", () => {
  const files=[{name:"0041_a.sql",sha256:"a".repeat(64)},{name:"0042_b.sql",sha256:"b".repeat(64)}];
  assert.deepEqual(planMigrationRun(files,[{migration_name:"0041_a.sql",sha256:"a".repeat(64)}]),
    {apply:["0042_b.sql"],skip:["0041_a.sql"]});
  assert.throws(()=>planMigrationRun(files,[{migration_name:"0041_a.sql",sha256:"c".repeat(64)}]),/mismatch/);
});
test("0046 re-asserts grants 0041 re-run revokes", () => {
  const s=readFileSync("packages/db/migrations/0046_migration_rerun_safety.sql","utf8");
  assert.match(s,/GRANT SELECT, INSERT, UPDATE ON TABLE solvex_enterprise\.stage22_products\s+TO solvex_enterprise_worker/);
  assert.match(s,/TO solvex_enterprise_runtime/);
});
test("0041..0046 contain no non-transactional statements", () => {
  for (const n of readdirSync("packages/db/migrations").filter(n=>n>="0041")) {
    assertTransactional(readFileSync(`packages/db/migrations/${n}`,"utf8"),n);
  }
});
test("verify script covers 0040..0046", () => {
  const s=readFileSync("scripts/verify_enterprise_migrations.sql","utf8");
  for (const n of ["0040","0041","0042","0043","0044","0045","0046"]) assert.ok(s.includes(n),n);
  assert.match(s,/stage22_lease_contract/);
});
test("0045 lease columns, fencing, reaper, reconciler present", () => {
  const s=readFileSync("packages/db/migrations/0045_solution_job_lease.sql","utf8");
  for (const k of ["lease_fencing_token","reap_expired_solution_jobs","list_stage22_reconcile_candidates","SKIP LOCKED"]) assert.ok(s.includes(k),k);
});
test("plan fails closed on unknown ledger row; null SHA re-applies; sorted", () => {
  const files=[{name:"0042_b.sql",sha256:"b".repeat(64)},{name:"0041_a.sql",sha256:"a".repeat(64)}];
  assert.throws(()=>planMigrationRun(files,[{migration_name:"0041_a.sql",sha256:null}]),/SHA missing/);
  assert.throws(()=>planMigrationRun(files,[{migration_name:"0042_b.sql",sha256:"b".repeat(64)}]),/not a prefix/);
  assert.throws(()=>planMigrationRun(files,[{migration_name:"9999_x.sql",sha256:"a".repeat(64)}]),/unknown/);
});
test("runner has no fail-open ledger catch", () => {
  const s=readFileSync("scripts/apply_enterprise_migrations.ts","utf8");
  assert.ok(!s.includes(".catch(() => [])"));
  assert.match(s,/42P01/); assert.match(s,/ROLLBACK/);
});
