import { createHash, createPublicKey, verify as verifySignature } from "node:crypto";
import { withTenantContext } from "./tenant-context.js";

export interface EnterpriseVerifierAttestationClaims {
  v: 1;
  iss: string;
  aud: string;
  sub: string;
  scope: "enterprise:evidence:verify";
  tenant_id: string;
  job_id: string;
  worker_id: string;
  verifier_id: string;
  verifier_profile: string;
  source_sha256: string;
  evidence_bundle_sha256: string;
  verdict: "VERIFIED" | "REJECTED";
  nonce: string;
  iat: number;
  exp: number;
  kid: string;
}

export interface EnterpriseVerifierReplayStore {
  consume(input: {
    tenantId: string;
    jobId: string;
    verifierId: string;
    nonceSha256: string;
    expiresAt: Date;
  }): Promise<boolean>;
}

export interface EnterpriseVerifierTrust {
  issuer: string;
  audience: string;
  publicKeys: Readonly<Record<string, string>>;
  allowedVerifierProfiles: readonly string[];
  replayStore: EnterpriseVerifierReplayStore;
  now?: () => number;
  maxLifetimeSeconds?: number;
  clockSkewSeconds?: number;
}

const verifiedBrand = Symbol("VerifiedEnterpriseVerifierAttestation");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/;
const PROFILE = /^[a-z0-9][a-z0-9./:_-]+@sha256:[a-f0-9]{64}$/i;
const NONCE = /^[A-Za-z0-9_-]{32,128}$/;
const CLAIM_KEYS = [
  "v", "iss", "aud", "sub", "scope", "tenant_id", "job_id", "worker_id",
  "verifier_id", "verifier_profile", "source_sha256", "evidence_bundle_sha256",
  "verdict", "nonce", "iat", "exp", "kid",
].sort();

export interface VerifiedEnterpriseVerifierAttestation {
  readonly claims: Readonly<EnterpriseVerifierAttestationClaims>;
  readonly signatureBase64: string;
  readonly payloadSha256: string;
  readonly signatureSha256: string;
  readonly [verifiedBrand]: true;
}

export class EnterpriseVerifierAttestationRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnterpriseVerifierAttestationRejected";
  }
}

export function serializeEnterpriseVerifierClaims(claims: EnterpriseVerifierAttestationClaims): string {
  return JSON.stringify(Object.fromEntries(
    Object.entries(claims).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0),
  ));
}

function decode(value: string): Buffer {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new EnterpriseVerifierAttestationRejected("Verifier token encoding is invalid.");
  return Buffer.from(value, "base64url");
}

function parse(payload: Buffer): EnterpriseVerifierAttestationClaims {
  let parsed: unknown;
  try { parsed = JSON.parse(payload.toString("utf8")); }
  catch { throw new EnterpriseVerifierAttestationRejected("Verifier payload is not valid JSON."); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new EnterpriseVerifierAttestationRejected("Verifier payload must be an object.");
  }
  const value = parsed as Record<string, unknown>;
  const keys = Object.keys(value).sort();
  if (keys.length !== CLAIM_KEYS.length || keys.some((key, index) => key !== CLAIM_KEYS[index])) {
    throw new EnterpriseVerifierAttestationRejected("Verifier payload contains missing or unknown claims.");
  }
  if (value.v !== 1 || value.scope !== "enterprise:evidence:verify") {
    throw new EnterpriseVerifierAttestationRejected("Verifier token version or scope is not authorized.");
  }
  for (const key of ["iss", "aud", "sub", "tenant_id", "job_id", "worker_id", "verifier_id", "verifier_profile", "source_sha256", "evidence_bundle_sha256", "nonce", "kid"]) {
    if (typeof value[key] !== "string" || !(value[key] as string).trim()) {
      throw new EnterpriseVerifierAttestationRejected(`Verifier claim ${key} is missing.`);
    }
  }
  if (!UUID.test(String(value.job_id))) throw new EnterpriseVerifierAttestationRejected("Verifier job identifier is invalid.");
  if (!PROFILE.test(String(value.verifier_profile))) throw new EnterpriseVerifierAttestationRejected("Verifier profile must be an immutable SHA-256 image digest.");
  if (!SHA256.test(String(value.source_sha256)) || !SHA256.test(String(value.evidence_bundle_sha256))) {
    throw new EnterpriseVerifierAttestationRejected("Verifier source or evidence digest is invalid.");
  }
  if (!NONCE.test(String(value.nonce))) throw new EnterpriseVerifierAttestationRejected("Verifier nonce is invalid.");
  if (String(value.tenant_id).length > 128 || String(value.worker_id).length > 160 ||
      String(value.verifier_id).length > 160 || String(value.iss).length > 256 ||
      String(value.aud).length > 256 || String(value.kid).length > 128) {
    throw new EnterpriseVerifierAttestationRejected("Verifier identity claim exceeds its length limit.");
  }
  if (value.verifier_id === value.worker_id || value.sub !== value.verifier_id) {
    throw new EnterpriseVerifierAttestationRejected("Verifier subject must identify a verifier distinct from the worker identity.");
  }
  if (value.verdict !== "VERIFIED" && value.verdict !== "REJECTED") {
    throw new EnterpriseVerifierAttestationRejected("Verifier verdict must be VERIFIED or REJECTED.");
  }
  if (!Number.isSafeInteger(value.iat) || !Number.isSafeInteger(value.exp)) {
    throw new EnterpriseVerifierAttestationRejected("Verifier timestamps must be integer Unix seconds.");
  }
  return value as unknown as EnterpriseVerifierAttestationClaims;
}

