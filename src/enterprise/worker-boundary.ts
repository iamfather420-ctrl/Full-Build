import { createHash, createPublicKey, verify as verifySignature } from "node:crypto";

export interface EnterpriseWorkerDispatchClaims {
  v: 1;
  iss: string;
  aud: string;
  sub: string;
  scope: "enterprise:job:execute";
  tenant_id: string;
  job_id: string;
  worker_id: string;
  worker_profile: string;
  execution_profile: "TENANT_ISOLATED_NO_SIDE_EFFECTS_V1";
  sandbox_policy_sha256: string;
  source_sha256: string;
  nonce: string;
  iat: number;
  exp: number;
  kid: string;
}

export interface EnterpriseWorkerReplayStore {
  /** Atomically consumes a nonce once for the exact tenant/job/worker binding. */
  consume(input: {
    tenantId: string;
    jobId: string;
    workerId: string;
    nonceSha256: string;
    expiresAt: Date;
  }): Promise<boolean>;
}

export interface EnterpriseWorkerDispatchTrust {
  issuer: string;
  audience: string;
  publicKeys: Readonly<Record<string, string>>;
  replayStore: EnterpriseWorkerReplayStore;
  allowedWorkerProfiles: readonly string[];
  sandboxPolicySha256: string;
  now?: () => number;
  maxLifetimeSeconds?: number;
  clockSkewSeconds?: number;
}

const verifiedDispatchBrand = Symbol("VerifiedEnterpriseWorkerDispatch");

export interface VerifiedEnterpriseWorkerDispatch {
  readonly claims: Readonly<EnterpriseWorkerDispatchClaims>;
  readonly [verifiedDispatchBrand]: true;
}

export class EnterpriseWorkerDispatchRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnterpriseWorkerDispatchRejected";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/;
const WORKER_PROFILE = /^[a-z0-9][a-z0-9./:_-]+@sha256:[a-f0-9]{64}$/i;
const NONCE = /^[A-Za-z0-9_-]{32,128}$/;
const CLAIM_KEYS = [
  "v", "iss", "aud", "sub", "scope", "tenant_id", "job_id", "worker_id",
  "worker_profile", "execution_profile", "sandbox_policy_sha256", "source_sha256", "nonce", "iat", "exp", "kid",
].sort();

/** Stable JSON is used by the dispatcher when producing the signed payload. */
export function serializeEnterpriseWorkerDispatchClaims(
  claims: EnterpriseWorkerDispatchClaims,
): string {
  return JSON.stringify(Object.fromEntries(
    Object.entries(claims).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0),
  ));
}

function decodeBase64Url(value: string): Buffer {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new EnterpriseWorkerDispatchRejected("Dispatch token encoding is invalid.");
  return Buffer.from(value, "base64url");
}

function parseClaims(payload: Buffer): EnterpriseWorkerDispatchClaims {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload.toString("utf8"));
  } catch {
    throw new EnterpriseWorkerDispatchRejected("Dispatch payload is not valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new EnterpriseWorkerDispatchRejected("Dispatch payload must be a JSON object.");
  }
  const value = parsed as Record<string, unknown>;
  const keys = Object.keys(value).sort();
  if (keys.length !== CLAIM_KEYS.length || keys.some((key, index) => key !== CLAIM_KEYS[index])) {
    throw new EnterpriseWorkerDispatchRejected("Dispatch payload contains missing or unknown claims.");
  }
  if (value.v !== 1 || value.scope !== "enterprise:job:execute") {
    throw new EnterpriseWorkerDispatchRejected("Dispatch version or scope is not authorized.");
  }
  for (const field of ["iss", "aud", "sub", "tenant_id", "job_id", "worker_id", "worker_profile", "source_sha256", "nonce", "kid"]) {
    if (typeof value[field] !== "string" || !(value[field] as string).trim()) {
      throw new EnterpriseWorkerDispatchRejected(`Dispatch claim ${field} is missing.`);
    }
  }
  if (!UUID.test(String(value.job_id))) throw new EnterpriseWorkerDispatchRejected("Dispatch job identifier is invalid.");
  if (value.execution_profile !== "TENANT_ISOLATED_NO_SIDE_EFFECTS_V1") throw new EnterpriseWorkerDispatchRejected("Dispatch execution profile is not permitted.");
  if (!SHA256.test(String(value.sandbox_policy_sha256))) throw new EnterpriseWorkerDispatchRejected("Sandbox policy digest is invalid.");
  if (!SHA256.test(String(value.source_sha256))) throw new EnterpriseWorkerDispatchRejected("Dispatch source digest is invalid.");
  if (String(value.tenant_id).length > 128 || String(value.worker_id).length > 160 || String(value.iss).length > 256 || String(value.aud).length > 256 || String(value.kid).length > 128) throw new EnterpriseWorkerDispatchRejected("Dispatch identity claim exceeds its length limit.");
  if (!WORKER_PROFILE.test(String(value.worker_profile))) throw new EnterpriseWorkerDispatchRejected("Worker profile must be an immutable SHA-256 image digest.");
  if (!NONCE.test(String(value.nonce))) throw new EnterpriseWorkerDispatchRejected("Dispatch nonce is invalid.");
  if (value.sub !== value.worker_id) throw new EnterpriseWorkerDispatchRejected("Dispatch subject must equal the worker identity.");
  if (!Number.isSafeInteger(value.iat) || !Number.isSafeInteger(value.exp)) {
    throw new EnterpriseWorkerDispatchRejected("Dispatch timestamps must be integer Unix seconds.");
  }
  return value as unknown as EnterpriseWorkerDispatchClaims;
}

