import { createHash, randomBytes } from "node:crypto";

export interface GuestTestGrantClaims {
  v: 1;
  tenantId: string;
  grantId: string;
  jobId: string;
  candidateId: string;
  artifactSha256: string;
  expiresAt: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TENANT = /^tenant:[A-Za-z0-9:_-]{1,120}$/;
const SHA256 = /^[a-f0-9]{64}$/;

export function issueGuestTestGrantToken(input: Omit<GuestTestGrantClaims, "v">): {
  token: string;
  tokenHash: string;
  claims: GuestTestGrantClaims;
} {
  if (!TENANT.test(input.tenantId) || !UUID.test(input.grantId) ||
      !UUID.test(input.jobId) || !UUID.test(input.candidateId) ||
      !SHA256.test(input.artifactSha256) ||
      !Number.isFinite(Date.parse(input.expiresAt)) ||
      Date.parse(input.expiresAt) <= Date.now()) {
    throw new TypeError("Guest test grant claims are invalid.");
  }
  const claims: GuestTestGrantClaims = { v: 1, ...input };
  const payload = Buffer.from(JSON.stringify(claims), "utf8").toString("base64url");
  const secret = randomBytes(32).toString("base64url");
  const token = payload + "." + secret;
  return {
    token,
    tokenHash: createHash("sha256").update(token).digest("hex"),
    claims,
  };
}

/**
 * The payload only selects the tenant-scoped lookup. It is not trusted as authority:
 * callers must match the token hash stored under that tenant's forced-RLS grant row.
 */
export function parseGuestTestGrantToken(token: unknown): {
  claims: GuestTestGrantClaims;
  tokenHash: string;
} {
  if (typeof token !== "string" || token.length < 80 || token.length > 4096) {
    throw new TypeError("Guest test grant token is invalid.");
  }
  const parts = token.split(".");
  if (parts.length !== 2 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) ||
      !/^[A-Za-z0-9_-]{40,64}$/.test(parts[1])) {
    throw new TypeError("Guest test grant token encoding is invalid.");
  }
  const payload = Buffer.from(parts[0], "base64url");
  let value: unknown;
  try { value = JSON.parse(payload.toString("utf8")); }
  catch { throw new TypeError("Guest test grant token payload is invalid."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("Guest test grant token claims are invalid.");
  }
  const claims = value as Record<string, unknown>;
  const expected = ["candidateId", "artifactSha256", "expiresAt", "grantId", "jobId", "tenantId", "v"].sort();
  const actual = Object.keys(claims).sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index]) ||
      claims.v !== 1 || typeof claims.tenantId !== "string" || !TENANT.test(claims.tenantId) ||
      typeof claims.grantId !== "string" || !UUID.test(claims.grantId) ||
      typeof claims.jobId !== "string" || !UUID.test(claims.jobId) ||
      typeof claims.candidateId !== "string" || !UUID.test(claims.candidateId) ||
      typeof claims.artifactSha256 !== "string" || !SHA256.test(claims.artifactSha256) ||
      typeof claims.expiresAt !== "string" || !Number.isFinite(Date.parse(claims.expiresAt)) ||
      Date.parse(claims.expiresAt) <= Date.now()) {
    throw new TypeError("Guest test grant claims are incomplete or expired.");
  }
  return {
    claims: claims as unknown as GuestTestGrantClaims,
    tokenHash: createHash("sha256").update(token).digest("hex"),
  };
}
