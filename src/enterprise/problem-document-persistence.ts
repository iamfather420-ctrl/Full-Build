import { randomUUID, createHash } from "node:crypto";
import { withTenantContext } from "./tenant-context.js";
import { createS3EnterpriseArtifactStore, type EnterpriseArtifactStore } from "./artifact-store.js";
import type { ValidatedProblemDocument } from "./problem-documents.js";

type PersistenceSql = ((strings: TemplateStringsArray, ...values: unknown[]) => PromiseLike<unknown>) & {
  transaction(queries: PromiseLike<unknown>[]): Promise<unknown[]>;
};
export interface ProblemDocumentPersistenceAdapters {
  database(scope: "runtime" | "worker"): Promise<PersistenceSql>;
  store(): EnterpriseArtifactStore;
}
const productionAdapters: ProblemDocumentPersistenceAdapters = {
  async database(scope) {
    const url = scope === "worker" ? process.env.SOLVEX_ENTERPRISE_WORKER_DATABASE_URL : process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
    if (!url) throw new Error(`Enterprise ${scope} persistence is not configured.`);
    const { neon } = await import("@neondatabase/serverless");
    return neon(url) as unknown as PersistenceSql;
  },
  store: () => createS3EnterpriseArtifactStore(),
};
export function problemDocumentDatabaseUrl(scope: "runtime" | "worker" = "worker"): string | undefined {
  return scope === "worker" ? process.env.SOLVEX_ENTERPRISE_WORKER_DATABASE_URL : process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
}
export interface ProblemSupportingDocumentReceipt {
  id: string; problem_id: string; filename: string; mime_type: string; size_bytes: number;
  original_sha256: string; extraction_status: string; extracted_sha256: string | null;
  inclusion: "NOT_STARTED"; independent_verification: "NOT_PERFORMED"; job_id: string | null;
}
type ProblemInput = { title: string; description: string; industry: string; constraints: string[]; expectedOutcome?: string | null };

export async function createEnterpriseProblemWithSupportingDocuments(
  principal: { tenantId: string; userId: string }, input: ProblemInput, docs: ValidatedProblemDocument[],
  adapters: ProblemDocumentPersistenceAdapters = productionAdapters,
) {
  const problemId = randomUUID(), store = adapters.store();
  const stored: Array<{ id: string; original: string | null; extracted: string | null }> = [];
  try {
    for (const doc of docs) {
      const id = randomUUID(), entry = { id, original: null as string | null, extracted: null as string | null };
      stored.push(entry);
      const original = await store.putProblemObject({
        tenantId: principal.tenantId, problemId, attachmentId: id, kind: "original",
        content: doc.bytes, contentType: doc.mimeType,
      });
      entry.original = original.objectKey;
      if (original.sha256 !== doc.sha256) throw new Error("Stored original digest mismatch.");
      if (doc.extractedText !== null) {
        const bytes = Buffer.from(doc.extractedText, "utf8");
        const extracted = await store.putProblemObject({
          tenantId: principal.tenantId, problemId, attachmentId: id, kind: "extracted",
          content: bytes, contentType: "text/plain",
        });
        entry.extracted = extracted.objectKey;
        const digest = createHash("sha256").update(bytes).digest("hex");
        if (extracted.sha256 !== digest || doc.extractedSha256 !== digest) throw new Error("Stored extracted digest mismatch.");
      }
    }
    const sql = await adapters.database("runtime");
    const context = sql`SELECT set_config('app.tenant_id',${principal.tenantId},true)`;
    const problem = sql`INSERT INTO solvex_enterprise.problem_submissions
      (id,tenant_id,submitted_by,title,description,industry,constraints,status,expected_outcome)
      VALUES (${problemId}::uuid,${principal.tenantId},${principal.userId},${input.title},${input.description},
      ${input.industry},${JSON.stringify(input.constraints)}::jsonb,'RECEIVED',${input.expectedOutcome ?? null})
      RETURNING id,title,description,industry,constraints,status,created_at`;
    const documents = docs.map((doc, index) => sql`INSERT INTO solvex_enterprise.problem_supporting_documents
      (id,tenant_id,problem_id,original_filename,detected_mime_type,file_size_bytes,original_sha256,
       original_storage_key,extraction_status,extracted_storage_key,extracted_sha256,processed_at)
      VALUES (${stored[index].id}::uuid,${principal.tenantId},${problemId}::uuid,${doc.filename},${doc.mimeType},
      ${doc.sizeBytes},${doc.sha256},${stored[index].original},${doc.extractionStatus},${stored[index].extracted},
      ${doc.extractedSha256},${doc.extractionStatus === "EXTRACTED" ? new Date() : null})`);
    const results = await sql.transaction([context, problem, ...documents]);
    const row = (results[1] as Array<Record<string, unknown>>)?.[0];
    if (!row) throw new Error("Problem persistence did not return a record.");
    return {
      problem: {
        id: String(row.id), title: String(row.title), description: String(row.description),
        industry: String(row.industry), constraints: row.constraints, status: row.status,
        created_at: new Date(String(row.created_at)).toISOString(),
      },
      receipt: docs.map((doc, index) => ({
        id: stored[index].id, problem_id: problemId, filename: doc.filename, mime_type: doc.mimeType,
        size_bytes: doc.sizeBytes, original_sha256: doc.sha256, extraction_status: doc.extractionStatus,
        extracted_sha256: doc.extractedSha256, inclusion: "NOT_STARTED" as const,
        independent_verification: "NOT_PERFORMED" as const, job_id: null,
      })),
    };
  } catch (error) {
    await Promise.allSettled(stored.flatMap(item => [
      ...(item.original ? [store.deleteProblemObject({ tenantId: principal.tenantId, problemId, attachmentId: item.id, kind: "original", objectKey: item.original })] : []),
      ...(item.extracted ? [store.deleteProblemObject({ tenantId: principal.tenantId, problemId, attachmentId: item.id, kind: "extracted", objectKey: item.extracted })] : []),
    ]));
    throw error;
  }
}