/**
 * Verifies a compact token with Ed25519 and consumes its nonce before returning
 * a branded dispatch. No worker execution route is exposed by this module.
 */
export async function verifyEnterpriseWorkerDispatch(
  token: string,
  trust: EnterpriseWorkerDispatchTrust,
): Promise<VerifiedEnterpriseWorkerDispatch> {
  if (typeof token !== "string" || token.length > 16_384) {
    throw new EnterpriseWorkerDispatchRejected("Dispatch token is missing or exceeds 16 KB.");
  }
  const parts = token.split(".");
  if (parts.length !== 2) throw new EnterpriseWorkerDispatchRejected("Dispatch token must contain payload and signature.");
  const payload = decodeBase64Url(parts[0]);
  const signature = decodeBase64Url(parts[1]);
  if (signature.length !== 64) throw new EnterpriseWorkerDispatchRejected("Ed25519 signature length is invalid.");

  const claims = parseClaims(payload);
  if (serializeEnterpriseWorkerDispatchClaims(claims) !== payload.toString("utf8")) {
    throw new EnterpriseWorkerDispatchRejected("Dispatch payload must use canonical claim serialization.");
  }
  if (claims.iss !== trust.issuer || claims.aud !== trust.audience) {
    throw new EnterpriseWorkerDispatchRejected("Dispatch issuer or audience is not trusted.");
  }
  if (!Array.isArray(trust.allowedWorkerProfiles) || trust.allowedWorkerProfiles.length === 0 || !trust.allowedWorkerProfiles.includes(claims.worker_profile)) {
    throw new EnterpriseWorkerDispatchRejected("Worker image digest is not on the verifier allowlist.");
  }
  if (!SHA256.test(trust.sandboxPolicySha256) || claims.sandbox_policy_sha256 !== trust.sandboxPolicySha256) {
    throw new EnterpriseWorkerDispatchRejected("Signed sandbox policy digest does not match the verifier policy.");
  }
  const publicKeyPem = Object.prototype.hasOwnProperty.call(trust.publicKeys, claims.kid)
    ? trust.publicKeys[claims.kid] : undefined;
  if (!publicKeyPem) throw new EnterpriseWorkerDispatchRejected("Dispatch signing key identifier is not trusted.");

  let validSignature = false;
  try {
    validSignature = verifySignature(null, payload, createPublicKey(publicKeyPem), signature);
  } catch {
    validSignature = false;
  }
  if (!validSignature) throw new EnterpriseWorkerDispatchRejected("Dispatch signature verification failed.");

  const nowSeconds = Math.floor((trust.now?.() ?? Date.now()) / 1000);
  const maxLifetime = trust.maxLifetimeSeconds ?? 300;
  const skew = trust.clockSkewSeconds ?? 30;
  if (!Number.isInteger(maxLifetime) || maxLifetime < 1 || maxLifetime > 300 ||
      !Number.isInteger(skew) || skew < 0 || skew > 60) {
    throw new EnterpriseWorkerDispatchRejected("Worker dispatch verifier policy is invalid.");
  }
  if (claims.iat > nowSeconds + skew || claims.exp <= nowSeconds - skew ||
      claims.exp <= claims.iat || claims.exp - claims.iat > maxLifetime) {
    throw new EnterpriseWorkerDispatchRejected("Dispatch is expired, not yet valid, or exceeds the maximum lifetime.");
  }

  const nonceSha256 = createHash("sha256").update(claims.nonce).digest("hex");
  let consumed = false;
  try {
    consumed = await trust.replayStore.consume({
      tenantId: claims.tenant_id,
      jobId: claims.job_id,
      workerId: claims.worker_id,
      nonceSha256,
      expiresAt: new Date(claims.exp * 1000),
    });
  } catch {
    throw new EnterpriseWorkerDispatchRejected("Dispatch replay store is unavailable; execution is blocked.");
  }
  if (!consumed) throw new EnterpriseWorkerDispatchRejected("Dispatch nonce was already used or could not be consumed.");

  const branded = { claims: Object.freeze({ ...claims }) } as VerifiedEnterpriseWorkerDispatch;
  Object.defineProperty(branded, verifiedDispatchBrand, { value: true, enumerable: false });
  return Object.freeze(branded);
}

