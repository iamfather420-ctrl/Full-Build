import { createHash, randomBytes, randomUUID } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { withTenantContext } from "./tenant-context.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/;
const POLICY = "SOLVEX_GUEST_SANDBOX_POLICY_SHA256";

export class CustomerGuestGrantUnavailable extends Error {
  constructor(message: string) { super(message); this.name = "CustomerGuestGrantUnavailable"; }
}

export interface CustomerGuestGrantPrincipal {
  tenantId: string;
  userId: string;
  role: string;
}

export interface CustomerGuestGrantBinding {
  grantId: string;
  customerTenantId: string;
  solutionJobId: string;
  artifactId: string;
  artifactSha256: string;
  artifactObjectKey: string;
  storageProfile: string;
  artifactFormat: "quickjs-function-body-v1";
  runtimePolicySha256: string;
  maxRuns: number;
  expiresAt: string;
}

function required(name: string): string {
  const value = process.env[name]?.trim() ?? "";
  if (!value) throw new CustomerGuestGrantUnavailable(`${name} is not configured; customer guest testing is fail-closed.`);
  return value;
}
function database() { return neon(required("SOLVEX_ENTERPRISE_DATABASE_URL")); }
function hashToken(token: string): string { return createHash("sha256").update(token, "utf8").digest("hex"); }
function safeUuid(value: unknown, name: string): string {
  if (typeof value !== "string" || !UUID.test(value)) throw new TypeError(`${name} must be a UUID.`);
  return value.toLowerCase();
}
function safeRuns(value: unknown): number {
  const max = value === undefined ? 3 : Number(value);
  if (!Number.isInteger(max) || max < 1 || max > 20) throw new TypeError("maxRuns must be an integer from 1 through 20.");
  return max;
}
function safeExpiry(value: unknown): Date {
  const seconds = value === undefined ? 900 : Number(value);
  if (!Number.isInteger(seconds) || seconds < 60 || seconds > 86_400) throw new TypeError("expiresInSeconds must be between 60 and 86400.");
  return new Date(Date.now() + seconds * 1000);
}

export function isCustomerGuestGrantAuthorizer(
  principal: CustomerGuestGrantPrincipal,
  row: { created_by: string; submitted_by: string },
): boolean {
  const role = principal.role.toUpperCase();
  return role === "OWNER" || role === "ADMIN" ||
    row.created_by === principal.userId || row.submitted_by === principal.userId;
}

export function validateCustomerGuestGrantInput(input: unknown): {
  solutionJobId: string; maxRuns: number; expiresInSeconds: number;
} {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Grant request must be a JSON object.");
  const value = input as Record<string, unknown>;
  const allowed = new Set(["solutionJobId", "maxRuns", "expiresInSeconds"]);
  if (Object.keys(value).some(key => !allowed.has(key))) throw new TypeError("Grant request contains unsupported fields.");
  const solutionJobId = safeUuid(value.solutionJobId, "solutionJobId");
  const maxRuns = safeRuns(value.maxRuns);
  const expiresInSeconds = value.expiresInSeconds === undefined ? 900 : Number(value.expiresInSeconds);
  if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 60 || expiresInSeconds > 86_400) {
    throw new TypeError("expiresInSeconds must be between 60 and 86400.");
  }
  return { solutionJobId, maxRuns, expiresInSeconds };
}

