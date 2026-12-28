import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("guest sandbox Dockerfile is non-root, entrypoint permissioned, and digest-pinned base", () => {
  const df = readFileSync(new URL("../Dockerfile.guest-sandbox", import.meta.url), "utf8");
  assert.match(df, /@sha256:[a-f0-9]{64}/i);
  assert.match(df, /USER\s+65534:65534/);
  assert.match(df, /--permission/);
  assert.match(df, /--allow-fs-write=\/tmp/);
  assert.doesNotMatch(df, /USER\s+root/);
  assert.doesNotMatch(df, /--privileged/);
});

test("guest runner Dockerfile pins bun base, runs as bun, exposes 10002, no privileged", () => {
  const df = readFileSync(new URL("../Dockerfile.guest-test-runner", import.meta.url), "utf8");
  assert.match(df, /oven\/bun:1\.4\.5-slim@sha256:[a-f0-9]{64}/);
  assert.match(df, /USER\s+bun/);
  assert.match(df, /EXPOSE\s+10002/);
  assert.match(df, /services\/guest-test-runner\.ts/);
  assert.doesNotMatch(df, /--privileged/);
  assert.doesNotMatch(df, /DOCKER_HOST=unix/);
});

test("Render blueprint stays private service, autoDeploy off, enterprise env names present", () => {
  const bp = readFileSync(new URL("../deploy/render/solvex-guest-runner.yaml", import.meta.url), "utf8");
  assert.match(bp, /type:\s*pserv/);
  assert.match(bp, /autoDeploy:\s*false/);
  assert.match(bp, /SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER/);
  assert.match(bp, /SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS/);
  assert.match(bp, /SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256/);
  assert.doesNotMatch(bp, /healthCheckPath:/);
  assert.doesNotMatch(bp, /SOLVEX_GUEST_RUNNER_WORKER_ID/);
  assert.doesNotMatch(bp, /BEGIN PRIVATE KEY/);
});
