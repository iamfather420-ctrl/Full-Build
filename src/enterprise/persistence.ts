import { randomUUID } from "node:crypto";
import { withTenantContext } from "./tenant-context.js";

export interface EnterpriseProblemInput {
  title: string;
  description: string;
  industry: string;
  constraints: string[];
}

export type EnterpriseProblemStatus = "RECEIVED" | "QUEUED" | "IN_REVIEW" | "BLOCKED" | "CLOSED";

export function parseEnterpriseProblemStatus(value: unknown): EnterpriseProblemStatus {
  if (value === "RECEIVED" || value === "QUEUED" || value === "IN_REVIEW" || value === "BLOCKED" || value === "CLOSED") return value;
  throw new EnterprisePersistenceUnavailable("Enterprise problem record returned an unknown persisted status.");
}

export interface EnterpriseProblemRecord {
  id: string;
  submitted_by: string;
  title: string;
  description: string;
  industry: string;
  constraints: string[];
  status: "RECEIVED" | "QUEUED" | "IN_REVIEW" | "BLOCKED" | "CLOSED";
  created_at: string;
  solution_job_id?: string | null;
  solution_job_status?: string | null;
}

export class EnterprisePersistenceUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnterprisePersistenceUnavailable";
  }
}

async function database() {
  // Deliberately require a separately scoped enterprise credential. Do not
  // silently fall back to the broad application or AGATE database role.
  const url = process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
  if (!url) {
    throw new EnterprisePersistenceUnavailable(
      "SOLVEX_ENTERPRISE_DATABASE_URL is not configured for the enterprise runtime.",
    );
  }
  // Load the database driver only for persistence operations. Session checks
  // must boot without initializing a network/database client.
  const { neon } = await import("@neondatabase/serverless");
  return neon(url);
}

export function validateEnterpriseProblem(input: unknown): EnterpriseProblemInput {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("Problem submission must be a JSON object.");
  }
  const value = input as Record<string, unknown>;
  const title = typeof value.title === "string" ? value.title.trim() : "";
  const description = typeof value.description === "string" ? value.description.trim() : "";
  const industry = typeof value.industry === "string" ? value.industry.trim() : "";
  const constraints = value.constraints === undefined ? [] : value.constraints;

  if (title.length < 1 || title.length > 160) throw new TypeError("Title must be 1–160 characters.");
  if (description.length < 20 || description.length > 20_000) throw new TypeError("Description must be 20–20,000 characters.");
  if (industry.length < 1 || industry.length > 120) throw new TypeError("Industry must be 1–120 characters.");
  if (!Array.isArray(constraints) || constraints.length > 40 ||
      constraints.some(item => typeof item !== "string" || item.trim().length < 1 || item.trim().length > 300)) {
    throw new TypeError("Constraints must be an array of at most 40 strings, each 1–300 characters.");
  }
  return { title, description, industry, constraints: constraints.map(item => item.trim()) };
}

/**
 * All statements establish tenant context and access tenant rows in the same
 * SQL statement. Tenant identity is supplied only by the verified OIDC claims.
 * RLS remains the enforcement boundary; this code is not a substitute for it.
 */
export async function createEnterpriseProblem(
  principal: { tenantId: string; userId: string },
  input: EnterpriseProblemInput,
): Promise<EnterpriseProblemRecord> {
  const sql = await database();
  const id = randomUUID();
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    )
    INSERT INTO solvex_enterprise.problem_submissions
      (id, tenant_id, submitted_by, title, description, industry, constraints, status)
    SELECT ${id}::uuid, tenant_context.tenant_id, ${principal.userId},
      ${input.title}, ${input.description}, ${input.industry},
      ${JSON.stringify(input.constraints)}::jsonb, 'RECEIVED'
    FROM tenant_context
    RETURNING id, submitted_by, title, description, industry, constraints, status, created_at
  `);
  if (rows.length !== 1) throw new EnterprisePersistenceUnavailable("Problem submission was not durably acknowledged.");
  const row = rows[0] as Record<string, unknown>;
  return {
    id: String(row.id),
    submitted_by: String(row.submitted_by),
    title: String(row.title),
    description: String(row.description),
    industry: String(row.industry),
    constraints: Array.isArray(row.constraints) ? row.constraints as string[] : [],
    status: parseEnterpriseProblemStatus(row.status),
    created_at: new Date(String(row.created_at)).toISOString(),
  };
}

export async function listEnterpriseProblems(
  principal: { tenantId: string },
  limit = 50,
): Promise<EnterpriseProblemRecord[]> {
  const sql = await database();
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    )
    SELECT p.id, p.submitted_by, p.title, p.description, p.industry, p.constraints, p.status, p.created_at,
           j.id AS solution_job_id, j.status AS solution_job_status
      FROM solvex_enterprise.problem_submissions p
      CROSS JOIN tenant_context
      LEFT JOIN solvex_enterprise.solution_jobs j
        ON j.tenant_id = p.tenant_id AND j.problem_id = p.id
     WHERE p.tenant_id = tenant_context.tenant_id
     ORDER BY p.created_at DESC
     LIMIT ${safeLimit}
  `);
  return rows.map((row: Record<string, unknown>) => ({
    id: String(row.id),
    submitted_by: String(row.submitted_by),
    title: String(row.title),
    description: String(row.description),
    industry: String(row.industry),
    constraints: Array.isArray(row.constraints) ? row.constraints as string[] : [],
    status: parseEnterpriseProblemStatus(row.status),
    created_at: new Date(String(row.created_at)).toISOString(),
    solution_job_id: row.solution_job_id ? String(row.solution_job_id) : null,
    solution_job_status: row.solution_job_status ? String(row.solution_job_status) : null,
  }));
}


export async function getEnterpriseProblemSubmission(
  principal: { tenantId: string },
  problemId: string,
): Promise<{ id: string; submitted_by: string; status: EnterpriseProblemStatus } | null> {
  const sql = await database();
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    )
    SELECT p.id, p.submitted_by, p.status
      FROM solvex_enterprise.problem_submissions p
      CROSS JOIN tenant_context
     WHERE p.tenant_id = tenant_context.tenant_id
       AND p.id = ${problemId}::uuid
     LIMIT 1
  `);
  if (rows.length !== 1) return null;
  const row = rows[0] as Record<string, unknown>;
  return {
    id: String(row.id),
    submitted_by: String(row.submitted_by),
    status: parseEnterpriseProblemStatus(row.status),
  };
}

export async function probeEnterpriseDatabase(): Promise<{ ready: boolean; reason: "ready" | "credential_missing" | "schema_missing" | "probe_failed" }> {
  if (!process.env.SOLVEX_ENTERPRISE_DATABASE_URL) return { ready: false, reason: "credential_missing" };
  try {
    const sql = await database();
    const rows = await sql`
      SELECT 1 AS ok,
             to_regclass('solvex_enterprise.problem_submissions') AS intake,
             to_regclass('solvex_enterprise.solution_jobs') AS jobs
    `;
    const row = rows[0] as { ok?: number; intake?: string | null; jobs?: string | null } | undefined;
    if (Number(row?.ok) === 1 && row?.intake && row?.jobs) return { ready: true, reason: "ready" };
    return { ready: false, reason: "schema_missing" };
  } catch {
    return { ready: false, reason: "probe_failed" };
  }
}
