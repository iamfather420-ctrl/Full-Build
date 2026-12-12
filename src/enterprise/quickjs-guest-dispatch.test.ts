import assert from "node:assert/strict";
import { createHash, createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import test from "node:test";
import { createQuickJsGuestDispatchToken } from "./quickjs-guest-dispatch.js";

test("creates a 120-second Ed25519 JWT bound to the guest, product, artifact and policy", () => {
  const pair = generateKeyPairSync("ed25519");
  const privateKey = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const publicKey = pair.publicKey.export({ type: "spki", format: "pem" }).toString();
  const policy = "86f56bd7bec525327bf272f9169b3f320ec910d6aa53b7a00bff95bc547ab6ad";
  process.env.SOLVEX_GUEST_RUNTIME_POLICY_SHA256 = policy;
  process.env.SOLVEX_GUEST_DISPATCH_ISSUER = "solvex-kinetic";
  process.env.SOLVEX_GUEST_DISPATCH_AUDIENCE = "solvex-guest-preview";
  process.env.SOLVEX_GUEST_DISPATCH_KEY_ID = "quickjs-guest-test";
  process.env.SOLVEX_GUEST_DISPATCH_PRIVATE_KEY = privateKey;
  const sourceTenantId = "tenant:source-owner-1";
  const sourcePrefix = createHash("sha256").update(sourceTenantId).digest("hex").slice(0, 32);
  const input = {
    tenantId: "guest:ccaecc18-fb37-da15-d4ca-d5bd215dd36a",
    sessionId: "11111111-1111-4111-8111-111111111111",
    runId: "22222222-2222-4222-8222-222222222222",
    productId: "33333333-3333-4333-8333-333333333333",
    sourceTenantId,
    artifactSha256: "a".repeat(64),
    artifactObjectKey: `tenant-${sourcePrefix}/jobs/44444444-4444-4444-8444-444444444444/artifacts/solution.js`,
    artifactFormat: "quickjs-function-body-v1",
    runtimePolicySha256: policy,
  };
  const { token, claims } = createQuickJsGuestDispatchToken(input);
  const [headerPart, payloadPart, signaturePart] = token.split(".");
  const header = JSON.parse(Buffer.from(headerPart, "base64url").toString("utf8"));
  const payload = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
  assert.equal(header.alg, "EdDSA");
  assert.equal(header.kid, "quickjs-guest-test");
  assert.equal(payload.tenant_id, input.tenantId);
  assert.equal(payload.artifact_sha256, input.artifactSha256);
  assert.equal(payload.artifact_object_key, input.artifactObjectKey);
  assert.equal(payload.exp - payload.iat, 120);
  assert.match(payload.nonce, /^[a-f0-9]{64}$/);
  assert.equal(verify(null, Buffer.from(`${headerPart}.${payloadPart}`), createPublicKey(publicKey), Buffer.from(signaturePart, "base64url")), true);
  assert.equal(claims.scope, "guest:test:execute");
});

test("rejects tenant mismatch, artifact path traversal and policy mismatch", () => {
  const pair = generateKeyPairSync("ed25519");
  process.env.SOLVEX_GUEST_RUNTIME_POLICY_SHA256 = "b".repeat(64);
  process.env.SOLVEX_GUEST_DISPATCH_ISSUER = "solvex-kinetic";
  process.env.SOLVEX_GUEST_DISPATCH_AUDIENCE = "solvex-guest-preview";
  process.env.SOLVEX_GUEST_DISPATCH_KEY_ID = "test";
  process.env.SOLVEX_GUEST_DISPATCH_PRIVATE_KEY = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const base = {
    tenantId: "guest:ccaecc18-fb37-da15-d4ca-d5bd215dd36a",
    sessionId: "11111111-1111-4111-8111-111111111111",
    runId: "22222222-2222-4222-8222-222222222222",
    productId: "33333333-3333-4333-8333-333333333333",
    sourceTenantId: "tenant:source-owner-1",
    artifactSha256: "a".repeat(64),
    artifactObjectKey: "tenant-" + createHash("sha256").update("tenant:source-owner-1").digest("hex").slice(0,32) + "/jobs/x/artifacts/a.js",
    artifactFormat: "quickjs-function-body-v1",
    runtimePolicySha256: "b".repeat(64),
  };
  assert.throws(() => createQuickJsGuestDispatchToken({ ...base, tenantId: "guest:not-a-tenant" }));
  assert.throws(() => createQuickJsGuestDispatchToken({ ...base, artifactObjectKey: base.artifactObjectKey.replace("/jobs/x/", "/jobs/../") }));
  assert.throws(() => createQuickJsGuestDispatchToken({ ...base, runtimePolicySha256: "c".repeat(64) }));
});
