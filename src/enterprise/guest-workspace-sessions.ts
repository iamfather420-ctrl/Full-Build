import { createHash, randomBytes, randomUUID } from "node:crypto";
import { neon } from "@neondatabase/serverless";
import { withTenantContext } from "./tenant-context.js";

type SqlClient = ReturnType<typeof neon>;

export interface GuestWorkspaceSession {
  id: string;
  tenant_id: string;
  expires_at: string;
}

export interface GuestWorkspaceTokenClaims {
  v: 1;
  id: string;
  tenantId: string;
  expiresAt: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TENANT = /^guest:[0-9a-f-]{36}$/i;

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function issueGuestWorkspaceToken(input: GuestWorkspaceTokenClaims): { token: string; tokenSha256: string } {
  if (input.v !== 1 || !UUID.test(input.id) || !TENANT.test(input.tenantId) ||
      !Number.isFinite(Date.parse(input.expiresAt)) || Date.parse(input.expiresAt) <= Date.now()) {
    throw new TypeError("Guest workspace token claims are invalid.");
  }
  const payload = Buffer.from(JSON.stringify(input), "utf8").toString("base64url");
  const token = "sgw1." + payload + "." + randomBytes(32).toString("base64url");
  return { token, tokenSha256: sha256(token) };
}

export function parseGuestWorkspaceToken(value: unknown): {
  token: string;
  tokenSha256: string;
  claims: GuestWorkspaceTokenClaims;
} {
  if (typeof value !== "string" || value.length < 100 || value.length > 4096) {
    throw new TypeError("Guest workspace token is invalid.");
  }
  const parts = value.split(".");
  if (parts.length !== 3 || parts[0] !== "sgw1" ||
      !/^[A-Za-z0-9_-]+$/.test(parts[1]) || !/^[A-Za-z0-9_-]{40,64}$/.test(parts[2])) {
    throw new TypeError("Guest workspace token encoding is invalid.");
  }
  let parsed: unknown;
  try { parsed = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")); }
  catch { throw new TypeError("Guest workspace token payload is invalid."); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new TypeError("Guest workspace token claims are invalid.");
  }
  const claims = parsed as Record<string, unknown>;
  const keys = ["expiresAt", "id", "tenantId", "v"];
  if (Object.keys(claims).sort().join(",") !== keys.sort().join(",") ||
      claims.v !== 1 || typeof claims.id !== "string" || !UUID.test(claims.id) ||
      typeof claims.tenantId !== "string" || !TENANT.test(claims.tenantId) ||
      typeof claims.expiresAt !== "string" || !Number.isFinite(Date.parse(claims.expiresAt)) ||
      Date.parse(claims.expiresAt) <= Date.now()) {
    throw new TypeError("Guest workspace token claims are incomplete or expired.");
  }
  return {
    token: value,
    tokenSha256: sha256(value),
    claims: claims as unknown as GuestWorkspaceTokenClaims,
  };
}

export async function createGuestWorkspaceSession(sql: SqlClient): Promise<{
  token: string;
  session: GuestWorkspaceSession;
}> {
  const id = randomUUID();
  const tenantId = "guest:" + randomUUID();
  const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  const issued = issueGuestWorkspaceToken({ v: 1, id, tenantId, expiresAt });
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${tenantId}, true) AS tenant_id
    ),
    inserted AS (
      INSERT INTO solvex_enterprise.guest_workspace_sessions
        (id, tenant_id, token_sha256, status, expires_at)
      SELECT ${id}::uuid, tenant_context.tenant_id, ${issued.tokenSha256}, 'active',
             ${expiresAt}::timestamptz
        FROM tenant_context
      RETURNING id, tenant_id, expires_at
    )
    SELECT id, tenant_id, expires_at FROM inserted
  `);
  if (rows.length !== 1) throw new Error("GUEST_WORKSPACE_SESSION_NOT_CREATED");
  const row = rows[0] as Record<string, unknown>;
  return {
    token: issued.token,
    session: {
      id: String(row.id),
      tenant_id: String(row.tenant_id),
      expires_at: new Date(String(row.expires_at)).toISOString(),
    },
  };
}

export async function resolveGuestWorkspaceSession(sql: SqlClient, token: string): Promise<GuestWorkspaceSession> {
  const parsed = parseGuestWorkspaceToken(token);
  const { id, tenantId, expiresAt } = parsed.claims;
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${tenantId}, true) AS tenant_id
    )
    SELECT s.id, s.tenant_id, s.expires_at
      FROM solvex_enterprise.guest_workspace_sessions s
      CROSS JOIN tenant_context
     WHERE s.id = ${id}::uuid
       AND s.tenant_id = tenant_context.tenant_id
       AND s.token_sha256 = ${parsed.tokenSha256}
       AND s.status = 'active'
       AND s.expires_at > NOW()
       AND s.expires_at = ${expiresAt}::timestamptz
     LIMIT 1
  `);
  if (rows.length !== 1) throw new Error("GUEST_WORKSPACE_SESSION_INVALID_OR_EXPIRED");
  const row = rows[0] as Record<string, unknown>;
  return {
    id: String(row.id),
    tenant_id: String(row.tenant_id),
    expires_at: new Date(String(row.expires_at)).toISOString(),
  };
}

export async function reserveGuestWorkspaceSubmission(sql: SqlClient, session: GuestWorkspaceSession): Promise<void> {
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${session.tenant_id}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${session.tenant_id}, true) AS tenant_id
    )
    UPDATE solvex_enterprise.guest_workspace_sessions s
       SET submission_count = s.submission_count + 1, last_seen_at = NOW()
      FROM tenant_context
     WHERE s.id = ${session.id}::uuid
       AND s.tenant_id = tenant_context.tenant_id
       AND s.status = 'active' AND s.expires_at > NOW()
       AND s.submission_count < 5
    RETURNING s.id
  `);
  if (rows.length !== 1) throw new Error("GUEST_WORKSPACE_SUBMISSION_LIMIT_OR_SESSION_EXPIRED");
}
