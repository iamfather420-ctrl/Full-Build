import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, verify } from "node:crypto";
import { test } from "node:test";
import { createGuestRunnerDispatchToken } from "./guest-runner-dispatch.js";

test("guest runner dispatch is Ed25519 signed, tenant/run bound, and short lived", () => {
  const pair = generateKeyPairSync("ed25519");
  const privateKey = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const previous = new Map<string, string | undefined>();
  const env: Record<string, string> = {
    SOLVEX_GUEST_SANDBOX_IMAGE: `ghcr.io/solvex/guest-sandbox@sha256:${"a".repeat(64)}`,
    SOLVEX_GUEST_SANDBOX_ALLOWED_IMAGES: `ghcr.io/solvex/guest-sandbox@sha256:${"a".repeat(64)}`,
    SOLVEX_GUEST_SANDBOX_POLICY_SHA256: "39c3fca73f6d26e8f5200d45dd67dc517dbc264907292df6fc0a753993c40f40",
    SOLVEX_GUEST_RUNNER_ISSUER: "solvex-kinetic",
    SOLVEX_GUEST_RUNNER_AUDIENCE: "solvex-guest-runner",
    SOLVEX_GUEST_RUNNER_KEY_ID: "guest-key-1",
    SOLVEX_GUEST_RUNNER_PRIVATE_KEY: privateKey,
  };
  for (const [key, value] of Object.entries(env)) {
    previous.set(key, process.env[key]);
    process.env[key] = value;
  }
  try {
    const tenantId = "guest:session-test";
    const sessionId = "b4e8d7b3-8a3c-4a5b-9a2a-1a4e2e2e8c10";
    const runId = "c5f9e8c4-9b4d-4b6c-8b3b-2b5f3f3f9d21";
    const sourceTenantId = "tenant:source-test";
    const prefix = `tenant-${createHash("sha256").update(sourceTenantId).digest("hex").slice(0, 32)}/jobs/${runId}/artifacts/`;
    const { token, claims } = createGuestRunnerDispatchToken({
      tenantId, sessionId, runId, productId: "demo.product:1", sourceTenantId,
      artifactSha256: "b".repeat(64),
      artifactObjectKey: prefix + "immutable-object-id",
      inputFingerprintKeySha256: "d".repeat(64),
    });
    const [payloadPart, signaturePart] = token.split(".");
    const payload = Buffer.from(payloadPart, "base64url");
    assert.equal(verify(null, payload, pair.publicKey, Buffer.from(signaturePart, "base64url")), true);
    const decoded = JSON.parse(payload.toString("utf8"));
    assert.equal(decoded.scope, "guest:test:execute");
    assert.equal(decoded.tenant_id, tenantId);
    assert.equal(decoded.session_id, sessionId);
    assert.equal(decoded.run_id, runId);
    assert.equal(decoded.artifact_sha256, "b".repeat(64));
    assert.equal(decoded.input_fingerprint_key_sha256, "d".repeat(64));
    assert.equal(decoded.exp - decoded.iat, 120);
    assert.equal(claims.kid, "guest-key-1");
    const alteredPayload = Buffer.from(JSON.stringify({ ...decoded, input_fingerprint_key_sha256: "e".repeat(64) }));
    assert.equal(verify(null, alteredPayload, pair.publicKey, Buffer.from(signaturePart, "base64url")), false);
    assert.throws(() => createGuestRunnerDispatchToken({
      tenantId, sessionId, runId, productId: "demo.product:1", sourceTenantId,
      artifactSha256: "b".repeat(64), artifactObjectKey: prefix + "immutable-object-id",
      inputFingerprintKeySha256: "not-a-digest",
    }), /input fingerprint key digest is invalid/);
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("guest runner dispatch rejects a cross-tenant artifact namespace", () => {
  const pair = generateKeyPairSync("ed25519");
  const privateKey = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const env: Record<string, string> = {
    SOLVEX_GUEST_SANDBOX_IMAGE: `ghcr.io/solvex/guest-sandbox@sha256:${"a".repeat(64)}`,
    SOLVEX_GUEST_SANDBOX_ALLOWED_IMAGES: `ghcr.io/solvex/guest-sandbox@sha256:${"a".repeat(64)}`,
    SOLVEX_GUEST_SANDBOX_POLICY_SHA256: "39c3fca73f6d26e8f5200d45dd67dc517dbc264907292df6fc0a753993c40f40",
    SOLVEX_GUEST_RUNNER_ISSUER: "solvex-kinetic",
    SOLVEX_GUEST_RUNNER_AUDIENCE: "solvex-guest-runner",
    SOLVEX_GUEST_RUNNER_KEY_ID: "guest-key-1",
    SOLVEX_GUEST_RUNNER_PRIVATE_KEY: privateKey,
  };
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(env)) { previous.set(key, process.env[key]); process.env[key] = value; }
  try {
    assert.throws(() => createGuestRunnerDispatchToken({
      tenantId: "guest:session-test",
      sessionId: "b4e8d7b3-8a3c-4a5b-9a2a-1a4e2e2e8c10",
      runId: "c5f9e8c4-9b4d-4b6c-8b3b-2b5f3f3f9d21",
      productId: "demo-product",
      sourceTenantId: "tenant:source-test",
      artifactSha256: "b".repeat(64),
      artifactObjectKey: "tenant-someone-else/jobs/c5f9e8c4-9b4d-4b6c-8b3b-2b5f3f3f9d21/artifacts/object",
      inputFingerprintKeySha256: "d".repeat(64),
    }), /outside the approved source tenant namespace/);
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("guest runner dispatch accepts enterprise shared issuer/key env names", () => {
  const pair = generateKeyPairSync("ed25519");
  const privateKey = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const image = `ghcr.io/solvex/guest-sandbox@sha256:${"c".repeat(64)}`;
  const env: Record<string, string> = {
    SOLVEX_GUEST_SANDBOX_IMAGE: image,
    SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256: "39c3fca73f6d26e8f5200d45dd67dc517dbc264907292df6fc0a753993c40f40",
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER: "solvex-kinetic",
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE: "solvex-guest-runner",
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_KEY_ID: "enterprise-dispatch-1",
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_PRIVATE_KEY: privateKey,
  };
  const previous = new Map<string, string | undefined>();
  for (const key of [
    "SOLVEX_GUEST_RUNNER_ISSUER",
    "SOLVEX_GUEST_RUNNER_AUDIENCE",
    "SOLVEX_GUEST_RUNNER_KEY_ID",
    "SOLVEX_GUEST_RUNNER_PRIVATE_KEY",
    "SOLVEX_GUEST_SANDBOX_ALLOWED_IMAGES",
    "SOLVEX_GUEST_SANDBOX_POLICY_SHA256",
  ]) {
    previous.set(key, process.env[key]);
    delete process.env[key];
  }
  for (const [key, value] of Object.entries(env)) {
    previous.set(key, process.env[key]);
    process.env[key] = value;
  }
  try {
    const tenantId = "guest:session-enterprise";
    const sessionId = "b4e8d7b3-8a3c-4a5b-9a2a-1a4e2e2e8c10";
    const runId = "c5f9e8c4-9b4d-4b6c-8b3b-2b5f3f3f9d21";
    const sourceTenantId = "tenant:source-test";
    const prefix = `tenant-${createHash("sha256").update(sourceTenantId).digest("hex").slice(0, 32)}/jobs/${runId}/artifacts/`;
    const { token, claims } = createGuestRunnerDispatchToken({
      tenantId, sessionId, runId, productId: "demo.product:1", sourceTenantId,
      artifactSha256: "b".repeat(64),
      artifactObjectKey: prefix + "immutable-object-id",
      inputFingerprintKeySha256: "d".repeat(64),
    });
    assert.equal(claims.kid, "enterprise-dispatch-1");
    assert.equal(claims.iss, "solvex-kinetic");
    assert.equal(claims.sandbox_image, image);
    const [payloadPart, signaturePart] = token.split(".");
    assert.equal(verify(null, Buffer.from(payloadPart, "base64url"), pair.publicKey, Buffer.from(signaturePart, "base64url")), true);
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
