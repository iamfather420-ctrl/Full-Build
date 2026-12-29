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

function mockResponse(body: unknown, status: number) {
  return async () => new Response(JSON.stringify(body), { status });
}

test("probe fails closed when guest execution is not enabled", async () => {
  await withEnv({ SOLVEX_GUEST_EXECUTION_ENABLED: "false", SOLVEX_GUEST_RUNNER_URL: "https://runner.example" }, async () => {
    const probe = await probeGuestRunnerExecutionReadiness(async () => {
      throw new Error("should not fetch");
    });
    assert.equal(probe.verified, false);
    assert.equal(probe.reason, "SOLVEX_GUEST_EXECUTION_ENABLED_NOT_TRUE");
    assert.equal(probe.missing.length, 0);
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

test("probe fails closed on invalid runner URL", async () => {
  await withEnv({ SOLVEX_GUEST_EXECUTION_ENABLED: "true", SOLVEX_GUEST_RUNNER_URL: "not a url" }, async () => {
    const probe = await probeGuestRunnerExecutionReadiness(async () => {
      throw new Error("should not fetch");
    });
    assert.equal(probe.verified, false);
    assert.equal(probe.reason, "SOLVEX_GUEST_RUNNER_URL_INVALID");
  });
});

test("probe fails closed on unsupported URL scheme", async () => {
  await withEnv({ SOLVEX_GUEST_EXECUTION_ENABLED: "true", SOLVEX_GUEST_RUNNER_URL: "file:///tmp/runner" }, async () => {
    const probe = await probeGuestRunnerExecutionReadiness(async () => {
      throw new Error("should not fetch");
    });
    assert.equal(probe.verified, false);
    assert.equal(probe.reason, "SOLVEX_GUEST_RUNNER_URL_SCHEME_UNSUPPORTED");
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

test("probe fails on HTTP 503 from runner and surfaces missing codes", async () => {
  await withEnv({ SOLVEX_GUEST_EXECUTION_ENABLED: "true", SOLVEX_GUEST_RUNNER_URL: "https://runner.example" }, async () => {
    const probe = await probeGuestRunnerExecutionReadiness(mockResponse({
      status: "blocked",
      readiness: "NOT_EXECUTION_VERIFIED",
      executionProbe: "BLOCKED",
      missing: ["DOCKER_MTLS_OR_DEDICATED_ENGINE_ID_INVALID"],
    }, 503));
    assert.equal(probe.verified, false);
    assert.equal(probe.reason, "GUEST_RUNNER_HEALTHZ_HTTP_503");
    assert.deepEqual(probe.missing, ["DOCKER_MTLS_OR_DEDICATED_ENGINE_ID_INVALID"]);
  });
});

test("probe fails on malformed health response", async () => {
  await withEnv({ SOLVEX_GUEST_EXECUTION_ENABLED: "true", SOLVEX_GUEST_RUNNER_URL: "https://runner.example" }, async () => {
    const probe = await probeGuestRunnerExecutionReadiness(async () =>
      new Response("not-json", { status: 200 }),
    );
    assert.equal(probe.verified, false);
    assert.equal(probe.reason, "GUEST_RUNNER_STATUS_NOT_EXECUTION_VERIFIED");
  });
});

test("probe fails on incorrect status field", async () => {
  await withEnv({ SOLVEX_GUEST_EXECUTION_ENABLED: "true", SOLVEX_GUEST_RUNNER_URL: "https://runner.example" }, async () => {
    const probe = await probeGuestRunnerExecutionReadiness(mockResponse({
      status: "ok",
      readiness: "EXECUTION_VERIFIED",
      executionProbe: "PASS",
      missing: [],
    }, 200));
    assert.equal(probe.verified, false);
    assert.equal(probe.reason, "GUEST_RUNNER_STATUS_NOT_EXECUTION_VERIFIED");
  });
});

test("probe fails on incorrect readiness value", async () => {
  await withEnv({ SOLVEX_GUEST_EXECUTION_ENABLED: "true", SOLVEX_GUEST_RUNNER_URL: "https://runner.example" }, async () => {
    const probe = await probeGuestRunnerExecutionReadiness(mockResponse({
      status: "execution_verified",
      readiness: "DEGRADED",
      executionProbe: "PASS",
      missing: [],
    }, 200));
    assert.equal(probe.verified, false);
    assert.equal(probe.reason, "GUEST_RUNNER_READINESS_NOT_EXECUTION_VERIFIED");
  });
});

test("probe fails when executionProbe is not PASS", async () => {
  await withEnv({ SOLVEX_GUEST_EXECUTION_ENABLED: "true", SOLVEX_GUEST_RUNNER_URL: "https://runner.example" }, async () => {
    const probe = await probeGuestRunnerExecutionReadiness(mockResponse({
      status: "execution_verified",
      readiness: "EXECUTION_VERIFIED",
      executionProbe: "BLOCKED",
      missing: [],
    }, 200));
    assert.equal(probe.verified, false);
    assert.equal(probe.reason, "GUEST_RUNNER_EXECUTION_PROBE_NOT_PASS");
  });
});

test("probe fails when missing configuration entries are reported", async () => {
  await withEnv({ SOLVEX_GUEST_EXECUTION_ENABLED: "true", SOLVEX_GUEST_RUNNER_URL: "https://runner.example" }, async () => {
    const probe = await probeGuestRunnerExecutionReadiness(mockResponse({
      status: "execution_verified",
      readiness: "EXECUTION_VERIFIED",
      executionProbe: "PASS",
      missing: ["SOLVEX_GUEST_SANDBOX_IMAGE", "CERTIFICATE_EXPIRED"],
    }, 200));
    assert.equal(probe.verified, false);
    assert.equal(probe.reason, "GUEST_RUNNER_REPORTS_MISSING_CONFIG");
    assert.deepEqual(probe.missing, ["SOLVEX_GUEST_SANDBOX_IMAGE", "CERTIFICATE_EXPIRED"]);
  });
});

test("probe sanitizes non-string missing entries and bounds list length", async () => {
  await withEnv({ SOLVEX_GUEST_EXECUTION_ENABLED: "true", SOLVEX_GUEST_RUNNER_URL: "https://runner.example" }, async () => {
    const many = Array.from({ length: 40 }, (_, i) => `CODE_${i}`);
    const probe = await probeGuestRunnerExecutionReadiness(mockResponse({
      status: "execution_verified",
      readiness: "EXECUTION_VERIFIED",
      executionProbe: "PASS",
      missing: [...many, 123, null, { x: 1 }],
    }, 200));
    assert.equal(probe.verified, false);
    assert.equal(probe.reason, "GUEST_RUNNER_REPORTS_MISSING_CONFIG");
    assert.equal(probe.missing.length, 32);
    assert.ok(probe.missing.every((m) => typeof m === "string"));
    assert.ok(!/BEGIN|PRIVATE|KEY|TOKEN|password/i.test(probe.reason));
  });
});

test("probe accepts fully verified runner", async () => {
  await withEnv({ SOLVEX_GUEST_EXECUTION_ENABLED: "true", SOLVEX_GUEST_RUNNER_URL: "https://runner.example" }, async () => {
    const probe = await probeGuestRunnerExecutionReadiness(mockResponse({
      status: "execution_verified",
      readiness: "EXECUTION_VERIFIED",
      executionProbe: "PASS",
      missing: [],
    }, 200));
    assert.equal(probe.verified, true);
    assert.equal(probe.reason, "EXECUTION_VERIFIED");
    assert.deepEqual(probe.missing, []);
  });
});
