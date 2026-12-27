import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import express from "express";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { PassThrough } from "node:stream";
import type { Request } from "express";
import { parseProblemMultipart } from "./problem-document-multipart.js";
import { prepareProblemDocument, validateProblemDocumentBatch } from "./problem-documents.js";
import { createEnterpriseProblemIntakeHandler, resolveEnterprisePrincipal } from "./http.js";
import type { EnterpriseArtifactStore } from "./artifact-store.js";
import {
  attachEnterpriseProblemSupportingDocumentsToJob,
  createEnterpriseProblemWithSupportingDocuments,
  listEnterpriseProblemSupportingDocumentReceipts,
  loadEnterpriseProblemSupportingDocumentsForWorker,
  type ProblemDocumentPersistenceAdapters,
} from "./problem-document-persistence.js";
import type { ValidatedProblemDocument } from "./problem-documents.js";

type Query = { text: string; values: unknown[] };
type Row = Record<string, unknown>;
function memoryHarness() {
  const objects = new Map<string, Buffer>();
  const problems = new Map<string, Row>();
  const documents: Row[] = [];
  const stageEvidence: Row[] = [];
  const sql = Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) =>
      Promise.resolve({ text: strings.join("$?"), values } satisfies Query),
    {
      async transaction(queries: PromiseLike<unknown>[]) {
        const results: unknown[] = [];
        for (const pending of queries) {
          const query = await pending as Query;
          if (query.text.includes("INSERT INTO solvex_enterprise.problem_submissions")) {
            const [id, tenantId, , title, description, industry, constraints, status] = query.values;
            const row = { id, tenant_id: tenantId, title, description, industry, constraints: JSON.parse(String(constraints)), status: "RECEIVED", created_at: new Date("2026-01-01T00:00:00.000Z") };
            problems.set(String(id), row);
            results.push([row]);
          } else if (query.text.includes("INSERT INTO solvex_enterprise.problem_supporting_documents")) {
            const [id, tenantId, problemId, filename, mimeType, sizeBytes, originalSha, originalKey, extractionStatus, extractedKey, extractedSha] = query.values;
            documents.push({
              id, tenant_id: tenantId, problem_id: problemId, solution_job_id: null, original_filename: filename,
              detected_mime_type: mimeType, file_size_bytes: sizeBytes, original_sha256: originalSha,
              original_storage_key: originalKey, extraction_status: extractionStatus,
              extracted_storage_key: extractedKey, extracted_sha256: extractedSha,
            });
            results.push([]);
          } else if (query.text.includes("UPDATE solvex_enterprise.problem_supporting_documents")) {
            const tenantId = String(query.values[0]), problemId = String(query.values[1]), jobId = String(query.values[2]);
            const target = documents.filter(row => row.tenant_id === tenantId && row.problem_id === problemId);
            const updatable = target.filter(row => row.solution_job_id == null || row.solution_job_id === jobId);
            for (const row of updatable) row.solution_job_id = jobId;
            results.push([{ total: target.length, associated: updatable.length }]);
          } else if (query.text.includes("FROM solvex_enterprise.problem_supporting_documents")) {
            const tenantId = String(query.values[0]), problemId = String(query.values[1]);
            results.push(documents.filter(row => row.tenant_id === tenantId && row.problem_id === problemId));
          } else if (query.text.includes("LEFT JOIN solvex_enterprise.problem_supporting_documents")) {
            const tenantId = String(query.values[0]), problemId = String(query.values[1]);
            if (!problems.has(problemId) || problems.get(problemId)?.tenant_id !== tenantId) results.push([]);
            else results.push(documents.filter(row => row.tenant_id === tenantId && row.problem_id === problemId).map(row => {
              const stage = stageEvidence.find(item =>
                item.tenant_id === tenantId && item.solution_job_id === row.solution_job_id && item.stage_number === 1);
              const receipts = (stage?.customer_evidence as { supporting_documents?: Array<{ id?: string; inclusion_status?: string }> } | undefined)?.supporting_documents ?? [];
              const receipt = receipts.find(item => item.id === row.id);
              return {
                ...row, visible_problem_id: problemId,
                inclusion_status: receipt?.inclusion_status ?? (row.solution_job_id ? "PENDING_KINETIC_CONFIRMATION" : "NOT_STARTED"),
              };
            }));
          } else {
            results.push([]);
          }
        }
        return results;
      },
    },
  );
  const store: EnterpriseArtifactStore = {
    async put() { throw new Error("not used"); },
    async get() { throw new Error("not used"); },
    async putProblemObject(input) {
      const tenantPrefix = createHash("sha256").update(input.tenantId).digest("hex").slice(0, 32);
      const objectKey = `tenant-${tenantPrefix}/problems/${input.problemId}/supporting-documents/${input.attachmentId}/${input.kind}`;
      const bytes = Buffer.from(input.content);
      objects.set(objectKey, bytes);
      return { objectKey, sha256: createHash("sha256").update(bytes).digest("hex"), sizeBytes: bytes.length };
    },
    async getProblemObject(input) {
      const tenantPrefix = createHash("sha256").update(input.tenantId).digest("hex").slice(0, 32);
      const expectedKey = `tenant-${tenantPrefix}/problems/${input.problemId}/supporting-documents/${input.attachmentId}/${input.kind}`;
      assert.equal(input.objectKey, expectedKey, "object key must be bound to tenant/problem/document");
      const bytes = objects.get(expectedKey);
      if (!bytes) throw new Error("object missing");
      assert.equal(createHash("sha256").update(bytes).digest("hex"), input.expectedSha256, "object digest must match database receipt");
      return Buffer.from(bytes);
    },
    async deleteProblemObject(input) { objects.delete(input.objectKey); },
  };
  const adapters: ProblemDocumentPersistenceAdapters = {
    async database() { return sql as never; },
    store: () => store,
  };
  return { adapters, objects, problems, documents, stageEvidence };
}

