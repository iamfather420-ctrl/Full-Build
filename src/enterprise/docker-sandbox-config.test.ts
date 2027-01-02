import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  materializeDockerCerts, preflightDockerSandbox, resetDockerPreflightCache,
  validateDockerSandboxConfig,
} from "./docker-sandbox-config";
import { runStage6SandboxDetailed } from "./stage6-sandbox";

const DIGEST = "a".repeat(64);
const IMAGE = `solvex-sandbox@sha256:${DIGEST}`;
const PEM = "-----BEGIN CERTIFICATE-----\nZm9v\n-----END CERTIFICATE-----\n";
const KEY = "-----BEGIN PRIVATE KEY-----\nZm9v\n-----END PRIVATE KEY-----\n";

function certDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "solvex-certs-"));
  writeFileSync(join(dir, "ca.pem"), PEM);
  writeFileSync(join(dir, "cert.pem"), PEM);
  writeFileSync(join(dir, "key.pem"), KEY, { mode: 0o400 });
  return dir;
}
const goodEnv = () => ({
  DOCKER_HOST: "tcp://203.0.113.10:2376", DOCKER_TLS_VERIFY: "1",
  DOCKER_CERT_PATH: certDir(), SOLVEX_SANDBOX_IMAGE: IMAGE,
} as NodeJS.ProcessEnv);

test("config matrix: exact blocker per gap", () => {
  assert.equal(validateDockerSandboxConfig({} as never).blocker, "DOCKER_HOST_MISSING");
  assert.equal(validateDockerSandboxConfig({ DOCKER_HOST: "unix:///x" } as never).blocker, "DOCKER_HOST_INVALID");
  const e1 = goodEnv(); delete e1.DOCKER_TLS_VERIFY;
  assert.equal(validateDockerSandboxConfig(e1).blocker, "DOCKER_TLS_VERIFY_MISSING");
  const e2 = goodEnv(); e2.DOCKER_CERT_PATH = "/nonexistent";
  assert.equal(validateDockerSandboxConfig(e2).blocker, "TLS_CERT_MISSING");
  const e3 = goodEnv(); delete e3.SOLVEX_SANDBOX_IMAGE;
  assert.equal(validateDockerSandboxConfig(e3).blocker, "IMAGE_MISSING");
  const e4 = goodEnv(); e4.SOLVEX_SANDBOX_IMAGE = "solvex-sandbox:latest";
  assert.equal(validateDockerSandboxConfig(e4).blocker, "IMAGE_UNPINNED");
  assert.equal(validateDockerSandboxConfig(goodEnv()).ready, true);
});

test("cert materialization from secret files and PEM env, key 0400", () => {
  const secretDir = mkdtempSync(join(tmpdir(), "solvex-secrets-"));
  writeFileSync(join(secretDir, "solvex-docker-ca.pem"), PEM);
  writeFileSync(join(secretDir, "solvex-docker-cert.pem"), PEM);
  writeFileSync(join(secretDir, "solvex-docker-key.pem"), KEY);
  const env = { SOLVEX_DOCKER_SECRET_DIR: secretDir } as NodeJS.ProcessEnv;
  assert.equal(materializeDockerCerts(env), "secret_files");
  assert.ok(env.DOCKER_CERT_PATH);
  assert.equal(statSync(join(env.DOCKER_CERT_PATH!, "key.pem")).mode & 0o077, 0);

  const env2 = {
    SOLVEX_DOCKER_SECRET_DIR: "/nonexistent",
    SOLVEX_DOCKER_CA_PEM: PEM.replace(/\n/g, "\\n"),
    SOLVEX_DOCKER_CERT_PEM: PEM, SOLVEX_DOCKER_KEY_PEM: KEY,
  } as NodeJS.ProcessEnv;
  assert.equal(materializeDockerCerts(env2), "pem_env");
  assert.equal(materializeDockerCerts({ SOLVEX_DOCKER_SECRET_DIR: "/nonexistent" } as never), "none");
});

test("preflight: unreachable, absent-then-pull, cached", async () => {
  resetDockerPreflightCache();
  const env = goodEnv();
  assert.equal(await preflightDockerSandbox(env, async () => ({ code: 1, output: "" })), "DOCKER_UNREACHABLE");
  resetDockerPreflightCache();
  const calls: string[] = [];
  const shim = async (args: string[]) => {
    calls.push(args[0]);
    if (args[0] === "version") return { code: 0, output: "29.1.3" };
    if (args[0] === "image") return { code: 1, output: "" };
    return { code: 0, output: "" }; // pull
  };
  assert.equal(await preflightDockerSandbox(env, shim), null);
  assert.deepEqual(calls, ["version", "image", "pull"]);
  assert.equal(await preflightDockerSandbox(env, shim), null);
  assert.equal(calls.length, 3); // cached
  resetDockerPreflightCache();
  assert.equal(await preflightDockerSandbox(env, async a =>
    a[0] === "version" ? { code: 0, output: "x" } : { code: 1, output: "" }), "IMAGE_ABSENT");
});

test("stage6 detailed blockers + fake-runner pass", async () => {
  const src = "export const v = 1;\n";
  const sha = createHash("sha256").update(src).digest("hex");
  const base = { jitArtifactSource: src, jitArtifactSha256: sha, canonicalSourceSha256: sha };
  assert.equal((await runStage6SandboxDetailed({ ...base, image: "" })).blocker, "IMAGE_MISSING");
  assert.equal((await runStage6SandboxDetailed({ ...base, image: "x:latest" })).blocker, "IMAGE_UNPINNED");
  assert.equal((await runStage6SandboxDetailed({ ...base, image: IMAGE, jitArtifactSha256: "b".repeat(64) })).blocker, "SOURCE_INVALID");
  const receipt = JSON.stringify({
    accepted: true, input_sha256: sha, exit_code: 0, timed_out: false,
    cgroup_memory_peak_bytes: 1024, cgroup_memory_limit_bytes: 268435456, cgroup_oom_events: 0,
  });
  const ok = await runStage6SandboxDetailed({
    ...base, image: IMAGE,
    runSandbox: async () => ({
      passed: true, containerId: "x", exitCode: 0, timedOut: false,
      oomKilled: false, memoryLimitBytes: 268435456, output: receipt,
    }),
  });
  assert.equal(ok.evidence?.sandboxStarted, true);
  const bad = await runStage6SandboxDetailed({
    ...base, image: IMAGE,
    runSandbox: async () => ({
      passed: false, containerId: "x", exitCode: null, timedOut: false,
      oomKilled: false, memoryLimitBytes: 1, output: "", errorCode: "DOCKER_UNREACHABLE",
    }),
  });
  assert.equal(bad.blocker, "DOCKER_UNREACHABLE");
});
