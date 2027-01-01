import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import test from "node:test";
import { MULTIPART_REQUEST_MAX_BYTES, parseProblemMultipart } from "./problem-document-multipart.js";

const boundary = "solvex-supporting-documents-test-boundary";
function request(files: Array<{ name?: string; filename: string; type?: string; body: Buffer }>, fields: Array<[string, string]> = []) {
  const chunks: Buffer[] = [];
  for (const [name, value] of fields) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  }
  for (const file of files) {
    chunks.push(Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${file.name ?? "supporting_documents"}"; filename="${file.filename}"\r\nContent-Type: ${file.type ?? "text/plain"}\r\n\r\n`),
      file.body,
      Buffer.from("\r\n"),
    ]));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  const req = new PassThrough() as PassThrough & { headers: Record<string, string> };
  req.headers = { "content-type": `multipart/form-data; boundary=${boundary}` };
  queueMicrotask(() => {
    for (const chunk of chunks) req.write(chunk);
    req.end();
  });
  return req as never;
}

test("multipart parser accepts bounded supporting documents and ordinary problem fields", async () => {
  const parsed = await parseProblemMultipart(request(
    [{ filename: "evidence.txt", body: Buffer.from("supplier mismatch") }],
    [["title", "Test problem"], ["industry", "Operations"], ["description", "A reproducible test"]],
  ));
  assert.equal(parsed.fields.title, "Test problem");
  assert.equal(parsed.files.length, 1);
  assert.equal(parsed.files[0].filename, "evidence.txt");
  assert.equal(parsed.files[0].bytes.toString(), "supplier mismatch");
});

test("multipart parser accepts all six engineering intake fields and three supporting documents", async () => {
  const engineering_spec = JSON.stringify({
    businessProblemTitle: "Test problem", industry: "Operations",
    completeProblemDescription: "A complete problem description.",
    operatingEnvironment: "Test environment.", requiredSystemCapabilities: "Required capabilities.",
    requiredInputsDataSources: "Required inputs.", processingDecisionLogic: "Processing logic.",
    integrationInterfaceRequirements: "Integration requirements.", securityPrivacyAuthorization: "Security requirements.",
    functionalRequirements: "Functional requirements.", nonfunctionalRequirements: "Nonfunctional requirements.",
    constraintsProhibitedBehaviors: "Constraints.", failureHandlingRecovery: "Failure handling.",
    requiredOutputsDeliverables: "Deliverables.", verificationAcceptanceCriteria: "Acceptance criteria.",
    productionDeploymentRequirements: "Deployment requirements.", finalEndResult: "Final result.",
  });
  const parsed = await parseProblemMultipart(request(
    [
      { filename: "one.txt", body: Buffer.from("one") },
      { filename: "two.txt", body: Buffer.from("two") },
      { filename: "three.txt", body: Buffer.from("three") },
    ],
    [
      ["title", "Test problem"], ["industry", "Operations"],
      ["description", "A complete problem description."], ["constraints", "[]"],
      ["expected_outcome", "Final result."], ["engineering_spec", engineering_spec],
    ],
  ));
  assert.equal(parsed.files.length, 3);
  assert.equal(JSON.parse(parsed.fields.engineering_spec).businessProblemTitle, "Test problem");
  assert.equal(parsed.fields.expected_outcome, "Final result.");
});

test("multipart parser rejects an oversized structured engineering field", async () => {
  await assert.rejects(
    parseProblemMultipart(request([], [["engineering_spec", "x".repeat(24_001)]])),
    /Unexpected or oversized form field/,
  );
});

test("multipart parser rejects a file larger than 512 KiB while streaming", async () => {
  await assert.rejects(
    parseProblemMultipart(request([{ filename: "oversized.txt", body: Buffer.alloc(512 * 1024 + 1, 0x61) }])),
    /512 KiB/,
  );
});

test("multipart parser rejects aggregate supporting documents above 600 KiB", async () => {
  await assert.rejects(
    parseProblemMultipart(request([
      { filename: "a.txt", body: Buffer.alloc(350 * 1024, 0x61) },
      { filename: "b.txt", body: Buffer.alloc(300 * 1024, 0x62) },
    ])),
    /600 KiB/,
  );
});

test("multipart parser rejects more than three supporting documents", async () => {
  await assert.rejects(
    parseProblemMultipart(request(Array.from({ length: 4 }, (_, i) => ({
      filename: `file-${i}.txt`, body: Buffer.from("x"),
    })))),
    /3 supporting documents/,
  );
});

test("multipart parser rejects unknown fields and file field names", async () => {
  await assert.rejects(parseProblemMultipart(request([], [["unexpected", "value"]])), /Unexpected or oversized form field/);
  await assert.rejects(
    parseProblemMultipart(request([{ name: "other_file", filename: "x.txt", body: Buffer.from("x") }])),
    /Unexpected file field/,
  );
});

test("multipart parser rejects wire payloads above the 768 KiB request ceiling", async () => {
  assert.equal(MULTIPART_REQUEST_MAX_BYTES, 768 * 1024);
  const req = new PassThrough() as PassThrough & { headers: Record<string, string> };
  req.headers = { "content-type": `multipart/form-data; boundary=${boundary}` };
  const pending = parseProblemMultipart(req as never);
  // Emit more than 768 KiB of raw request bytes without a complete valid body.
  const chunk = Buffer.alloc(64 * 1024, 0x61);
  for (let i = 0; i < 13; i++) req.write(chunk);
  req.end();
  await assert.rejects(pending, /768 KiB/);
});

test("multipart parser rejects malformed boundaries", async () => {
  const req = new PassThrough() as PassThrough & { headers: Record<string, string> };
  req.headers = { "content-type": `multipart/form-data; boundary=${boundary}` };
  const pending = parseProblemMultipart(req as never);
  queueMicrotask(() => {
    req.write(Buffer.from("not-a-valid-multipart-payload"));
    req.end();
  });
  await assert.rejects(pending, /Malformed multipart|Unexpected|form field/);
});