export async function verifyEnterpriseVerifierAttestation(
  token: string,
  trust: EnterpriseVerifierTrust,
): Promise<VerifiedEnterpriseVerifierAttestation> {
  if (typeof token !== "string" || token.length > 16_384) {
    throw new EnterpriseVerifierAttestationRejected("Verifier token is missing or exceeds 16 KB.");
  }
  const parts = token.split(".");
  if (parts.length !== 2) throw new EnterpriseVerifierAttestationRejected("Verifier token must contain payload and signature.");
  const payload = decode(parts[0]);
  const signature = decode(parts[1]);
  if (signature.length !== 64) throw new EnterpriseVerifierAttestationRejected("Verifier Ed25519 signature length is invalid.");

  const claims = parse(payload);
  if (serializeEnterpriseVerifierClaims(claims) !== payload.toString("utf8")) {
    throw new EnterpriseVerifierAttestationRejected("Verifier payload must use canonical claim serialization.");
  }
  if (claims.iss !== trust.issuer || claims.aud !== trust.audience) {
    throw new EnterpriseVerifierAttestationRejected("Verifier issuer or audience is not trusted.");
  }
  if (!Array.isArray(trust.allowedVerifierProfiles) || trust.allowedVerifierProfiles.length === 0 ||
      !trust.allowedVerifierProfiles.includes(claims.verifier_profile)) {
    throw new EnterpriseVerifierAttestationRejected("Verifier image digest is not on the independent verifier allowlist.");
  }
  const pem = Object.prototype.hasOwnProperty.call(trust.publicKeys, claims.kid)
    ? trust.publicKeys[claims.kid] : undefined;
  if (!pem) throw new EnterpriseVerifierAttestationRejected("Verifier signing key identifier is not trusted.");
  let valid = false;
  try { valid = verifySignature(null, payload, createPublicKey(pem), signature); }
  catch { valid = false; }
  if (!valid) throw new EnterpriseVerifierAttestationRejected("Verifier signature verification failed.");

  const now = Math.floor((trust.now?.() ?? Date.now()) / 1000);
  const maxLifetime = trust.maxLifetimeSeconds ?? 300;
  const skew = trust.clockSkewSeconds ?? 30;
  if (!Number.isInteger(maxLifetime) || maxLifetime < 1 || maxLifetime > 300 ||
      !Number.isInteger(skew) || skew < 0 || skew > 60) {
    throw new EnterpriseVerifierAttestationRejected("Verifier time policy is invalid.");
  }
  if (claims.iat > now + skew || claims.exp <= now - skew ||
      claims.exp <= claims.iat || claims.exp - claims.iat > maxLifetime) {
    throw new EnterpriseVerifierAttestationRejected("Verifier attestation is expired, not yet valid, or exceeds maximum lifetime.");
  }

  const nonceSha256 = createHash("sha256").update(claims.nonce).digest("hex");
  let consumed = false;
  try {
    consumed = await trust.replayStore.consume({
      tenantId: claims.tenant_id,
      jobId: claims.job_id,
      verifierId: claims.verifier_id,
      nonceSha256,
      expiresAt: new Date(claims.exp * 1000),
    });
  } catch {
    throw new EnterpriseVerifierAttestationRejected("Verifier replay store is unavailable; evidence release is blocked.");
  }
  if (!consumed) throw new EnterpriseVerifierAttestationRejected("Verifier attestation nonce was already used or could not be consumed.");

  const result = {
    claims: Object.freeze({ ...claims }),
    signatureBase64: signature.toString("base64"),
    payloadSha256: createHash("sha256").update(payload).digest("hex"),
    signatureSha256: createHash("sha256").update(signature).digest("hex"),
  } as VerifiedEnterpriseVerifierAttestation;
  Object.defineProperty(result, verifiedBrand, { value: true, enumerable: false });
  return Object.freeze(result);
}

export function assertVerifiedEnterpriseVerifierAttestation(
  value: unknown,
): VerifiedEnterpriseVerifierAttestation {
  if (!value || typeof value !== "object" ||
      (value as VerifiedEnterpriseVerifierAttestation)[verifiedBrand] !== true) {
    throw new EnterpriseVerifierAttestationRejected("A separately signed, one-time independent verifier attestation is required.");
  }
  return value as VerifiedEnterpriseVerifierAttestation;
}

/** Control-plane-only adapter. Never expose its credential to worker or verifier sandboxes. */
export async function createNeonEnterpriseVerifierReplayStore(): Promise<EnterpriseVerifierReplayStore> {
  const url = process.env.SOLVEX_ENTERPRISE_VERIFIER_CONTROL_DATABASE_URL;
  if (!url) throw new EnterpriseVerifierAttestationRejected("Dedicated verifier control-plane database credential is not configured.");
  const { neon } = await import("@neondatabase/serverless");
  const sql = neon(url);
  return {
    async consume(input) {
      const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${input.tenantId}, true)`, sql`
        WITH tenant_context AS MATERIALIZED (
          SELECT set_config('app.tenant_id', ${input.tenantId}, true) AS tenant_id
        )
        INSERT INTO solvex_enterprise.verifier_attestation_nonces
          (tenant_id, nonce_sha256, solution_job_id, verifier_id, expires_at)
        SELECT tenant_context.tenant_id, ${input.nonceSha256}, ${input.jobId}::uuid,
               ${input.verifierId}, ${input.expiresAt.toISOString()}::timestamptz
          FROM tenant_context
         WHERE ${input.expiresAt.toISOString()}::timestamptz > NOW()
        ON CONFLICT (tenant_id, nonce_sha256) DO NOTHING
        RETURNING nonce_sha256
      `);
      return rows.length === 1;
    },
  };
}
