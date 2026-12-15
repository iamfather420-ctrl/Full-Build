import { createHash, createHmac } from "node:crypto";

export type GuestTestInputEvidence = {
  representation: "HMAC_SHA256_AND_REDACTED_SHAPE";
  hmacSha256: string;
  byteLength: number;
  shape: Record<string, unknown>;
};

function inputShape(value: unknown, depth = 0): Record<string, unknown> {
  if (depth >= 8) {
    return { type: Array.isArray(value) ? "array" : value === null ? "null" : typeof value, truncated: true };
  }
  if (value === null) return { type: "null" };
  if (Array.isArray(value)) {
    const shapes = value.slice(0, 8).map((item) => inputShape(item, depth + 1));
    const uniqueShapes = [...new Map(shapes.map((shape) => [JSON.stringify(shape), shape])).values()];
    return { type: "array", length: value.length, itemShapes: uniqueShapes, truncated: value.length > 8 };
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    const shapes = keys.slice(0, 8).map((key) => inputShape(record[key], depth + 1));
    const uniqueShapes = [...new Map(shapes.map((shape) => [JSON.stringify(shape), shape])).values()];
    return { type: "object", fieldCount: keys.length, valueShapes: uniqueShapes, truncated: keys.length > 8 };
  }
  return { type: typeof value };
}

function isFingerprintKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value)) return false;
  const decoded = Buffer.from(value, "base64url");
  return decoded.length === 32 && decoded.toString("base64url") === value;
}

/** Confirms the transient HMAC key matches the digest in the signed dispatch claims. */
export function verifyGuestInputFingerprintKey(value: unknown, expectedSha256: unknown): string {
  if (!isFingerprintKey(value) ||
      typeof expectedSha256 !== "string" || !/^[a-f0-9]{64}$/.test(expectedSha256)) {
    throw new Error("Guest test input fingerprint key is invalid.");
  }
  const actualSha256 = createHash("sha256").update(value, "utf8").digest("hex");
  if (actualSha256 !== expectedSha256) throw new Error("Guest test input fingerprint key does not match signed dispatch.");
  return value;
}

/** HMAC-fingerprints the exact sandbox input without persisting input keys, values, or the per-dispatch key. */
export function buildGuestTestInputEvidence(testInput: Record<string, unknown>, fingerprintKey: string): GuestTestInputEvidence {
  if (!isFingerprintKey(fingerprintKey)) {
    throw new Error("Guest test input fingerprint key is invalid.");
  }
  const serializedInput = JSON.stringify(testInput);
  if (typeof serializedInput !== "string") throw new Error("Guest test input cannot be serialized.");
  return {
    representation: "HMAC_SHA256_AND_REDACTED_SHAPE",
    hmacSha256: createHmac("sha256", fingerprintKey).update(serializedInput, "utf8").digest("hex"),
    byteLength: Buffer.byteLength(serializedInput, "utf8"),
    shape: inputShape(testInput),
  };
}

/** Removes untrusted sandbox text from persisted receipts; it remains available only in the immediate response. */
export function redactGuestReceiptForStorage<T extends Record<string, unknown>>(receipt: T): Omit<T, "output" | "error" | "reason"> {
  const { output: _output, error: _error, reason: _reason, ...stored } = receipt;
  return stored as Omit<T, "output" | "error" | "reason">;
}
