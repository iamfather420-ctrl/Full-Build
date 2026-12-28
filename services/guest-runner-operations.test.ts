import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  appendLifecycle,
  claimDecision,
  createInFlightGate,
  createWorkerHeartbeat,
  dbStatusForLifecycle,
  executionVerifiedBody,
  inspectCertificatePem,
  inspectDockerCertificates,
  livenessBody,
  missingGuestRunnerConfig,
} from "./guest-runner-operations.js";

test("lifecycle states persist onto the existing guest run status vocabulary", () => {
  assert.equal(dbStatusForLifecycle("QUEUED"), "queued");
  assert.equal(dbStatusForLifecycle("AUTHENTICATING"), "running");
  assert.equal(dbStatusForLifecycle("PROVISIONING"), "running");
  assert.equal(dbStatusForLifecycle("RUNNING"), "running");
  assert.equal(dbStatusForLifecycle("VERIFYING"), "running");
  assert.equal(dbStatusForLifecycle("COMPLETED"), "succeeded");
  assert.equal(dbStatusForLifecycle("FAILED"), "failed");
  assert.equal(dbStatusForLifecycle("TIMED_OUT"), "failed");
  assert.equal(dbStatusForLifecycle("CANCELLED"), "blocked");
  const events = appendLifecycle(appendLifecycle([], "RUNNING", "2026-12-24T00:00:00.000Z"), "COMPLETED", "2026-12-24T00:00:01.000Z");
  assert.deepEqual(events.map((event) => event.state), ["RUNNING", "COMPLETED"]);
  assert.equal(claimDecision(1), "claimed");
  assert.equal(claimDecision(0), "duplicate_or_invalid");
  assert.equal(claimDecision(2), "duplicate_or_invalid");
});

test("liveness is not execution readiness and readiness stays fail-closed", () => {
  const live = livenessBody({
    workerId: "worker-a",
    startedAt: "2026-12-24T00:00:00.000Z",
    lastBeatAt: "2026-12-24T00:00:10.000Z",
    beatCount: 1,
    inFlight: 0,
    ready: false,
  });
  assert.equal(live.readiness, "LIVENESS_ONLY");
  assert.equal(live.executionVerified, false);
  assert.equal(live.alwaysOn, false);
  const blocked = executionVerifiedBody({
    ready: false,
    missing: ["RECEIPT_SIGNING_KEY_REQUIRED"],
    executionProbe: "BLOCKED",
    certificateAlert: null,
    workerId: "worker-a",
  });
  assert.equal(blocked.readiness, "NOT_EXECUTION_VERIFIED");
  assert.equal(blocked.alwaysOn, false);
  assert.equal(blocked.status, "blocked");
});

test("runner config is not ready without receipt signing material and remote docker mTLS", () => {
  const missing = missingGuestRunnerConfig({});
  assert.ok(missing.includes("SOLVEX_GUEST_RUNNER_DATABASE_URL"));
  assert.ok(missing.includes("SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER"));
  assert.ok(missing.includes("SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE"));
  assert.ok(missing.includes("SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS"));
  assert.ok(missing.includes("SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256"));
  assert.ok(missing.includes("DOCKER_MTLS_OR_DEDICATED_ENGINE_ID_INVALID"));
  assert.ok(missing.includes("RECEIPT_SIGNING_KEY_REQUIRED"));
  assert.ok(missing.includes("READ_ONLY_ARTIFACT_STORAGE_CREDENTIALS"));
});

test("runner config accepts guest-specific issuer/audience as fallback for enterprise names", () => {
  const missing = missingGuestRunnerConfig({
    SOLVEX_GUEST_SANDBOX_IMAGE: "img@sha256:" + "a".repeat(64),
    SOLVEX_GUEST_RUNNER_DATABASE_URL: "postgres://local/guest",
    SOLVEX_GUEST_RUNNER_ISSUER: "solvex-kinetic",
    SOLVEX_GUEST_RUNNER_AUDIENCE: "solvex-guest-runner",
    SOLVEX_GUEST_RUNNER_PUBLIC_KEYS: '{\"k1\":\"-----BEGIN PUBLIC KEY-----\\nM\\n-----END PUBLIC KEY-----\"}',
    SOLVEX_GUEST_SANDBOX_POLICY_SHA256: "a".repeat(64),
  } as any);
  assert.ok(!missing.includes("SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER"));
  assert.ok(!missing.includes("SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE"));
  assert.ok(!missing.includes("SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS"));
  assert.ok(!missing.includes("SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256"));
});