export async function attachEnterpriseProblemSupportingDocumentsToJob(
  principal: { tenantId: string; problemId: string; jobId: string },
  adapters: ProblemDocumentPersistenceAdapters = productionAdapters,
): Promise<{ total: number; associated: number }> {
  const sql = await adapters.database("runtime");
  const rows = await withTenantContext(
    sql,
    sql`SELECT set_config('app.tenant_id',${principal.tenantId},true)`,
    sql`WITH target AS MATERIALIZED (
      SELECT id FROM solvex_enterprise.problem_supporting_documents
      WHERE tenant_id=${principal.tenantId} AND problem_id=${principal.problemId}::uuid
    ),
    updated AS (
      UPDATE solvex_enterprise.problem_supporting_documents d
         SET solution_job_id=${principal.jobId}::uuid
        FROM target t
       WHERE d.id=t.id
         AND d.tenant_id=${principal.tenantId}
         AND d.problem_id=${principal.problemId}::uuid
         AND (d.solution_job_id IS NULL OR d.solution_job_id=${principal.jobId}::uuid)
      RETURNING d.id
    )
    SELECT (SELECT count(*) FROM target)::integer AS total,
           (SELECT count(*) FROM updated)::integer AS associated`,
  );
  const row = (rows as Array<Record<string, unknown>>)[0];
  const total = Number(row?.total);
  const associated = Number(row?.associated);
  if (!row || !Number.isSafeInteger(total) || !Number.isSafeInteger(associated) || total !== associated) {
    throw new Error("Supporting-document job association is incomplete or belongs to another job.");
  }
  return { total, associated };
}

