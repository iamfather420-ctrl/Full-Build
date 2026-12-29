import assert from "node:assert/strict";
import test from "node:test";
import { probeGuestRunnerExecutionReadiness } from "./guest-runner-readiness.js";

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

test("probe fails closed when guest execution is not enabled", async () => {
  await withEnv({ SOLVEX_GUEST_EXECUTION_ENABLED: "false", SOLVEX_GUEST_RUNNER_URL: "https://runner.example" }, async () => {
    const probe = await probeGuestRunnerExecutionReadiness(async () => {
      throw new Error("should not fetch");
    });
    assert.equal(probe.verified, false);
    assert.equal(probe.reason, "SOLVEX_GUEST_EXECUTION_ENABLED_NOT_TRUE");
  });
});

test("probe fails closed when runner URL is missing", async () => {
  await withEnv({ SOLVEX_GUEST_EXECUTION_ENABLED: "true", SOLVEX_GUEST_RUNNER_URL: undefined }, async () => {
    const probe = await probeGuestRunnerExecutionReadiness(async () => {
      throw new Error("should not fetch");
    });
    assert.equal(probe.verified, false);
    assert.equal(probe.reason, "SOLVEX_GUEST_RUNNER_URL_NOT_CONFIGURED");
  });
});

test("probe requires EXECUTION_VERIFIED health payload with empty missing list", async () => {
  await withEnv({ SOLVEX_GUEST_EXECUTION_ENABLED: "true", SOLVEX_GUEST_RUNNER_URL: "https://runner.example" }, async () => {
    const blocked = await probeGuestRunnerExecutionReadiness(async () =>
      new Response(JSON.stringify({
        status: "blocked",
        readiness: "NOT_EXECUTION_VERIFIED",
        executionProbe: "BLOCKED",
        missing: ["DOCKER_MTLS_OR_DEDICATED_ENGINE_ID_INVALID"],
      }), { status: 503 }),
    );
    assert.equal(blocked.verified, false);
    assert.equal(blocked.reason, "GUEST_RUNNER_HEALTHZ_HTTP_503");
    assert.deepEqual(blocked.missing, ["DOCKER_MTLS_OR_DEDICATED_ENGINE_ID_INVALID"]);

    const verified = await probeGuestRunnerExecutionReadiness(async () =>
      new Response(JSON.stringify({
        status: "execution_verified",
        readiness: "EXECUTION_VERIFIED",
        executionProbe: "PASS",
        missing: [],
      }), { status: 200 }),
    );
    assert.equal(verified.verified, true);
    assert.equal(verified.reason, "EXECUTION_VERIFIED");
  });
});

test("probe reports unreachable runner without throwing", async () => {
  await withEnv({ SOLVEX_GUEST_EXECUTION_ENABLED: "true", SOLVEX_GUEST_RUNNER_URL: "https://runner.example" }, async () => {
    const probe = await probeGuestRunnerExecutionReadiness(async () => {
      throw new TypeError("fetch failed");
    });
    assert.equal(probe.verified, false);
    assert.equal(probe.reason, "GUEST_RUNNER_HEALTHZ_UNREACHABLE");
  });
});
