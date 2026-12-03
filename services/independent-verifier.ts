import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { assessEnterpriseVerificationInput, canonicalEnterpriseVerifierJson } from "../src/enterprise/independent-verifier.js";

type Row = Record<string, unknown>;
type BundleInput = { bundle: Row; evidence_bundle_sha256: string; source_artifact_base64: string };

const port = Number(process.env.PORT ?? 10002);
const verifierId = process.env.SOLVEX_VERIFIER_ID?.trim() ?? "";
const requestToken = process.env.SOLVEX_VERIFIER_REQUEST_TOKEN ?? "";
const verifierDatabaseUrl = process.env.SOLVEX_ENTERPRISE_VERIFIER_CONTROL_DATABASE_URL ?? "";

if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be an integer from 1 through 65535.");

function json(res: ServerResponse, status: number, value: Record<string, unknown>): void {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(value));
}

function configured(): boolean {
  return Boolean(verifierId && requestToken.length >= 32 && verifierDatabaseUrl.length > 20);
}

function authorized(req: IncomingMessage): boolean {
  const supplied = (req.headers.authorization ?? "").startsWith("Bearer ")
    ? (req.headers.authorization ?? "").slice(7).trim() : "";
  const a = Buffer.from(supplied);
  const b = Buffer.from(requestToken);
  return configured() && a.length === b.length && timingSafeEqual(a, b);
}

function isRecord(value: unknown): value is Row {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const part = Buffer.from(chunk);
    size += part.length;
    if (size > 28 * 1024 * 1024) throw new Error("Request exceeds 28 MiB.");
    chunks.push(part);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new Error("Request body is not valid JSON."); }
}

/**
 * The verifier uses its own Neon credential and tenant context to reload the
 * authoritative job, problem, artifact metadata and 21 stage receipts. Kinetic's
 * submitted bundle is only a claim to compare against this independent DB read.
 */
async function loadAuthoritativeBundle(input: unknown): Promise<Row | null> {
  if (!isRecord(input) || !isRecord(input.bundle)) return null;
  const tenantId = input.bundle.tenant_id;
  const jobId = input.bundle.job_id;
  if (typeof tenantId !== "string" || !tenantId.trim() ||
      typeof jobId !== "string" || !jobId.trim()) return null;

  const { neon } = await import("@neondatabase/serverless");
  const sql = neon(verifierDatabaseUrl);
  const rows = await sql`
    WITH tenant_context AS MATERIALIZED (
      SELECT set_config('app.tenant_id', ${tenantId}, true) AS tenant_id
    )
    SELECT j.id AS job_id, j.tenant_id, j.worker_id, j.status AS job_status,
           j.source_sha256,
           p.title AS problem_title, p.description AS problem_description,
           p.industry AS problem_industry, p.constraints AS problem_constraints,
           a.object_key, a.storage_profile, a.artifact_sha256, a.content_type, a.size_bytes,
           s.stage_number, s.stage_name, s.status, s.duration_ms,
           s.source_sha256 AS stage_source_sha256,
           s.customer_evidence, s.reason, s.recorded_at
      FROM solvex_enterprise.solution_jobs j
      CROSS JOIN tenant_context
      JOIN solvex_enterprise.problem_submissions p
        ON p.tenant_id = j.tenant_id AND p.id = j.problem_id
      JOIN solvex_enterprise.solution_job_artifacts a
        ON a.tenant_id = j.tenant_id AND a.solution_job_id = j.id
       AND a.artifact_sha256 = j.source_sha256
      JOIN solvex_enterprise.solution_job_stage_evidence s
        ON s.tenant_id = j.tenant_id AND s.solution_job_id = j.id
     WHERE j.tenant_id = tenant_context.tenant_id
       AND j.id = ${jobId}::uuid
       AND j.status = 'REVIEW_REQUIRED'
     ORDER BY s.stage_number
  `;
  if (rows.length !== 21 || rows.some((row: Row, index: number) =>
    Number(row.stage_number) !== index + 1 || row.status !== "PASSED" ||
    row.stage_source_sha256 !== rows[0]?.source_sha256)) return null;
  const first = rows[0] as Row;
  return {
    tenant_id: String(first.tenant_id),
    job_id: String(first.job_id),
    worker_id: String(first.worker_id),
    source_sha256: String(first.source_sha256),
    problem: {
      title: String(first.problem_title),
      description: String(first.problem_description),
      industry: String(first.problem_industry),
      constraints: Array.isArray(first.problem_constraints) ? first.problem_constraints : [],
    },
    artifact: {
      object_key: String(first.object_key),
      storage_profile: String(first.storage_profile),
      artifact_sha256: String(first.artifact_sha256),
      content_type: String(first.content_type),
      size_bytes: Number(first.size_bytes),
    },
    stages: rows.map((row: Row) => ({
      stage_number: Number(row.stage_number),
      stage_name: String(row.stage_name),
      status: String(row.status),
      duration_ms: Number(row.duration_ms),
      source_sha256: String(row.stage_source_sha256),
      customer_evidence: row.customer_evidence,
      reason: row.reason === null ? null : String(row.reason),
      recorded_at: row.recorded_at instanceof Date
        ? row.recorded_at.toISOString() : new Date(String(row.recorded_at)).toISOString(),
    })),
  };
}

