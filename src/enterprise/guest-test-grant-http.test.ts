import assert from "node:assert/strict";
import test from "node:test";
import { issueCustomerGuestTestGrantHttp } from "./guest-test-grant-http.js";

function withEnv(env: Record<string, string | undefined>, fn: () => Promise<void>) {
  const prev = new Map<string, string | undefined>();
  for (const [k, v] of Object.entries(env)) {
    prev.set(k, process.env[k]);
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return fn().finally(() => {
    for (const [k, v] of prev) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

test("grant http path returns 503 with diagnostic reason when execution flag is off", async () => {
  await withEnv({ SOLVEX_GUEST_EXECUTION_ENABLED: "false", SOLVEX_GUEST_RUNNER_URL: "https://runner.example" }, async () => {
    const result = await issueCustomerGuestTestGrantHttp(
      { tenantId: "tenant:test", userId: "user-1" },
      "00000000-0000-4000-8000-000000000001",
      async () => { throw new Error("must not fetch"); },
    );
    assert.equal(result.status, 503);
    assert.equal(result.body.state, "CUSTOMER_GUEST_TEST_GRANT_UNAVAILABLE");
    assert.match(String(result.body.reason), /SOLVEX_GUEST_EXECUTION_ENABLED_NOT_TRUE/);
    assert.ok(!/BEGIN|PRIVATE KEY|token=/i.test(String(result.body.reason)));
  });
});

test("grant http path returns 503 with missing codes when runner health reports them", async () => {
  await withEnv({ SOLVEX_GUEST_EXECUTION_ENABLED: "true", SOLVEX_GUEST_RUNNER_URL: "https://runner.example" }, async () => {
    const result = await issueCustomerGuestTestGrantHttp(
      { tenantId: "tenant:test", userId: "user-1" },
      "00000000-0000-4000-8000-000000000001",
      async () => new Response(JSON.stringify({
        status: "blocked",
        readiness: "NOT_EXECUTION_VERIFIED",
        executionProbe: "BLOCKED",
        missing: ["DOCKER_MTLS_OR_DEDICATED_ENGINE_ID_INVALID"],
      }), { status: 503 }),
    );
    assert.equal(result.status, 503);
    assert.match(String(result.body.reason), /GUEST_RUNNER_HEALTHZ_HTTP_503/);
    assert.match(String(result.body.reason), /DOCKER_MTLS_OR_DEDICATED_ENGINE_ID_INVALID/);
  });
});
