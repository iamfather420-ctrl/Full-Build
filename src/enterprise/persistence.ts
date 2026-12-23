import { createHash, randomUUID } from "node:crypto";
import { withTenantContext } from "./tenant-context.js";

export interface EnterpriseProblemAttachmentInput {
  fileName: string;
  contentType: "application/pdf" | "image/png" | "image/jpeg" | "text/plain" | "application/json";
  contentBase64: string;
  sizeBytes: number;
  sha256: string;
}
export interface EnterpriseProblemInput {
  title: string;
  description: string;
  industry: string;
  constraints: string[];
  attachments: EnterpriseProblemAttachmentInput[];
  expectedOutcome?: string | null;
}

export type EnterpriseProblemStatus = "RECEIVED" | "QUEUED" | "IN_REVIEW" | "BLOCKED" | "CLOSED";

export function parseEnterpriseProblemStatus(value: unknown): EnterpriseProblemStatus {
  if (value === "RECEIVED" || value === "QUEUED" || value === "IN_REVIEW" || value === "BLOCKED" || value === "CLOSED") return value;
  throw new EnterprisePersistenceUnavailable("Enterprise problem record returned an unknown persisted status.");
}

export interface EnterpriseProblemRecord {
  id: string;
  title: string;
  description: string;
  industry: string;
  constraints: string[];
  status: "RECEIVED" | "QUEUED" | "IN_REVIEW" | "BLOCKED" | "CLOSED";
  created_at: string;
  solution_job_id?: string | null;
  solution_job_status?: string | null;
  customer_trial_available?: boolean;
  attachments_count?: number;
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
  const rawAttachments = value.attachments === undefined ? [] : value.attachments;

