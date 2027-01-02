import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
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
      oomKilled: false, memoryLimitBytes: 268435456,
      stdout: receipt, stderr: "", output: receipt,
    }),
  });
  assert.equal(ok.evidence?.sandboxStarted, true);
  const bad = await runStage6SandboxDetailed({
    ...base, image: IMAGE,
    runSandbox: async () => ({
      passed: false, containerId: "x", exitCode: null, timedOut: false,
      oomKilled: false, memoryLimitBytes: 1, stdout: "", stderr: "", output: "", errorCode: "DOCKER_UNREACHABLE",
    }),
  });
  assert.equal(bad.blocker, "DOCKER_UNREACHABLE");
});

test("cert materialization chmods after write and refuses symlinks fail-closed", () => {
  const pemEnv = () => ({
    SOLVEX_DOCKER_SECRET_DIR: "/nonexistent",
    SOLVEX_DOCKER_CA_PEM: PEM, SOLVEX_DOCKER_CERT_PEM: PEM, SOLVEX_DOCKER_KEY_PEM: KEY,
  } as NodeJS.ProcessEnv);
  const previousTmpdir = process.env.TMPDIR;
  try {
    // Pre-existing loose modes are tightened: dir 0700, key 0400, certs 0444,
    // even though writeFileSync/mkdir modes apply only on creation.
    const tmp1 = mkdtempSync(join(tmpdir(), "solvex-tmp-"));
    process.env.TMPDIR = tmp1;
    const looseDir = join(tmp1, "solvex-docker-certs");
    mkdirSync(looseDir, { mode: 0o777 });
    chmodSync(looseDir, 0o777);
    for (const f of ["ca.pem", "cert.pem", "key.pem"]) {
      writeFileSync(join(looseDir, f), "stale\n", { mode: 0o666 });
      chmodSync(join(looseDir, f), 0o666);
    }
    const env1 = pemEnv();
    assert.equal(materializeDockerCerts(env1), "pem_env");
    assert.equal(statSync(looseDir).mode & 0o777, 0o700);
    assert.equal(statSync(join(looseDir, "key.pem")).mode & 0o777, 0o400);
    assert.equal(statSync(join(looseDir, "ca.pem")).mode & 0o777, 0o444);
    assert.equal(readFileSync(join(looseDir, "key.pem"), "utf8"), KEY);
    // Re-materializing over the read-only files still works and re-chmods.
    assert.equal(materializeDockerCerts(pemEnv()), "pem_env");
    assert.equal(statSync(join(looseDir, "key.pem")).mode & 0o777, 0o400);

    // Symlinked destination dir: refused, target untouched, no cert path set.
    const tmp2 = mkdtempSync(join(tmpdir(), "solvex-tmp-"));
    const targetDir = mkdtempSync(join(tmpdir(), "solvex-target-"));
    process.env.TMPDIR = tmp2;
    symlinkSync(targetDir, join(tmp2, "solvex-docker-certs"));
    const env2 = pemEnv();
    assert.equal(materializeDockerCerts(env2), "none");
    assert.equal(env2.DOCKER_CERT_PATH, undefined);
    assert.equal(existsSync(join(targetDir, "key.pem")), false);

    // Symlinked key.pem inside a real dir: refused before any write.
    const tmp3 = mkdtempSync(join(tmpdir(), "solvex-tmp-"));
    process.env.TMPDIR = tmp3;
    const dir3 = join(tmp3, "solvex-docker-certs");
    mkdirSync(dir3, { mode: 0o700 });
    const victim = join(tmp3, "victim.txt");
    writeFileSync(victim, "original\n");
    symlinkSync(victim, join(dir3, "key.pem"));
    const env3 = pemEnv();
    assert.equal(materializeDockerCerts(env3), "none");
    assert.equal(env3.DOCKER_CERT_PATH, undefined);
    assert.equal(readFileSync(victim, "utf8"), "original\n");
    assert.equal(existsSync(join(dir3, "ca.pem")), false);
  } finally {
    if (previousTmpdir === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previousTmpdir;
  }
});