function document(): ValidatedProblemDocument {
  const bytes = Buffer.from("supplier mismatch evidence", "utf8");
  const extractedText = "supplier mismatch";
  return {
    filename: "evidence.txt", mimeType: "text/plain", sizeBytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    extractedText, extractedSha256: createHash("sha256").update(extractedText).digest("hex"),
    extractionStatus: "EXTRACTED", bytes,
  };
}

test("supporting-document lifecycle persists private objects and tenant-bound metadata, then worker reads verified content", async () => {
  const h = memoryHarness();
  const principal = { tenantId: "tenant-a", userId: "user-a" };
  const saved = await createEnterpriseProblemWithSupportingDocuments(principal, {
    title: "Supplier mismatch", description: "A test intake", industry: "Operations",
    constraints: ["no external dependency"],
  }, [document()], h.adapters);

  assert.equal(saved.problem.status, "RECEIVED");
  assert.equal(saved.receipt.length, 1);
  assert.equal(saved.receipt[0].problem_id, saved.problem.id);
  assert.equal(saved.receipt[0].inclusion, "NOT_STARTED");
  assert.equal(saved.receipt[0].independent_verification, "NOT_PERFORMED");
  assert.equal(saved.receipt[0].job_id, null);
  assert.equal(h.objects.size, 2, "original and extracted text are private stored objects");
  assert.equal(h.documents.length, 1);
  assert.equal(h.documents[0].tenant_id, principal.tenantId);
  assert.equal(h.documents[0].problem_id, saved.problem.id);

  const workerReadback = await loadEnterpriseProblemSupportingDocumentsForWorker({
    tenantId: principal.tenantId, problemId: saved.problem.id,
  }, "worker", h.adapters);
  assert.equal(workerReadback.length, 1);
  assert.equal(workerReadback[0].extractedText, "supplier mismatch");
  assert.equal(workerReadback[0].sha256, saved.receipt[0].original_sha256);

  const jobId = "423e4567-e89b-42d3-a456-426614174000";
  assert.deepEqual(await attachEnterpriseProblemSupportingDocumentsToJob({
    tenantId: principal.tenantId, problemId: saved.problem.id, jobId,
  }, h.adapters), { total: 1, associated: 1 });
  assert.equal(h.documents[0].solution_job_id, jobId);
  const jobBoundReadback = await loadEnterpriseProblemSupportingDocumentsForWorker({
    tenantId: principal.tenantId, problemId: saved.problem.id, jobId,
  }, "worker", h.adapters);
  assert.equal(jobBoundReadback.length, 1);
  await assert.rejects(loadEnterpriseProblemSupportingDocumentsForWorker({
    tenantId: principal.tenantId, problemId: saved.problem.id, jobId: "523e4567-e89b-42d3-a456-426614174000",
  }, "worker", h.adapters), /solution-job association/);

  const pendingReceipts = await listEnterpriseProblemSupportingDocumentReceipts({
    tenantId: principal.tenantId, problemId: saved.problem.id,
  }, h.adapters);
  assert.equal(pendingReceipts?.[0].inclusion, "PENDING_KINETIC_CONFIRMATION");
  h.stageEvidence.push({
    tenant_id: principal.tenantId,
    solution_job_id: jobId,
    stage_number: 1,
    customer_evidence: { supporting_documents: [{
      id: saved.receipt[0].id,
      inclusion_status: "INCLUDED_IN_KINETIC_JOB",
      included_in_solution_job: true,
    }] },
  });
  const receipts = await listEnterpriseProblemSupportingDocumentReceipts({
    tenantId: principal.tenantId, problemId: saved.problem.id,
  }, h.adapters);
  assert.equal(receipts?.length, 1);
  assert.equal(receipts?.[0].id, saved.receipt[0].id);
  assert.equal(receipts?.[0].job_id, jobId);
  assert.equal(receipts?.[0].inclusion, "INCLUDED_IN_KINETIC_JOB");
  assert.equal(await listEnterpriseProblemSupportingDocumentReceipts({
    tenantId: "tenant-b", problemId: saved.problem.id,
  }, h.adapters), null);
  assert.deepEqual(await loadEnterpriseProblemSupportingDocumentsForWorker({
    tenantId: "tenant-b", problemId: saved.problem.id,
  }, "worker", h.adapters), []);
});

