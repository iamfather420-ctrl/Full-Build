import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, verify } from "node:crypto";
import test from "node:test";
import { createGuestRunnerDispatchToken } from "./guest-runner-dispatch.js";

function withEnv(env: Record<string, string>, fn: () => void) {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(env)) {
    previous.set(key, process.env[key]);
    process.env[key] = value;
  }
  try {
    fn();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("guest runner dispatch is Ed25519 signed, tenant/run bound, and short lived", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const pub = publicKey.export({ type: "spki", format: "pem" }).toString();
  const image = "registry.example/guest@sha256:" + "a".repeat(64);
  const policy = "b".repeat(64);
  const artifact = "c".repeat(64);
  const fingerprint = "d".repeat(64);
  const sourceTenant = "tenant:acme";
  const prefix = "tenant-" + createHash("sha256").update(sourceTenant).digest("hex").slice(0, 32);
  const objectKey = `${prefix}/jobs/11111111-1111-4111-8111-111111111111/artifacts/solution.js`;
  withEnv({
    SOLVEX_GUEST_SANDBOX_IMAGE: image,
    SOLVEX_GUEST_SANDBOX_ALLOWED_IMAGES: image,
    SOLVEX_GUEST_SANDBOX_POLICY_SHA256: policy,
    SOLVEX_GUEST_RUNNER_ISSUER: "solvex-guest",
    SOLVEX_GUEST_RUNNER_AUDIENCE: "solvex-guest-runner",
    SOLVEX_GUEST_RUNNER_KEY_ID: "guest-1",
    SOLVEX_GUEST_RUNNER_PRIVATE_KEY: pem,
  }, () => {
    const { token, claims } = createGuestRunnerDispatchToken({
      tenantId: "guest:session-1",
      sessionId: "11111111-1111-4111-8111-111111111111",
      runId: "22222222-2222-4222-8222-222222222222",
      productId: "product.demo",
      sourceTenantId: sourceTenant,
      artifactSha256: artifact,
      artifactObjectKey: objectKey,
      inputFingerprintKeySha256: fingerprint,
    });
    const [payloadPart, signaturePart, extraPart] = token.split(".");
    assert.ok(payloadPart && signaturePart);
    assert.equal(extraPart, undefined);
    const payload = Buffer.from(payloadPart, "base64url");
    const signature = Buffer.from(signaturePart, "base64url");
    assert.equal(verify(null, payload, publicKey, signature), true);
    const decoded = JSON.parse(payload.toString("utf8"));
    assert.equal(decoded.scope, "guest:test:execute");
    assert.equal(decoded.tenant_id, "guest:session-1");
    assert.equal(decoded.session_id, "11111111-1111-4111-8111-111111111111");
    assert.equal(decoded.run_id, "22222222-2222-4222-8222-222222222222");
    assert.equal(decoded.artifact_sha256, artifact);
    assert.equal(decoded.input_fingerprint_key_sha256, fingerprint);
    assert.equal(decoded.exp - decoded.iat, 120);
    assert.equal(claims.kid, "guest-1");
    const altered = Buffer.from(JSON.stringify({ ...decoded, tenant_id: "guest:other" }));
    assert.equal(verify(null, altered, publicKey, signature), false);
  });
});

test("guest runner dispatch rejects a cross-tenant artifact namespace", () => {
  const { privateKey } = generateKeyPairSync("ed25519");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const image = "registry.example/guest@sha256:" + "a".repeat(64);
  withEnv({
    SOLVEX_GUEST_SANDBOX_IMAGE: image,
    SOLVEX_GUEST_SANDBOX_ALLOWED_IMAGES: image,
    SOLVEX_GUEST_SANDBOX_POLICY_SHA256: "b".repeat(64),
    SOLVEX_GUEST_RUNNER_ISSUER: "solvex-guest",
    SOLVEX_GUEST_RUNNER_AUDIENCE: "solvex-guest-runner",
    SOLVEX_GUEST_RUNNER_KEY_ID: "guest-1",
    SOLVEX_GUEST_RUNNER_PRIVATE_KEY: pem,
  }, () => {
    assert.throws(() => createGuestRunnerDispatchToken({
      tenantId: "guest:session-1",
      sessionId: "11111111-1111-4111-8111-111111111111",
      runId: "22222222-2222-4222-8222-222222222222",
      productId: "product.demo",
      sourceTenantId: "tenant:acme",
      artifactSha256: "c".repeat(64),
      artifactObjectKey: "tenant-other/jobs/11111111-1111-4111-8111-111111111111/artifacts/x.js",
      inputFingerprintKeySha256: "d".repeat(64),
    }), /outside the approved source tenant namespace/);
  });
});

test("guest runner dispatch accepts enterprise shared issuer/key env names", () => {
  const { privateKey } = generateKeyPairSync("ed25519");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const image = "registry.example/guest@sha256:" + "a".repeat(64);
  const policy = "39c3fca73f6d26e8f5200d45dd67dc517dbc264907292df6fc0a753993c40f40";
  const sourceTenant = "tenant:acme";
  const prefix = "tenant-" + createHash("sha256").update(sourceTenant).digest("hex").slice(0, 32);
  const objectKey = `${prefix}/jobs/11111111-1111-4111-8111-111111111111/artifacts/solution.js`;
  withEnv({
    SOLVEX_GUEST_SANDBOX_IMAGE: image,
    SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256: policy,
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER: "solvex-kinetic",
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE: "solvex-guest-runner",
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_KEY_ID: "enterprise-dispatch-1",
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_PRIVATE_KEY: pem,
  }, () => {
    const { claims } = createGuestRunnerDispatchToken({
      tenantId: "guest:session-enterprise",
      sessionId: "11111111-1111-4111-8111-111111111111",
      runId: "22222222-2222-4222-8222-222222222222",
      productId: "product.demo",
      sourceTenantId: sourceTenant,
      artifactSha256: "c".repeat(64),
      artifactObjectKey: objectKey,
      inputFingerprintKeySha256: "d".repeat(64),
    });
    assert.equal(claims.iss, "solvex-kinetic");
    assert.equal(claims.kid, "enterprise-dispatch-1");
    assert.equal(claims.sandbox_policy_sha256, policy);
  });
});
