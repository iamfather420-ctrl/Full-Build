import { createHash, createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildGuestExecutionReceipt } from "./guest-runner-receipt.js";
import { redactGuestReceiptForStorage, verifyGuestInputFingerprintKey } from "../src/enterprise/guest-input-evidence.js";

test("guest execution receipt redacts raw input and never implies independent verification", () => {
  const testInput = {
    customerCount: 17,
    region: "west",
    apiToken: "sensitive-token-value-do-not-persist",
    customerEmail: "customer@example.invalid",
    state: "ATTACKER_SUPPLIED_STATE",
    tenantId: "guest:attacker-controlled-tenant",
    verificationStatus: "VERIFIED",
  };
  const serializedInput = JSON.stringify(testInput);
  const fingerprintKey = Buffer.alloc(32, 0x4b).toString("base64url");
  const fingerprintKeySha256 = createHash("sha256").update(fingerprintKey, "utf8").digest("hex");
  assert.equal(verifyGuestInputFingerprintKey(fingerprintKey, fingerprintKeySha256), fingerprintKey);
  assert.throws(() => verifyGuestInputFingerprintKey("K".repeat(43), fingerprintKeySha256));
  assert.throws(() => verifyGuestInputFingerprintKey(fingerprintKey, "e".repeat(64)));
  const receipt = buildGuestExecutionReceipt(
    {
      tenant_id: "guest:tenant-123",
      session_id: "b4e8d7b3-8a3c-4a5b-9a2a-1a4e2e2e8c10",
      run_id: "c5f9e8c4-9b4d-4b6c-8b3b-2b5f3f3f9d21",
      product_id: "solvex.example:1",
      artifact_sha256: "b".repeat(64),
      sandbox_image: `ghcr.io/solvex/guest-sandbox@sha256:${"a".repeat(64)}`,
      sandbox_policy_sha256: "c".repeat(64),
    },
    testInput,
    {
      passed: true,
      containerId: "not-in-receipt",
      exitCode: 0,
      timedOut: false,
      oomKilled: false,
      memoryLimitBytes: 256 * 1024 * 1024,
      stdout: JSON.stringify({
        state: "GUEST_ARTIFACT_EXECUTED",
        result: { ok: true },
        independentVerification: "VERIFIED",
      }),
      stderr: "",
      output: JSON.stringify({
        state: "GUEST_ARTIFACT_EXECUTED",
        result: { ok: true },
        independentVerification: "VERIFIED",
      }),
    },
    42,
    fingerprintKey,
  );

  assert.equal(receipt.state, "GUEST_TEST_PASSED");
  assert.equal(receipt.tenantId, "guest:tenant-123");
  assert.equal(receipt.sessionId, "b4e8d7b3-8a3c-4a5b-9a2a-1a4e2e2e8c10");
  assert.equal(receipt.runId, "c5f9e8c4-9b4d-4b6c-8b3b-2b5f3f3f9d21");
  assert.equal(receipt.productId, "solvex.example:1");
  assert.equal(receipt.artifactSha256, "b".repeat(64));
  assert.equal(receipt.sourceSha256, "b".repeat(64));
  assert.equal(receipt.sandboxImage, `ghcr.io/solvex/guest-sandbox@sha256:${"a".repeat(64)}`);
  assert.equal(receipt.sandboxPolicySha256, "c".repeat(64));
  assert.deepEqual(receipt.testInputEvidence, {
    representation: "HMAC_SHA256_AND_REDACTED_SHAPE",
    hmacSha256: createHmac("sha256", fingerprintKey).update(serializedInput, "utf8").digest("hex"),
    byteLength: Buffer.byteLength(serializedInput, "utf8"),
    shape: {
      type: "object",
      fieldCount: Object.keys(testInput).length,
      valueShapes: [{ type: "string" }, { type: "number" }],
      truncated: false,
    },
  });
  assert.match(receipt.output, /GUEST_ARTIFACT_EXECUTED/);
  assert.equal(receipt.executionDurationMs, 42);
  assert.equal(receipt.independentVerification, "NOT_PERFORMED");
  assert.equal(receipt.verificationStatus, "AWAITING_VERIFICATION");
  assert.equal(receipt.releaseAuthorized, false);
  assert.equal(receipt.marketplaceAuthorized, false);
  assert.equal(receipt.paymentsEnabled, false);
  assert.ok(!("containerId" in receipt));
  assert.ok(!("testInput" in receipt));
  assert.ok(!("nonce" in receipt));
  assert.ok(!("receiptHmacKey" in receipt));

  const serializedReceipt = JSON.stringify(receipt);
  for (const secret of [
    "sensitive-token-value-do-not-persist",
    "customer@example.invalid",
    "ATTACKER_SUPPLIED_STATE",
    "guest:attacker-controlled-tenant",
    "apiToken",
    "customerEmail",
    fingerprintKey,
  ]) {
    assert.ok(!serializedReceipt.includes(secret), `receipt unexpectedly includes ${secret}`);
  }
});

test("persisted guest receipts omit sandbox output and errors that may echo raw input", () => {
  const rawInput = "sensitive-customer-input-do-not-store";
  const stored = redactGuestReceiptForStorage({
    tenantId: "guest:tenant-123",
    verificationStatus: "AWAITING_VERIFICATION",
    testInputEvidence: { representation: "HMAC_SHA256_AND_REDACTED_SHAPE", hmacSha256: "a".repeat(64) },
    output: rawInput,
    error: rawInput,
    reason: rawInput,
  });
  const serialized = JSON.stringify(stored);
  assert.ok(!serialized.includes(rawInput));
  assert.ok(!("output" in stored));
  assert.ok(!("error" in stored));
  assert.ok(!("reason" in stored));
  assert.equal(stored.tenantId, "guest:tenant-123");
  assert.equal(stored.verificationStatus, "AWAITING_VERIFICATION");
  assert.ok("testInputEvidence" in stored);
});
