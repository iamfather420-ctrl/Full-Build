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

export interface GuestWorkspaceProblemInput {
  title: string;
  industry: string;
  description: string;
  constraints: string[];
}

export interface GuestWorkspaceProblemRow {
  id: string;
  engine_problem_id: string;
  title: string;
  industry: string;
  description: string;
  constraints: string[];
  status: string;
  engine_receipt: Record<string, unknown>;
  jit_artifact_id: string | null;
  jit_sha256: string | null;
  jit_source: string | null;
  created_at: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TENANT = /^guest:[0-9a-f-]{36}$/i;

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function validateGuestWorkspaceProblem(value: unknown): GuestWorkspaceProblemInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("Problem input must be a JSON object.");
  const body = value as Record<string, unknown>;
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const industry = typeof body.industry === "string" ? body.industry.trim() : "";
  const description = typeof body.description === "string" ? body.description.trim() : "";
  const rawConstraints = body.constraints === undefined ? [] : body.constraints;
  if (title.length < 1 || title.length > 160) throw new TypeError("Title must be 1–160 characters.");
  if (industry.length < 1 || industry.length > 120) throw new TypeError("Industry must be 1–120 characters.");
  if (description.length < 20 || description.length > 20000) throw new TypeError("Description must be 20–20,000 characters.");
  if (!Array.isArray(rawConstraints) || rawConstraints.length > 40 ||
      rawConstraints.some(item => typeof item !== "string" || item.trim().length < 1 || item.trim().length > 300)) {
    throw new TypeError("Constraints must contain at most 40 strings of 1–300 characters.");
  }
  return { title, industry, description, constraints: rawConstraints.map(item => item.trim()) };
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

export async function persistGuestWorkspaceProblem(
  sql: SqlClient,
  session: GuestWorkspaceSession,
  input: GuestWorkspaceProblemInput,
  engineProblemId: string | null,
  status: "PROCESSED" | "BLOCKED" | "FAILED",
  engineReceipt: Record<string, unknown>,
  artifact?: { id: string; sha256: string; source: string },
): Promise<string> {
  const id = randomUUID();
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${session.tenant_id}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${session.tenant_id}, true) AS tenant_id
    ),
    inserted AS (
      INSERT INTO solvex_enterprise.guest_workspace_problems
        (id, tenant_id, session_id, engine_problem_id, title, industry, description,
         constraints, status, engine_receipt, jit_artifact_id, jit_sha256, jit_source)
      SELECT ${id}::uuid, tenant_context.tenant_id, ${session.id}::uuid, ${engineProblemId},
             ${input.title}, ${input.industry}, ${input.description},
             ${JSON.stringify(input.constraints)}::jsonb, ${status}, ${JSON.stringify(engineReceipt)}::jsonb,
             ${artifact?.id ?? null}, ${artifact?.sha256 ?? null}, ${artifact?.source ?? null}
        FROM tenant_context
      RETURNING id
    )
    SELECT id FROM inserted
  `);
  if (rows.length !== 1) throw new Error("GUEST_WORKSPACE_PROBLEM_PERSISTENCE_FAILED");
  return id;
}

export async function getGuestWorkspaceProblem(
  sql: SqlClient,
  session: GuestWorkspaceSession,
  problemRecordId: string,
): Promise<GuestWorkspaceProblemRow | null> {
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${session.tenant_id}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${session.tenant_id}, true) AS tenant_id
    )
    SELECT p.id, p.engine_problem_id, p.title, p.industry, p.description, p.constraints,
           p.status, p.engine_receipt, p.jit_artifact_id, p.jit_sha256, p.jit_source, p.created_at
      FROM solvex_enterprise.guest_workspace_problems p
      CROSS JOIN tenant_context
     WHERE p.id = ${problemRecordId}::uuid
       AND p.session_id = ${session.id}::uuid
       AND p.tenant_id = tenant_context.tenant_id
     LIMIT 1
  `);
  if (rows.length !== 1) return null;
  const row = rows[0] as Record<string, unknown>;
  return {
    id: String(row.id),
    engine_problem_id: String(row.engine_problem_id),
    title: String(row.title),
    industry: String(row.industry),
    description: String(row.description),
    constraints: Array.isArray(row.constraints) ? row.constraints as string[] : [],
    status: String(row.status),
    engine_receipt: row.engine_receipt as Record<string, unknown>,
    jit_artifact_id: row.jit_artifact_id ? String(row.jit_artifact_id) : null,
    jit_sha256: row.jit_sha256 ? String(row.jit_sha256) : null,
    jit_source: row.jit_source ? String(row.jit_source) : null,
    created_at: new Date(String(row.created_at)).toISOString(),
  };
}