export function assertVerifiedEnterpriseWorkerDispatch(
  value: unknown,
): EnterpriseWorkerDispatchClaims {
  if (!value || typeof value !== "object" ||
      (value as VerifiedEnterpriseWorkerDispatch)[verifiedDispatchBrand] !== true) {
    throw new EnterpriseWorkerDispatchRejected("A cryptographically verified, one-time worker dispatch is required.");
  }
  return (value as VerifiedEnterpriseWorkerDispatch).claims as EnterpriseWorkerDispatchClaims;
}

/**
 * Control-plane replay-store adapter. Its dedicated credential must remain in the
 * trusted enterprise API/control plane and must never be mounted in a worker sandbox.
 * Tenant-bound RLS applies. Migration 0007 must be applied before this adapter can work.
 */
export async function createNeonEnterpriseWorkerReplayStore(): Promise<EnterpriseWorkerReplayStore> {
  const url = process.env.SOLVEX_ENTERPRISE_WORKER_CONTROL_DATABASE_URL;
  if (!url) throw new EnterpriseWorkerDispatchRejected("Dedicated worker database credential is not configured.");
  const { neon } = await import("@neondatabase/serverless");
  const sql = neon(url);
  return {
    async consume(input) {
      const rows = await sql`
        WITH tenant_context AS MATERIALIZED (
          SELECT set_config('app.tenant_id', ${input.tenantId}, true) AS tenant_id
        )
        INSERT INTO solvex_enterprise.worker_dispatch_nonces
          (tenant_id, nonce_sha256, solution_job_id, worker_id, expires_at)
        SELECT tenant_context.tenant_id, ${input.nonceSha256}, ${input.jobId}::uuid,
               ${input.workerId}, ${input.expiresAt.toISOString()}::timestamptz
          FROM tenant_context
         WHERE ${input.expiresAt.toISOString()}::timestamptz > NOW()
        ON CONFLICT (tenant_id, nonce_sha256) DO NOTHING
        RETURNING nonce_sha256
      `;
      return rows.length === 1;
    },
  };
}


/** Control-plane confirmation: accepts only a nonce already consumed by the isolated worker. */
export async function createNeonEnterpriseConsumedDispatchStore(): Promise<EnterpriseWorkerReplayStore> {
  const url = process.env.SOLVEX_ENTERPRISE_WORKER_CONTROL_DATABASE_URL;
  if (!url) throw new EnterpriseWorkerDispatchRejected("Dedicated worker control-plane database credential is not configured.");
  const { neon } = await import("@neondatabase/serverless");
  const sql = neon(url);
  return {
    async consume(input) {
      const rows = await sql`
        WITH tenant_context AS MATERIALIZED (
          SELECT set_config('app.tenant_id', ${input.tenantId}, true) AS tenant_id
        )
        SELECT nonce_sha256
          FROM solvex_enterprise.worker_dispatch_nonces n
          CROSS JOIN tenant_context
         WHERE n.tenant_id = tenant_context.tenant_id
           AND n.nonce_sha256 = ${input.nonceSha256}
           AND n.solution_job_id = ${input.jobId}::uuid
           AND n.worker_id = ${input.workerId}
           AND n.expires_at > NOW()
         LIMIT 1
      `;
      return rows.length === 1;
    },
  };
}