  if (title.length < 1 || title.length > 160) throw new TypeError("Title must be 1–160 characters.");
  if (description.length < 20 || description.length > 20_000) throw new TypeError("Description must be 20–20,000 characters.");
  if (industry.length < 1 || industry.length > 120) throw new TypeError("Industry must be 1–120 characters.");
  if (!Array.isArray(constraints) || constraints.length > 40 ||
      constraints.some(item => typeof item !== "string" || item.trim().length < 1 || item.trim().length > 300)) {
    throw new TypeError("Constraints must be an array of at most 40 strings, each 1–300 characters.");
  }
  if (!Array.isArray(rawAttachments) || rawAttachments.length > 3) throw new TypeError("Attach at most 3 files.");
  const expectedOutcome = value.expected_outcome;
  if (expectedOutcome !== undefined && expectedOutcome !== null && (typeof expectedOutcome !== "string" || expectedOutcome.trim().length > 4_000)) throw new TypeError("Expected outcome must be at most 4,000 characters.");
  let totalBytes = 0;
  const attachments = rawAttachments.map((item): EnterpriseProblemAttachmentInput => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new TypeError("Attachment metadata is invalid.");
    const file = item as Record<string, unknown>;
    const fileName = typeof file.fileName === "string" ? file.fileName.trim().replace(/[\\/\\\\\\u0000-\\u001f]/g, "_").slice(0, 180) : "";
    const contentBase64 = typeof file.contentBase64 === "string" ? file.contentBase64 : "";
    if (!fileName || contentBase64.length > 700_000 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(contentBase64)) {
      throw new TypeError("Attachment name or encoded content is invalid.");
    }
    const bytes = Buffer.from(contentBase64, "base64");
    if (!bytes.length || bytes.length > 524_288 || bytes.toString("base64") !== contentBase64) throw new TypeError("Each attachment must be 1 byte to 512 KiB.");
    totalBytes += bytes.length;
    if (totalBytes > 614_400) throw new TypeError("Combined attachments must not exceed 600 KiB.");
    let detected: EnterpriseProblemAttachmentInput["contentType"] | null = null;
    if (bytes.subarray(0, 5).toString("ascii") === "%PDF-") detected = "application/pdf";
    else if (bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) detected = "image/png";
    else if (bytes.subarray(0, 3).equals(Buffer.from([255,216,255]))) detected = "image/jpeg";
    else if (!bytes.includes(0)) {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      try { JSON.parse(text); detected = "application/json"; } catch { detected = "text/plain"; }
    }
    if (!detected || (typeof file.contentType === "string" && file.contentType.length > 0 && file.contentType !== detected)) throw new TypeError("Attachment content does not match an allowed file type.");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (file.sha256 !== undefined && file.sha256 !== sha256) throw new TypeError("Attachment SHA-256 digest mismatch.");
    return { fileName, contentType: detected, contentBase64, sizeBytes: bytes.length, sha256 };
  });
  return { title, description, industry, constraints: constraints.map(item => item.trim()), attachments, ...(expectedOutcome !== undefined ? { expectedOutcome: typeof expectedOutcome === "string" ? expectedOutcome.trim() : null } : {}) };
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
    ),
    inserted_problem AS (
      INSERT INTO solvex_enterprise.problem_submissions
        (id, tenant_id, submitted_by, title, description, industry, constraints, status, expected_outcome)
      SELECT ${id}::uuid, tenant_context.tenant_id, ${principal.userId},
        ${input.title}, ${input.description}, ${input.industry},
        ${JSON.stringify(input.constraints)}::jsonb, 'RECEIVED', ${input.expectedOutcome ?? null}
      FROM tenant_context
      RETURNING id, tenant_id, title, description, industry, constraints, status, created_at
    ),
    inserted_attachments AS (
      INSERT INTO solvex_enterprise.problem_attachments
        (id, tenant_id, problem_id, uploaded_by, file_name, content_type, size_bytes, sha256, content)
      SELECT gen_random_uuid(), p.tenant_id, p.id, ${principal.userId},
        item.file_name, item.content_type, item.size_bytes, item.sha256, decode(item.content_base64, 'base64')
      FROM inserted_problem p
      CROSS JOIN jsonb_to_recordset(${JSON.stringify(input.attachments.map(file => ({
        file_name: file.fileName, content_type: file.contentType, size_bytes: file.sizeBytes,
        sha256: file.sha256, content_base64: file.contentBase64,
      })))}::jsonb)
        AS item(file_name text, content_type text, size_bytes integer, sha256 text, content_base64 text)
      RETURNING id
    )
    SELECT p.*, (SELECT count(*)::integer FROM inserted_attachments) AS attachments_count
    FROM inserted_problem p
  `);
  if (rows.length !== 1 || Number((rows[0] as Record<string, unknown>).attachments_count ?? 0) !== input.attachments.length) {
    throw new EnterprisePersistenceUnavailable("Problem and attachment persistence were not fully acknowledged.");
  }
  const row = rows[0] as Record<string, unknown>;
  return {
    id: String(row.id),
    title: String(row.title),
    description: String(row.description),
    industry: String(row.industry),
    constraints: Array.isArray(row.constraints) ? row.constraints as string[] : [],
    status: parseEnterpriseProblemStatus(row.status),
    created_at: new Date(String(row.created_at)).toISOString(),
    attachments_count: Number(row.attachments_count ?? 0),
  };
}

export async function listEnterpriseProblems(
  principal: { tenantId: string; userId?: string },
  limit = 50,
): Promise<EnterpriseProblemRecord[]> {
  const sql = await database();
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const rows = await withTenantContext(sql, sql`SELECT set_config('app.tenant_id', ${principal.tenantId}, true)`, sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${principal.tenantId}, true) AS tenant_id
    )
    SELECT p.id, p.title, p.description, p.industry, p.constraints, p.status, p.created_at,
           p.submitted_by::text = ${principal.userId ?? ''} AS customer_trial_available,
           j.id AS solution_job_id, j.status AS solution_job_status,
           (SELECT count(*)::integer FROM solvex_enterprise.problem_attachments a
             WHERE a.tenant_id = p.tenant_id AND a.problem_id = p.id) AS attachments_count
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
    title: String(row.title),
    description: String(row.description),
    industry: String(row.industry),
    constraints: Array.isArray(row.constraints) ? row.constraints as string[] : [],
    status: parseEnterpriseProblemStatus(row.status),
    created_at: new Date(String(row.created_at)).toISOString(),
    solution_job_id: row.solution_job_id ? String(row.solution_job_id) : null,
    solution_job_status: row.solution_job_status ? String(row.solution_job_status) : null,
    customer_trial_available: row.customer_trial_available === true,
    attachments_count: Number(row.attachments_count ?? 0),
  }));
}

export async function probeEnterpriseDatabase(): Promise<{ ready: boolean; reason: "ready" | "credential_missing" | "schema_missing" | "probe_failed" }> {
  if (!process.env.SOLVEX_ENTERPRISE_DATABASE_URL) return { ready: false, reason: "credential_missing" };
  try {
    const sql = await database();
    const rows = await sql`
      SELECT 1 AS ok,
             to_regclass('solvex_enterprise.problem_submissions') AS intake,
             to_regclass('solvex_enterprise.solution_jobs') AS jobs,
             to_regclass('solvex_enterprise.problem_attachments') AS attachments
    `;
    const row = rows[0] as { ok?: number; intake?: string | null; jobs?: string | null; attachments?: string | null } | undefined;
    if (Number(row?.ok) === 1 && row?.intake && row?.jobs && row?.attachments) return { ready: true, reason: "ready" };
    return { ready: false, reason: "schema_missing" };
  } catch {
    return { ready: false, reason: "probe_failed" };
  }
}