export async function reserveGuestWorkspaceRun(sql: SqlClient, session: GuestWorkspaceSession): Promise<void> {
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${session.tenant_id}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${session.tenant_id}, true) AS tenant_id
    )
    UPDATE solvex_enterprise.guest_workspace_sessions s
       SET run_count = s.run_count + 1, last_seen_at = NOW()
      FROM tenant_context
     WHERE s.id = ${session.id}::uuid
       AND s.tenant_id = tenant_context.tenant_id
       AND s.status = 'active' AND s.expires_at > NOW()
       AND s.run_count < 20
    RETURNING s.id
  `);
  if (rows.length !== 1) throw new Error("GUEST_WORKSPACE_RUN_LIMIT_OR_SESSION_EXPIRED");
}

export async function persistGuestWorkspaceRun(
  sql: SqlClient,
  session: GuestWorkspaceSession,
  problemRecordId: string,
  artifactSha256: string,
  status: "PASSED" | "FAILED" | "BLOCKED",
  receipt: Record<string, unknown>,
): Promise<string> {
  const id = randomUUID();
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${session.tenant_id}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${session.tenant_id}, true) AS tenant_id
    ),
    inserted AS (
      INSERT INTO solvex_enterprise.guest_workspace_runs
        (id, tenant_id, session_id, problem_record_id, artifact_sha256, status, receipt)
      SELECT ${id}::uuid, tenant_context.tenant_id, ${session.id}::uuid,
             ${problemRecordId}::uuid, ${artifactSha256}, ${status}, ${JSON.stringify(receipt)}::jsonb
        FROM tenant_context
      RETURNING id
    )
    SELECT id FROM inserted
  `);
  if (rows.length !== 1) throw new Error("GUEST_WORKSPACE_RUN_PERSISTENCE_FAILED");
  return id;
}

export async function listGuestWorkspaceProblems(sql: SqlClient, session: GuestWorkspaceSession): Promise<GuestWorkspaceProblemRow[]> {
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${session.tenant_id}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${session.tenant_id}, true) AS tenant_id
    )
    SELECT p.id, p.engine_problem_id, p.title, p.industry, p.description, p.constraints,
           p.status, p.engine_receipt, p.jit_artifact_id, p.jit_sha256, p.jit_source, p.created_at
      FROM solvex_enterprise.guest_workspace_problems p
      CROSS JOIN tenant_context
     WHERE p.session_id = ${session.id}::uuid
       AND p.tenant_id = tenant_context.tenant_id
     ORDER BY p.created_at DESC
     LIMIT 20
  `);
  return rows.map((row: Record<string, unknown>) => ({
    id: String(row.id),
    engine_problem_id: row.engine_problem_id ? String(row.engine_problem_id) : "",
    title: String(row.title),
    industry: String(row.industry),
    description: String(row.description),
    constraints: Array.isArray(row.constraints) ? row.constraints as string[] : [],
    status: String(row.status),
    engine_receipt: row.engine_receipt as Record<string, unknown>,
    jit_artifact_id: row.jit_artifact_id ? String(row.jit_artifact_id) : null,
    jit_sha256: row.jit_sha256 ? String(row.jit_sha256) : null,
    jit_source: row.jit_source ? String(row.jit_source) : null,
    created_at: new Date(String(row.created_at)).toISOString(),
  }));
}

export async function listGuestWorkspaceRuns(sql: SqlClient, session: GuestWorkspaceSession, problemRecordId: string) {
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${session.tenant_id}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${session.tenant_id}, true) AS tenant_id
    )
    SELECT r.id, r.artifact_sha256, r.status, r.receipt, r.created_at
      FROM solvex_enterprise.guest_workspace_runs r
      CROSS JOIN tenant_context
     WHERE r.session_id = ${session.id}::uuid
       AND r.problem_record_id = ${problemRecordId}::uuid
       AND r.tenant_id = tenant_context.tenant_id
     ORDER BY r.created_at DESC
     LIMIT 20
  `);
  return rows.map((row: Record<string, unknown>) => ({
    id: String(row.id),
    artifactSha256: String(row.artifact_sha256),
    status: String(row.status),
    receipt: row.receipt as Record<string, unknown>,
    createdAt: new Date(String(row.created_at)).toISOString(),
  }));
}