export async function listEnterpriseProblemSupportingDocumentReceipts(
  principal: { tenantId: string; problemId: string },
  adapters: ProblemDocumentPersistenceAdapters = productionAdapters,
): Promise<ProblemSupportingDocumentReceipt[] | null> {
  const sql = await adapters.database("runtime");
  const rows = await withTenantContext(
    sql, sql`SELECT set_config('app.tenant_id',${principal.tenantId},true)`,
    sql`SELECT p.id AS visible_problem_id,d.id,d.problem_id,d.original_filename,d.detected_mime_type,
      d.file_size_bytes,d.original_sha256,d.extraction_status,d.extracted_sha256,d.solution_job_id,
      COALESCE(receipt.item->>'inclusion_status',
        CASE WHEN d.solution_job_id IS NULL THEN 'NOT_STARTED'
             ELSE 'PENDING_KINETIC_CONFIRMATION' END) AS inclusion_status
      FROM solvex_enterprise.problem_submissions p
      LEFT JOIN solvex_enterprise.problem_supporting_documents d
        ON d.tenant_id=p.tenant_id AND d.problem_id=p.id
      LEFT JOIN solvex_enterprise.solution_jobs job
        ON job.tenant_id=d.tenant_id AND job.id=d.solution_job_id
      LEFT JOIN solvex_enterprise.solution_job_stage_evidence stage1
        ON stage1.tenant_id=job.tenant_id
       AND stage1.solution_job_id=job.id
       AND stage1.stage_number=1
       AND stage1.source_sha256=job.source_sha256
      LEFT JOIN LATERAL (
        SELECT item
          FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(stage1.customer_evidence->'supporting_documents')='array'
                 THEN stage1.customer_evidence->'supporting_documents'
                 ELSE '[]'::jsonb END
          ) item
         WHERE item->>'id'=d.id::text
         LIMIT 1
      ) receipt ON true
      WHERE p.tenant_id=${principal.tenantId} AND p.id=${principal.problemId}::uuid
      ORDER BY d.created_at`,
  );
  const records = rows as Array<Record<string, unknown>>;
  if (!records.length) return null;
  return records.filter(row => row.id).map(row => ({
    id: String(row.id), problem_id: String(row.problem_id), filename: String(row.original_filename),
    mime_type: String(row.detected_mime_type), size_bytes: Number(row.file_size_bytes),
    original_sha256: String(row.original_sha256), extraction_status: String(row.extraction_status),
    extracted_sha256: row.extracted_sha256 ? String(row.extracted_sha256) : null,
    inclusion: String(row.inclusion_status ?? (row.solution_job_id ? "PENDING_KINETIC_CONFIRMATION" : "NOT_STARTED")),
    independent_verification: "NOT_PERFORMED",
    job_id: row.solution_job_id ? String(row.solution_job_id) : null,
  }));
}

export async function loadEnterpriseProblemSupportingDocumentsForWorker(
  principal: { tenantId: string; problemId: string; jobId?: string }, scope: "runtime" | "worker" = "worker",
  adapters: ProblemDocumentPersistenceAdapters = productionAdapters,
) {
  const sql = await adapters.database(scope);
  const rows = await withTenantContext(
    sql, sql`SELECT set_config('app.tenant_id',${principal.tenantId},true)`,
    sql`SELECT id,problem_id,solution_job_id,original_filename,detected_mime_type,file_size_bytes,original_sha256,
      original_storage_key,extraction_status,extracted_storage_key,extracted_sha256
      FROM solvex_enterprise.problem_supporting_documents
      WHERE tenant_id=${principal.tenantId} AND problem_id=${principal.problemId}::uuid ORDER BY created_at`,
  );
  const store = adapters.store(), result = [];
  for (const raw of rows as Array<Record<string, unknown>>) {
    const id = String(raw.id);
    if (String(raw.problem_id) !== principal.problemId) throw new Error("Supporting-document problem association failed.");
    if (principal.jobId && String(raw.solution_job_id ?? "") !== principal.jobId) {
      throw new Error("Supporting-document solution-job association failed.");
    }
    const common = { tenantId: principal.tenantId, problemId: principal.problemId, attachmentId: id };
    const original = await store.getProblemObject({
      ...common, kind: "original", objectKey: String(raw.original_storage_key),
      expectedSha256: String(raw.original_sha256),
    });
    if (original.length !== Number(raw.file_size_bytes) ||
        createHash("sha256").update(original).digest("hex") !== String(raw.original_sha256)) {
      throw new Error("Supporting-document original size or integrity check failed.");
    }
    let extractedText: string | null = null;
    if (raw.extraction_status === "EXTRACTED") {
      if (!raw.extracted_storage_key || !raw.extracted_sha256) throw new Error("Supporting-document extracted content association is incomplete.");
      const bytes = await store.getProblemObject({
        ...common, kind: "extracted", objectKey: String(raw.extracted_storage_key),
        expectedSha256: String(raw.extracted_sha256),
      });
      if (createHash("sha256").update(bytes).digest("hex") !== String(raw.extracted_sha256)) {
        throw new Error("Supporting-document extracted content integrity check failed.");
      }
      try { extractedText = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
      catch { throw new Error("Supporting-document extracted content is not valid UTF-8."); }
    } else if (raw.extracted_storage_key || raw.extracted_sha256) {
      throw new Error("Supporting-document extraction metadata is inconsistent.");
    }
    result.push({
      id, problemId: principal.problemId, filename: String(raw.original_filename),
      mimeType: String(raw.detected_mime_type), sizeBytes: Number(raw.file_size_bytes),
      sha256: String(raw.original_sha256), extractionStatus: String(raw.extraction_status),
      extractedSha256: raw.extracted_sha256 ? String(raw.extracted_sha256) : null, extractedText,
    });
  }
  return result;
}
