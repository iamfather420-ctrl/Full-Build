import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("execute path accepts enterprise sandbox policy when guest policy env is absent", () => {
  const src = readFileSync(new URL("./guest-test-runner.ts", import.meta.url), "utf8");
  assert.match(
    src,
    /runnerPolicySha256\s*=\s*\(process\.env\.SOLVEX_GUEST_SANDBOX_POLICY_SHA256\?\.trim\(\)\s*\|\|\s*required\("SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256"\)\)/,
  );
  assert.match(src, /SOLVEX_GUEST_RUNNER_ISSUER\?\.trim\(\)\s*\|\|\s*required\("SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER"\)/);
  assert.match(src, /SOLVEX_GUEST_RUNNER_PUBLIC_KEYS\?\.trim\(\)\s*\|\|\s*required\("SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS"\)/);
});
