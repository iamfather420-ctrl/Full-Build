import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { authorizeEnterpriseWorker, enterpriseWorkerConfigured, workerAuthorityBodyRejected } from "./worker";

test("worker authentication fails closed without a configured key", () => {
  const previous = process.env.SOLVEX_ENTERPRISE_WORKER_KEY;
  delete process.env.SOLVEX_ENTERPRISE_WORKER_KEY;
  try {
    assert.equal(authorizeEnterpriseWorker("x".repeat(32)), false);
    assert.equal(authorizeEnterpriseWorker(undefined), false);
  } finally {
    if (previous === undefined) delete process.env.SOLVEX_ENTERPRISE_WORKER_KEY;
    else process.env.SOLVEX_ENTERPRISE_WORKER_KEY = previous;
  }
});

test("worker authentication rejects a different key of the same length", () => {
  const previous = process.env.SOLVEX_ENTERPRISE_WORKER_KEY;
  process.env.SOLVEX_ENTERPRISE_WORKER_KEY = "a".repeat(32);
  try {
    assert.equal(authorizeEnterpriseWorker("b".repeat(32)), false);
    assert.equal(authorizeEnterpriseWorker("a".repeat(32)), true);
    assert.equal(authorizeEnterpriseWorker("a".repeat(31)), false);
  } finally {
    if (previous === undefined) delete process.env.SOLVEX_ENTERPRISE_WORKER_KEY;
    else process.env.SOLVEX_ENTERPRISE_WORKER_KEY = previous;
  }
});

test("worker profile is unconfigured until id, digest, source pin, and key are all set", () => {
  const keys = [
    "SOLVEX_ENTERPRISE_WORKER_KEY",
    "SOLVEX_ENTERPRISE_WORKER_ID",
    "SOLVEX_ENTERPRISE_WORKER_IMAGE",
    "SOLVEX_ENTERPRISE_WORKER_SOURCE_SHA256",
  ] as const;
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  try {
    assert.equal(enterpriseWorkerConfigured(), false);
    process.env.SOLVEX_ENTERPRISE_WORKER_KEY = "c".repeat(32);
    process.env.SOLVEX_ENTERPRISE_WORKER_ID = "enterprise-worker";
    process.env.SOLVEX_ENTERPRISE_WORKER_IMAGE = `solvex-enterprise@sha256:${"ab".repeat(32)}`;
    process.env.SOLVEX_ENTERPRISE_WORKER_SOURCE_SHA256 = "cd".repeat(32);
    assert.equal(enterpriseWorkerConfigured(), true);
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});

test("worker requests cannot supply tenant, role, or image authority", () => {
  assert.equal(workerAuthorityBodyRejected({}), false);
  assert.equal(workerAuthorityBodyRejected(undefined), false);
  assert.equal(workerAuthorityBodyRejected({ tenant_id: "other-tenant" }), true);
  assert.equal(workerAuthorityBodyRejected({ imageDigest: "image" }), true);
  assert.equal(workerAuthorityBodyRejected([]), true);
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
