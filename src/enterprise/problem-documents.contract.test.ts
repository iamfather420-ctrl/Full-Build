import assert from "node:assert/strict";
import testCase from "node:test";
import {
  PROBLEM_DOCUMENT_MAX_FILE_BYTES,
  PROBLEM_DOCUMENT_MAX_FILES,
  PROBLEM_DOCUMENT_MAX_TOTAL_BYTES,
  detectProblemDocumentMime,
  validateProblemDocumentBatch,
} from "./problem-documents.js";

testCase("multipart intake contract matches public supporting-document bounds", () => {
  assert.equal(PROBLEM_DOCUMENT_MAX_FILES, 3);
  assert.equal(PROBLEM_DOCUMENT_MAX_FILE_BYTES, 512 * 1024);
  assert.equal(PROBLEM_DOCUMENT_MAX_TOTAL_BYTES, 600 * 1024);
});

testCase("ZIP/DOCX magic is not treated as an accepted MIME", () => {
  const zip = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
  assert.equal(detectProblemDocumentMime(zip), null);
  assert.throws(
    () => validateProblemDocumentBatch([{ filename: "terms.docx", bytes: zip }]),
    /accepted PDF, PNG, JPEG, TXT, or JSON/,
  );
});

testCase("rejects count, per-file, and aggregate oversize", () => {
  const txt = (n: number) => Buffer.from("x".repeat(n));
  assert.throws(
    () =>
      validateProblemDocumentBatch([
        { filename: "a.txt", bytes: txt(10) },
        { filename: "b.txt", bytes: txt(10) },
        { filename: "c.txt", bytes: txt(10) },
        { filename: "d.txt", bytes: txt(10) },
      ]),
    /at most 3/,
  );
  assert.throws(
    () => validateProblemDocumentBatch([{ filename: "big.txt", bytes: txt(512 * 1024 + 1) }]),
    /512 KiB/,
  );
  assert.throws(
    () =>
      validateProblemDocumentBatch([
        { filename: "a.txt", bytes: txt(400 * 1024) },
        { filename: "b.txt", bytes: txt(250 * 1024) },
      ]),
    /600 KiB/,
  );
});

testCase("accepts valid JSON and rejects invalid JSON signature as plain text mismatch on .json", () => {
  const good = Buffer.from('{"ok":true}');
  assert.equal(detectProblemDocumentMime(good), "application/json");
  validateProblemDocumentBatch([{ filename: "facts.json", bytes: good }]);
  const notJson = Buffer.from("not json at all");
  assert.equal(detectProblemDocumentMime(notJson), "text/plain");
  assert.throws(
    () => validateProblemDocumentBatch([{ filename: "facts.json", bytes: notJson }]),
    /accepted PDF/,
  );
});
