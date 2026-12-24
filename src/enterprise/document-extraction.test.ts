import assert from "node:assert/strict";
import testCase from "node:test";
import { extractEnterpriseProblemDocument } from "./document-extraction.js";

const ocr = { async extractText() { return "recognized image text"; } };
const png = Uint8Array.from([137,80,78,71,13,10,26,10,0]);
const jpeg = Uint8Array.from([0xff,0xd8,0xff,0xd9]);

testCase("extracts UTF-8 TXT and valid JSON only", async () => {
  const text = await extractEnterpriseProblemDocument({ filename: "facts.txt", mimeType: "text/plain", bytes: Buffer.from("Supplier delay report") });
  assert.equal(text.kind, "txt");
  assert.equal(text.text, "Supplier delay report");
  const json = await extractEnterpriseProblemDocument({ filename: "facts.json", mimeType: "application/json", bytes: Buffer.from('{"delay_days":4}') });
  assert.equal(json.kind, "json");
  assert.match(json.text, /delay_days/);
  await assert.rejects(extractEnterpriseProblemDocument({ filename: "bad.json", mimeType: "application/json", bytes: Buffer.from("{invalid") }), /valid JSON/);
});

testCase("extracts basic PDF text-showing operators", async () => {
  const bytes = Buffer.from(["%PDF-1.4", "1 0 obj", "<< /Length 44 >>", "stream", "BT (Invoice total 42) Tj ET", "endstream", "endobj", "%%EOF"].join("\n"));
  const result = await extractEnterpriseProblemDocument({ filename: "invoice.pdf", mimeType: "application/pdf", bytes });
  assert.match(result.text, /Invoice total 42/);
});

testCase("accepts PNG and JPEG OCR only when signatures match", async () => {
  const pngResult = await extractEnterpriseProblemDocument({ filename: "scan.png", mimeType: "image/png", bytes: png, localImageOcr: ocr });
  assert.equal(pngResult.extraction, "OCR");
  const jpegResult = await extractEnterpriseProblemDocument({ filename: "scan.jpg", mimeType: "image/jpeg", bytes: jpeg, localImageOcr: ocr });
  assert.equal(jpegResult.extraction, "OCR");
  await assert.rejects(extractEnterpriseProblemDocument({ filename: "fake.png", mimeType: "image/png", bytes: Buffer.from("not png"), localImageOcr: ocr }), /signature/);
});

testCase("rejects retired DOCX, CSV, WEBP and unsupported MIME types", async () => {
  const zip = Buffer.from([0x50,0x4b,0x03,0x04,0,0,0,0]);
  await assert.rejects(extractEnterpriseProblemDocument({ filename: "terms.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", bytes: zip }), /Unsupported document type/);
  await assert.rejects(extractEnterpriseProblemDocument({ filename: "facts.csv", mimeType: "text/csv", bytes: Buffer.from("a,b") }), /Unsupported document type/);
  await assert.rejects(extractEnterpriseProblemDocument({ filename: "scan.webp", mimeType: "image/webp", bytes: Buffer.from("RIFF0000WEBP"), localImageOcr: ocr }), /Unsupported document type/);
  await assert.rejects(extractEnterpriseProblemDocument({ filename: "facts.txt", mimeType: "text/csv", bytes: Buffer.from("a,b") }), /content type/);
});

testCase("rejects malformed, empty and oversized documents", async () => {
  await assert.rejects(extractEnterpriseProblemDocument({ filename: "bad.pdf", mimeType: "application/pdf", bytes: Buffer.from("not pdf") }), /signature/);
  await assert.rejects(extractEnterpriseProblemDocument({ filename: "empty.txt", mimeType: "text/plain", bytes: new Uint8Array() }), /between 1 byte/);
  await assert.rejects(extractEnterpriseProblemDocument({ filename: "large.txt", mimeType: "text/plain", bytes: new Uint8Array(512 * 1024 + 1) }), /512 KiB/);
});
