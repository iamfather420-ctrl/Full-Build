import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { validateGuestDockerMtls } from "./guest-runner-docker-config.js";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "solvex-guest-docker-"));
  const certPath = join(root, "certs");
  mkdirSync(certPath, { mode: 0o700 });
  for (const name of ["ca.pem", "cert.pem", "key.pem"]) writeFileSync(join(certPath, name), "fixture", { mode: name === "key.pem" ? 0o600 : 0o644 });
  return {
    root, certPath,
    env: {
      DOCKER_HOST: "tcp://isolated-docker.internal:2376",
      DOCKER_TLS_VERIFY: "1",
      DOCKER_CERT_PATH: certPath,
      SOLVEX_GUEST_DOCKER_ENGINE_ID: "engine-id-12345678",
    },
  };
}

test("accepts remote TCP Docker with complete restrictive mTLS material and pinned engine ID", () => {
  const f = fixture();
  try {
    const result = validateGuestDockerMtls(f.env);
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.engineId, "engine-id-12345678");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("rejects local Docker sockets and loopback endpoints", () => {
  const f = fixture();
  try {
    assert.equal(validateGuestDockerMtls({ ...f.env, DOCKER_HOST: "unix:///var/run/docker.sock" }).ok, false);
    assert.equal(validateGuestDockerMtls({ ...f.env, DOCKER_HOST: "tcp://127.0.0.1:2376" }).ok, false);
    assert.equal(validateGuestDockerMtls({ ...f.env, DOCKER_HOST: "tcp://localhost:2376" }).ok, false);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("rejects disabled TLS, absent engine identity, and incomplete certificate sets", () => {
  const f = fixture();
  try {
    assert.equal(validateGuestDockerMtls({ ...f.env, DOCKER_TLS_VERIFY: "0" }).ok, false);
    assert.equal(validateGuestDockerMtls({ ...f.env, SOLVEX_GUEST_DOCKER_ENGINE_ID: "" }).ok, false);
    rmSync(join(f.certPath, "key.pem"));
    assert.equal(validateGuestDockerMtls(f.env).ok, false);
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});

test("rejects client private keys readable by group or other users", () => {
  const f = fixture();
  try {
    chmodSync(join(f.certPath, "key.pem"), 0o644);
    const result = validateGuestDockerMtls(f.env);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.reason, "DOCKER_CLIENT_PRIVATE_KEY_PERMISSIONS_TOO_OPEN");
  } finally { rmSync(f.root, { recursive: true, force: true }); }
});