test("runner config requires digest-pinned sandbox image when image is set", () => {
  const missing = missingGuestRunnerConfig({
    SOLVEX_GUEST_SANDBOX_IMAGE: "ghcr.io/solvex/guest-sandbox:latest",
    SOLVEX_GUEST_RUNNER_DATABASE_URL: "postgres://local/guest",
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER: "iss",
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE: "aud",
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS: "{}",
    SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256: "a".repeat(64),
  } as any);
  assert.ok(missing.includes("SOLVEX_GUEST_SANDBOX_IMAGE_MUST_BE_DIGEST_PINNED"));
  const ok = missingGuestRunnerConfig({
    SOLVEX_GUEST_SANDBOX_IMAGE: "ghcr.io/solvex/guest-sandbox@sha256:" + "b".repeat(64),
    SOLVEX_GUEST_RUNNER_DATABASE_URL: "postgres://local/guest",
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER: "iss",
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE: "aud",
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS: "{}",
    SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256: "a".repeat(64),
  } as any);
  assert.ok(!ok.includes("SOLVEX_GUEST_SANDBOX_IMAGE_MUST_BE_DIGEST_PINNED"));
});

test("worker heartbeat and in-flight gate report process state without claiming readiness", async () => {
  const heartbeat = createWorkerHeartbeat("worker-a", () => new Date("2026-12-24T00:00:00.000Z"));
  heartbeat.beat();
  heartbeat.setInFlight(2);
  const snapshot = heartbeat.snapshot();
  assert.equal(snapshot.workerId, "worker-a");
  assert.equal(snapshot.beatCount, 1);
  assert.equal(snapshot.inFlight, 2);
  assert.equal(snapshot.ready, false);
  const gate = createInFlightGate();
  assert.equal(gate.enter(), true);
  const drained = gate.stopAndWait(500);
  assert.equal(gate.enter(), false);
  gate.leave();
  assert.equal(await drained, true);
});

test("docker certificate expiry is measured from the mounted PEM", () => {
  const root = mkdtempSync(join(tmpdir(), "solvex-guest-cert-"));
  try {
    const valid = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-keyout", join(root, "key.pem"), "-out", join(root, "cert.pem"), "-days", "30", "-nodes", "-subj", "/CN=solvex-guest-test"], { encoding: "utf8" });
    assert.equal(valid.status, 0, valid.stderr);
    writeFileSync(join(root, "ca.pem"), readFileSync(join(root, "cert.pem")));
    const status = inspectDockerCertificates(root);
    assert.equal(status.expired, false);
    assert.equal(status.alert, null);
    const pem = readFileSync(join(root, "cert.pem"), "utf8");
    const future = Date.now() + 40 * 86_400_000;
    assert.equal(inspectCertificatePem(pem, future).expired, true);
    assert.equal(inspectDockerCertificates(root, future).alert, "CERTIFICATE_EXPIRED");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("guest runner blueprint is a paid private service and does not claim a free always-on web process", () => {
  const blueprint = readFileSync(new URL("../deploy/render/solvex-guest-runner.yaml", import.meta.url), "utf8");
  assert.match(blueprint, /type:\s*pserv/);
  assert.match(blueprint, /name:\s*solvex-guest-runner/);
  assert.match(blueprint, /plan:\s*starter/);
  assert.match(blueprint, /autoDeploy:\s*false/);
  assert.doesNotMatch(blueprint, /healthCheckPath:/);
  assert.doesNotMatch(blueprint, /plan:\s*free/);
  assert.doesNotMatch(blueprint, /SOLVEX_GUEST_EXECUTION_ENABLED/);
  assert.doesNotMatch(blueprint, /BEGIN PRIVATE KEY/);
});
