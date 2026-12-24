import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { signGuestReceipt, verifyGuestReceiptSignature } from "./guest-receipt-signature.js";

function keys() {
  const pair = generateKeyPairSync("ed25519");
  return {
    privateKey: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicKey: pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
  };
}

function reorder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reorder);
  if (value && typeof value === "object") {
    const source = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(source).reverse().map((key) => [key, reorder(source[key])]));
  }
  return value;
}

test("signed guest receipts verify after key reordering and reject tampering", () => {
  const { privateKey, publicKey } = keys();
  const signed = signGuestReceipt({
    tenantId: "guest:tenant",
    runId: "c5f9e8c4-9b4d-4b6c-8b3b-2b5f3f3f9d21",
    artifactSha256: "ab".repeat(32),
    passed: true,
    output: "not persisted",
    outputSha256: "cd".repeat(32),
    lifecycle: [{ state: "COMPLETED", at: "2026-12-24T00:00:00.000Z" }],
  }, privateKey, "runner-receipt-2026");
  const stored = reorder(JSON.parse(JSON.stringify(signed))) as Record<string, unknown>;
  delete stored.output;
  assert.equal(verifyGuestReceiptSignature(stored, { "runner-receipt-2026": publicKey }), true);
  stored.passed = false;
  assert.equal(verifyGuestReceiptSignature(stored, { "runner-receipt-2026": publicKey }), false);
});

test("receipt signing fails closed without an Ed25519 key", () => {
  assert.throws(() => signGuestReceipt({ passed: false }, "not-a-key", "kid"), /RECEIPT_SIGNING_KEY_REQUIRED/);
});