test("authenticated Express multipart route persists supporting documents and binds their worker receipt to a solution job", async () => {
  const h = memoryHarness();
  const app = express();
  app.use((req, _res, next) => {
    const verified = req as unknown as {
      isAuthenticated: () => boolean;
      user: { id: string };
      tenantClaims: { user_id: string; tenant_id: string; role: string };
    };
    verified.isAuthenticated = () => true;
    verified.user = { id: "user-route" };
    verified.tenantClaims = { user_id: "user-route", tenant_id: "tenant-route", role: "OWNER" };
    next();
  });
  app.post("/problems", createEnterpriseProblemIntakeHandler({
    createWithDocuments: (principal, input, docs) =>
      createEnterpriseProblemWithSupportingDocuments(principal, input, docs, h.adapters),
  }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  try {
    const address = server.address() as AddressInfo;
    const form = new FormData();
    form.set("title", "HTTP multipart problem");
    form.set("description", "Authenticated route-to-worker receipt test");
    form.set("industry", "Operations");
    form.set("constraints", JSON.stringify(["tenant scoped", "bounded"]));
    form.append("supporting_documents", new Blob(["route supplied evidence"], { type: "text/plain" }), "route-evidence.txt");

    const response = await fetch(`http://127.0.0.1:${address.port}/problems`, {
      method: "POST",
      body: form,
    });
    const body = await response.json() as {
      state: string;
      problem: { id: string; status: string };
      supporting_documents: Array<{ id: string; job_id: string | null; inclusion: string; independent_verification: string }>;
      solution_generation: string;
    };
    assert.equal(response.status, 201);
    assert.equal(body.state, "PERSISTED_CUSTOMER_TRIAL_AVAILABLE");
    assert.equal(body.problem.status, "RECEIVED");
    assert.equal(body.solution_generation, "NOT_STARTED");
    assert.equal(body.supporting_documents.length, 1);
    assert.equal(body.supporting_documents[0].job_id, null);
    assert.equal(body.supporting_documents[0].inclusion, "NOT_STARTED");
    assert.equal(body.supporting_documents[0].independent_verification, "NOT_PERFORMED");
    assert.equal(h.objects.size, 2, "the original upload and extracted text are privately persisted");

    const jobId = "623e4567-e89b-42d3-a456-426614174000";
    assert.deepEqual(await attachEnterpriseProblemSupportingDocumentsToJob({
      tenantId: "tenant-route", problemId: body.problem.id, jobId,
    }, h.adapters), { total: 1, associated: 1 });
    const worker = await loadEnterpriseProblemSupportingDocumentsForWorker({
      tenantId: "tenant-route", problemId: body.problem.id, jobId,
    }, "worker", h.adapters);
    assert.equal(worker.length, 1);
    assert.equal(worker[0].extractedText, "route supplied evidence");
    const receipts = await listEnterpriseProblemSupportingDocumentReceipts({
      tenantId: "tenant-route", problemId: body.problem.id,
    }, h.adapters);
    assert.equal(receipts?.[0].job_id, jobId);
    assert.equal(receipts?.[0].inclusion, "PENDING_KINETIC_CONFIRMATION");
    assert.equal(await listEnterpriseProblemSupportingDocumentReceipts({
      tenantId: "other-tenant", problemId: body.problem.id,
    }, h.adapters), null);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test("worker readback rejects tampered stored originals instead of returning them", async () => {
  const h = memoryHarness();
  const saved = await createEnterpriseProblemWithSupportingDocuments({
    tenantId: "tenant-a", userId: "user-a",
  }, { title: "Integrity", description: "Tamper test", industry: "Operations", constraints: [] }, [document()], h.adapters);
  const key = String(h.documents[0].original_storage_key);
  h.objects.set(key, Buffer.from("tampered"));
  await assert.rejects(loadEnterpriseProblemSupportingDocumentsForWorker({
    tenantId: "tenant-a", problemId: saved.problem.id,
  }, "worker", h.adapters), /digest/);
});


test("tenant-authenticated multipart intake pipeline carries uploaded bytes through extraction, persistence, and worker readback", async () => {
  const boundary = "solvex-lifecycle-boundary";
  const fileBytes = Buffer.from("supplier mismatch from multipart", "utf8");
  const chunks = [
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\nMultipart problem\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="description"\r\n\r\nHTTP lifecycle test\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="industry"\r\n\r\nOperations\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="constraints"\r\n\r\n["bounded"]\r\n`),
    Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="supporting_documents"; filename="multipart.txt"\r\nContent-Type: text/plain\r\n\r\n`),
      fileBytes, Buffer.from("\r\n"),
    ]),
    Buffer.from(`--${boundary}--\r\n`),
  ];
  const request = new PassThrough() as PassThrough & { headers: Record<string, string> };
  request.headers = { "content-type": `multipart/form-data; boundary=${boundary}` };
  const principal = resolveEnterprisePrincipal({
    isAuthenticated: () => true,
    user: { id: "user-http" },
    tenantClaims: { user_id: "user-http", tenant_id: "tenant-http", role: "OWNER" },
  } as unknown as Request);
  assert.deepEqual(principal, { userId: "user-http", tenantId: "tenant-http", role: "OWNER" });

  const pending = parseProblemMultipart(request as never);
  queueMicrotask(() => { for (const chunk of chunks) request.write(chunk); request.end(); });
  const parsed = await pending;
  const constraints = JSON.parse(parsed.fields.constraints ?? "[]");
  assert.deepEqual(constraints, ["bounded"]);
  validateProblemDocumentBatch(parsed.files);
  const prepared = await Promise.all(parsed.files.map(file => prepareProblemDocument(file)));
  assert.equal(prepared[0].extractedText, "supplier mismatch from multipart");

  const h = memoryHarness();
  const saved = await createEnterpriseProblemWithSupportingDocuments({
    tenantId: principal!.tenantId, userId: principal!.userId,
  }, {
    title: parsed.fields.title!, description: parsed.fields.description!,
    industry: parsed.fields.industry!, constraints,
  }, prepared, h.adapters);
  const worker = await loadEnterpriseProblemSupportingDocumentsForWorker({
    tenantId: principal!.tenantId, problemId: saved.problem.id,
  }, "worker", h.adapters);
  assert.equal(saved.receipt[0].filename, "multipart.txt");
  assert.equal(worker[0].extractedText, "supplier mismatch from multipart");
  assert.equal(saved.receipt[0].independent_verification, "NOT_PERFORMED");
  assert.equal(saved.receipt[0].job_id, null);
});
