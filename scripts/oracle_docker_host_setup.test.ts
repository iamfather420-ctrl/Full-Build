import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = readFileSync(path.join(repoRoot, "scripts/oracle-docker-host-setup.sh"), "utf8");
const ci = readFileSync(path.join(repoRoot, ".github/workflows/ci.yml"), "utf8");
const stage6 = readFileSync(path.join(repoRoot, ".github/workflows/stage6-sandbox-image.yml"), "utf8");

test("setup script syntax is valid bash", () => {
  execFileSync("bash", ["-n", path.join(repoRoot, "scripts/oracle-docker-host-setup.sh")]);
});

test("setup script pins by GHCR RepoDigest, never config ID", () => {
  assert.match(script, /ghcr\.io\/iamfather420-ctrl\/solvex-sandbox/);
  assert.match(script, /RepoDigests/);
  assert.match(script, /docker push/);
  assert.match(script, /--password-stdin/);
  assert.match(script, /SOLVEX_SANDBOX_IMAGE=\$SANDBOX_IMAGE_REF/);
  assert.doesNotMatch(script, /solvex-sandbox@\$\{IMAGE_ID/);
  assert.doesNotMatch(script, /IMAGE_ID=\$\(docker image inspect/);
});

test("setup script fails closed without push or explicit pre-pushed digest", () => {
  assert.match(script, /SKIP_PUSH=1 requires PREPUSHED_SANDBOX_IMAGE/);
  assert.match(script, /GHCR_TOKEN \(write:packages\) required/);
  assert.match(script, /config ID is not a substitute/);
});

test("CI publishes multi-arch sandbox index for Oracle ARM64", () => {
  for (const wf of [ci, stage6]) {
    assert.match(wf, /--platform linux\/amd64,linux\/arm64/);
    assert.match(wf, /containerimage\.digest/);
    assert.match(wf, /qemu-user-static/);
  }
});
