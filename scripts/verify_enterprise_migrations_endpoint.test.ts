import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const authSource = readFileSync(new URL("../src/auth/neonAuthClient.ts", import.meta.url), "utf8");
const scriptSource = readFileSync(new URL("./verify_enterprise_migrations.sh", import.meta.url), "utf8");
const authEndpoint = authSource.match(/https:\/\/(ep-[a-z0-9-]+)\.neonauth\./)?.[1];

test("enterprise migrations refuse the public Neon Auth endpoint even if its pooler label is pinned", () => {
  assert.equal(authEndpoint, "ep-silent-mode-b4j1qb27");
  assert.match(scriptSource, /public_auth_fallback_endpoint_id="ep-silent-mode-b4j1qb27"/);
  const result = spawnSync("bash", ["scripts/verify_enterprise_migrations.sh"], {
    cwd: root,
    encoding: "utf8",
    timeout: 3000,
    env: {
      PATH: process.env.PATH,
      SOLVEX_NEON_ISOLATION_MIGRATION_DATABASE_URL: `postgresql://migration_owner:not-a-real-secret@${authEndpoint}-pooler.c-6.us-east-2.aws.neon.tech/neondb`,
      SOLVEX_NEON_ISOLATION_MIGRATION_ENDPOINT_ID: `${authEndpoint}-pooler`,
      SOLVEX_NEON_ISOLATION_TEST_CONFIRM: "DISPOSABLE_NEON_BRANCH_ONLY",
    },
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  assert.equal(result.status, 2);
  assert.match(output, /public Neon Auth fallback branch/);
  assert.match(output, /Enterprise migrations were not applied/);
  assert.equal(output.includes("not-a-real-secret"), false);
  assert.equal(output.includes("postgresql://"), false);
  assert.equal(output.includes("psql:"), false);
});
