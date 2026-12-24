import { createHash, createPublicKey, sign, verify } from "node:crypto";

/** Sandbox text is not persisted. Sign its digest, not the raw text. */
export const GUEST_RECEIPT_EXCLUDED_FROM_SIGNATURE = [
  "output",
  "error",
  "reason",
  "receiptSignature",
  "receiptSha256",
] as const;

function normalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => normalizeValue(item));
  if (value && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const normalized: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      const next = normalizeValue(source[key]);
      if (next !== undefined) normalized[key] = next;
    }
    return normalized;
  }
  return value;
}

/** Canonical bytes are stable across JSONB key reordering. */
export function canonicalGuestReceiptBytes(receipt: Record<string, unknown>): Buffer {
  const filtered: Record<string, unknown> = {};
  for (const key of Object.keys(receipt)) {
    if ((GUEST_RECEIPT_EXCLUDED_FROM_SIGNATURE as readonly string[]).includes(key)) continue;
    filtered[key] = receipt[key];
  }
  return Buffer.from(JSON.stringify(normalizeValue(filtered)), "utf8");
}

export function signGuestReceipt(
  receipt: Record<string, unknown>,
  privateKeyPem: string,
  keyId: string,
): Record<string, unknown> {
  if (!privateKeyPem.includes("BEGIN PRIVATE KEY")) throw new Error("RECEIPT_SIGNING_KEY_REQUIRED");
  if (!/^[A-Za-z0-9._:-]{1,128}$/.test(keyId)) throw new Error("RECEIPT_SIGNING_KEY_ID_REQUIRED");
  const signedBody = { ...receipt, receiptSigningKeyId: keyId };
  const bytes = canonicalGuestReceiptBytes(signedBody);
  const signature = sign(null, bytes, privateKeyPem);
  if (signature.length !== 64) throw new Error("RECEIPT_SIGNING_KEY_MUST_BE_ED25519");
  return {
    ...signedBody,
    receiptSha256: createHash("sha256").update(bytes).digest("hex"),
    receiptSignature: signature.toString("base64url"),
  };
}

export function verifyGuestReceiptSignature(
  receipt: Record<string, unknown>,
  publicKeys: Record<string, string>,
): boolean {
  const keyId = receipt.receiptSigningKeyId;
  const signature = receipt.receiptSignature;
  const digest = receipt.receiptSha256;
  if (typeof keyId !== "string" || typeof signature !== "string" || typeof digest !== "string") return false;
  if (!Object.prototype.hasOwnProperty.call(publicKeys, keyId)) return false;
  const publicKey = publicKeys[keyId];
  if (typeof publicKey !== "string" || !publicKey.includes("BEGIN PUBLIC KEY")) return false;
  let signatureBytes: Buffer;
  try { signatureBytes = Buffer.from(signature, "base64url"); } catch { return false; }
  if (signatureBytes.length !== 64) return false;
  const bytes = canonicalGuestReceiptBytes(receipt);
  if (createHash("sha256").update(bytes).digest("hex") !== digest) return false;
  try {
    return verify(null, bytes, createPublicKey(publicKey), signatureBytes);
  } catch {
    return false;
  }
}