/** Create a grant from verified tenant identity and persisted job/artifact rows only. */
export async function createCustomerGuestGrant(
  principal: CustomerGuestGrantPrincipal,
  input: { solutionJobId: unknown; maxRuns?: unknown; expiresInSeconds?: unknown },
): Promise<CustomerGuestGrantBinding & { redemptionToken: string; redemptionExpiresAt: string }> {
  const validated = validateCustomerGuestGrantInput(input);
  const jobId = validated.solutionJobId;
  const maxRuns = validated.maxRuns;
  const expiry = safeExpiry(validated.expiresInSeconds);
  const policy = required(POLICY).toLowerCase();
  if (!SHA256.test(policy)) throw new CustomerGuestGrantUnavailable("Guest sandbox policy digest is invalid.");
  const sql = database();
  const grantId = randomUUID();
  const redemptionToken = randomBytes(32).toString("base64url");
  const redemptionExpiry = new Date(Math.min(expiry.getTime(), Date.now() + 120_000));
  const rows = await withTenantContext(sql,
    sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`,
    sql`
      WITH tenant_context AS MATERIALIZED (
        SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
      ),
      eligible AS MATERIALIZED (
        SELECT j.id AS solution_job_id, j.tenant_id, j.created_by,
               p.submitted_by,
               a.id AS artifact_id, a.artifact_sha256, a.object_key,
               a.storage_profile, a.content_type, a.size_bytes
          FROM solvex_enterprise.solution_jobs j
          JOIN solvex_enterprise.problem_submissions p
            ON p.tenant_id = j.tenant_id AND p.id = j.problem_id
          JOIN solvex_enterprise.solution_job_artifacts a
            ON a.tenant_id = j.tenant_id AND a.solution_job_id = j.id
           AND a.artifact_sha256 = j.source_sha256
          CROSS JOIN tenant_context
         WHERE j.tenant_id = tenant_context.tenant_id
           AND j.id = ${jobId}::uuid
           AND j.source_sha256 IS NOT NULL
           AND a.content_type IN ('text/plain','application/octet-stream')
           AND j.status IN ('REVIEW_REQUIRED','HUMAN_REVIEW_ACCEPTED')
           AND (j.created_by = ${principal.userId} OR p.submitted_by = ${principal.userId}
                OR ${principal.role.toUpperCase()} IN ('OWNER','ADMIN'))
      ),
      inserted_grant AS (
        INSERT INTO solvex_enterprise.customer_guest_test_grants
          (id, tenant_id, solution_job_id, artifact_id, artifact_sha256,
           artifact_object_key, storage_profile, artifact_format,
           runtime_policy_sha256, authorized_by, expires_at, max_runs, metadata)
        SELECT ${grantId}::uuid, e.tenant_id, e.solution_job_id, e.artifact_id,
               e.artifact_sha256, e.object_key, e.storage_profile,
               'quickjs-function-body-v1', ${policy}, ${principal.userId},
               ${expiry.toISOString()}::timestamptz, ${maxRuns},
               jsonb_build_object('authorization_role', ${principal.role}, 'source_content_type', e.content_type, 'source_size_bytes', e.size_bytes)
          FROM eligible e
        RETURNING id, tenant_id, solution_job_id, artifact_id, artifact_sha256,
                  artifact_object_key, storage_profile, artifact_format,
                  runtime_policy_sha256, max_runs, expires_at
      ),
      inserted_redemption AS (
        INSERT INTO solvex_enterprise.customer_guest_test_redemptions
          (tenant_id, grant_id, token_hash, expires_at)
        SELECT g.tenant_id, g.id, ${hashToken(redemptionToken)},
               ${redemptionExpiry.toISOString()}::timestamptz
          FROM inserted_grant g
        RETURNING grant_id
      )
      SELECT g.id AS grant_id, g.tenant_id AS customer_tenant_id,
             g.solution_job_id, g.artifact_id, g.artifact_sha256,
             g.artifact_object_key, g.storage_profile, g.artifact_format,
             g.runtime_policy_sha256, g.max_runs, g.expires_at
        FROM inserted_grant g JOIN inserted_redemption r ON r.grant_id = g.id
    `,
  );
  if (rows.length !== 1) throw new CustomerGuestGrantUnavailable("The job is not owned by this tenant, is not eligible, or has no exact artifact.");
  const row = rows[0] as Record<string, unknown>;
  return {
    grantId: String(row.grant_id), customerTenantId: String(row.customer_tenant_id),
    solutionJobId: String(row.solution_job_id), artifactId: String(row.artifact_id),
    artifactSha256: String(row.artifact_sha256), artifactObjectKey: String(row.artifact_object_key),
    storageProfile: String(row.storage_profile), artifactFormat: "quickjs-function-body-v1",
    runtimePolicySha256: String(row.runtime_policy_sha256), maxRuns: Number(row.max_runs),
    expiresAt: new Date(String(row.expires_at)).toISOString(),
    redemptionToken, redemptionExpiresAt: redemptionExpiry.toISOString(),
  };
}

/** The database function atomically consumes the opaque capability without granting guest tenant read access. */
export async function redeemCustomerGuestGrant(token: string): Promise<CustomerGuestGrantBinding> {
  if (typeof token !== "string" || token.length < 20 || token.length > 256) throw new TypeError("redemptionToken is invalid.");
  const sql = database();
  const rows = await sql`SELECT * FROM solvex_enterprise.redeem_customer_guest_test_grant(${hashToken(token)})`;
  if (rows.length !== 1) throw new CustomerGuestGrantUnavailable("The customer guest grant is expired, revoked, or already redeemed.");
  const row = rows[0] as Record<string, unknown>;
  return {
    grantId: String(row.grant_id), customerTenantId: String(row.customer_tenant_id),
    solutionJobId: String(row.solution_job_id), artifactId: String(row.artifact_id),
    artifactSha256: String(row.artifact_sha256), artifactObjectKey: String(row.artifact_object_key),
    storageProfile: String(row.storage_profile), artifactFormat: "quickjs-function-body-v1",
    runtimePolicySha256: String(row.runtime_policy_sha256), maxRuns: Number(row.max_runs),
    expiresAt: new Date(String(row.grant_expires_at)).toISOString(),
  };
}

export async function revokeCustomerGuestGrant(
  principal: CustomerGuestGrantPrincipal,
  grantIdInput: unknown,
  reasonInput: unknown,
): Promise<boolean> {
  const grantId = safeUuid(grantIdInput, "grantId");
  const reason = reasonInput === undefined ? "customer_revoked" : String(reasonInput).trim();
  if (!reason || reason.length > 500) throw new TypeError("revocationReason must be 1 through 500 characters.");
  if (!["OWNER", "ADMIN"].includes(principal.role.toUpperCase())) {
    throw new CustomerGuestGrantUnavailable("OWNER or ADMIN authority is required to revoke a customer guest grant.");
  }
  const sql = database();
  const rows = await withTenantContext(sql,
    sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`,
    sql`
      UPDATE solvex_enterprise.customer_guest_test_grants
         SET status = 'revoked', revoked_at = NOW(), revocation_reason = ${reason}
       WHERE tenant_id = ${principal.tenantId} AND id = ${grantId}::uuid
         AND status = 'active'
       RETURNING id
    `,
  );
  return rows.length === 1;
}