const server = createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/healthz") {
    if (!configured()) return json(res, 503, {
      status: "BLOCKED",
      service: "solvex-independent-verifier",
      reason: "VERIFIER_ID_AUTH_TOKEN_OR_INDEPENDENT_DATABASE_NOT_CONFIGURED",
    });
    try {
      const { neon } = await import("@neondatabase/serverless");
      const sql = neon(verifierDatabaseUrl);
      await sql`SELECT 1 AS verifier_database_ready`;
      return json(res, 200, {
        status: "READY_FOR_TENANT_SCOPED_INTEGRITY_ASSESSMENT",
        service: "solvex-independent-verifier",
        verifier_id: verifierId,
        independent_database_read: "READY",
        factual_verification: "NOT_CONFIGURED",
        signing: "DISABLED",
      });
    } catch {
      return json(res, 503, { status: "BLOCKED", reason: "INDEPENDENT_DATABASE_UNAVAILABLE" });
    }
  }
  if (req.method !== "POST" || req.url !== "/verify") return json(res, 404, { state: "NOT_FOUND" });
  if (!configured()) return json(res, 503, { state: "VERIFIER_NOT_CONFIGURED" });
  if (!authorized(req)) return json(res, 401, { state: "VERIFIER_AUTHENTICATION_REQUIRED" });
  try {
    const input = await readBody(req);
    const authoritative = await loadAuthoritativeBundle(input);
    if (!authoritative || !isRecord(input) || !isRecord(input.bundle) ||
        canonicalEnterpriseVerifierJson(authoritative) !== canonicalEnterpriseVerifierJson(input.bundle)) {
      return json(res, 409, {
        state: "AUTHORITATIVE_TENANT_JOB_BUNDLE_MISMATCH",
        factual_verdict: "UNVERIFIED",
        release_authorization: "BLOCKED",
        attestation: "NOT_ISSUED",
      });
    }
    const assessment = assessEnterpriseVerificationInput(input, verifierId);
    return json(res, assessment.state === "ASSESSMENT_COMPLETE" ? 200 : 422, {
      ...assessment,
      checks: { ...assessment.checks, independent_database_bundle_match: "PASSED" },
    });
  } catch {
    return json(res, 503, {
      state: "INDEPENDENT_DATABASE_OR_VERIFICATION_FAILURE",
      factual_verdict: "UNVERIFIED",
      release_authorization: "BLOCKED",
      attestation: "NOT_ISSUED",
    });
  }
});

server.listen(port, "0.0.0.0", () => console.log(`independent verifier listening on ${port}; independent Neon read enabled; signing disabled`));
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => server.close(() => process.exit(0)));
}
