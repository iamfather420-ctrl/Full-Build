import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = process.cwd();
const authSource = readFileSync("src/auth/neonAuthClient.ts", "utf8");
const scriptSource = readFileSync("scripts/verify_enterprise_migrations.sh", "utf8");
const authEndpoint = authSource.match(/https:\/\/(ep-[a-z0-9-]+)\.neonauth\./)?.[1];

test("enterprise migrations refuse the public Neon Auth endpoint even when its pooler URL is pinned", () => {
  assert.ok(authEndpoint, "public Neon Auth endpoint must be discoverable from the auth client");
  assert.match(scriptSource, new RegExp('public_auth_fallback_endpoint_id="' + authEndpoint + '"'));
  const result = spawnSync("bash", ["scripts/verify_enterprise_migrations.sh"], {
    cwd: root, encoding: "utf8", timeout: 3000,
    env: { PATH: process.env.PATH,
      SOLVEX_NEON_ISOLATION_MIGRATION_DATABASE_URL: "postgresql://migration_owner:not-a-real-secret@" + authEndpoint + "-pooler.c-6.us-east-2.aws.neon.tech/neondb",
      SOLVEX_NEON_ISOLATION_MIGRATION_ENDPOINT_ID: authEndpoint,
      SOLVEX_NEON_ISOLATION_TEST_CONFIRM: "DISPOSABLE_NEON_BRANCH_ONLY" },
  });
  const output = (result.stdout ?? "") + (result.stderr ?? "");
  assert.equal(result.status, 2);
  assert.match(output, /public Neon Auth fallback branch/);
  assert.match(output, /Enterprise migrations were not applied/);
  assert.equal(output.includes("not-a-real-secret"), false);
  assert.equal(output.includes("postgresql://"), false);
  assert.equal(output.includes("psql:"), false);
});

test("enterprise migrations use the direct Neon host so the session advisory lock stays held", () => {
  assert.match(scriptSource, /direct_url="\$\{SOLVEX_NEON_ISOLATION_MIGRATION_DATABASE_URL\/-pooler\.\/\.\}"/);
  assert.match(scriptSource, /psql "\$direct_url"/);
  assert.doesNotMatch(scriptSource, /psql "\$SOLVEX_NEON_ISOLATION_MIGRATION_DATABASE_URL"/);
  const sql = readFileSync("scripts/verify_enterprise_migrations.sql", "utf8");
  assert.match(sql, /SELECT pg_advisory_lock\(74102026, 1\);/);
  assert.match(sql, /SELECT pg_advisory_unlock\(74102026, 1\);/);
});

test("endpoint attestation reports only the parsed endpoint and never connects", () => {
  assert.ok(authEndpoint);
  const result = spawnSync("bash", ["scripts/verify_enterprise_migrations.sh", "--attest-endpoint-only"], {
    cwd: root, encoding: "utf8", timeout: 3000,
    env: { PATH: process.env.PATH,
      SOLVEX_NEON_ISOLATION_MIGRATION_DATABASE_URL: "postgresql://migration_owner:not-a-real-secret@" + authEndpoint + "-pooler.c-6.us-east-2.aws.neon.tech/neondb",
      SOLVEX_NEON_ISOLATION_MIGRATION_ENDPOINT_ID: authEndpoint },
  });
  const output = (result.stdout ?? "") + (result.stderr ?? "");
  assert.equal(result.status, 0);
  assert.match(output, /migration_endpoint_is_public_auth_fallback=yes/);
  assert.equal(output.includes("not-a-real-secret"), false);
  assert.equal(output.includes("postgresql://"), false);
  assert.equal(output.includes("psql:"), false);
});
