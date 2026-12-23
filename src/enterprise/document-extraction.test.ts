import assert from "node:assert/strict";
import testCase from "node:test";
import { deflateRawSync } from "node:zlib";
import { extractEnterpriseProblemDocument } from "./document-extraction.js";

function makeDocx(xml: string): Uint8Array {
  const name = Buffer.from("word/document.xml");
  const data = Buffer.from(xml);
  const compressed = deflateRawSync(data);
  const local = Buffer.alloc(30 + name.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(compressed.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  name.copy(local, 30);
  const central = Buffer.alloc(46 + name.length);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(compressed.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(0, 42);
  name.copy(central, 46);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(local.length + compressed.length, 16);
  return Buffer.concat([local, compressed, central, end]);
}

testCase("extracts UTF-8 TXT and CSV without dependencies", async () => {
  const result = await extractEnterpriseProblemDocument({
    filename: "facts.csv", mimeType: "text/csv", bytes: Buffer.from("id,amount\nA1,42\n"),
  });
  assert.equal(result.kind, "csv");
  assert.equal(result.text, "id,amount\nA1,42");
  assert.equal(result.extraction, "NATIVE_TEXT");
});

testCase("extracts DOCX main document XML from a ZIP archive", async () => {
  const bytes = makeDocx('<?xml version="1.0"?><w:document xmlns:w="x"><w:body><w:p><w:r><w:t>Invoice &amp; terms</w:t></w:r></w:p></w:body></w:document>');
  const result = await extractEnterpriseProblemDocument({
    filename: "terms.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", bytes,
  });
  assert.equal(result.text, "Invoice & terms");
});

testCase("extracts basic PDF text-showing operators", async () => {
  const bytes = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Length 44 >>\nstream\nBT (Invoice total 42) Tj ET\nendstream\nendobj\n%%EOF");
  const result = await extractEnterpriseProblemDocument({ filename: "invoice.pdf", mimeType: "application/pdf", bytes });
  assert.match(result.text, /Invoice total 42/);
});

testCase("rejects images unless an in-process OCR implementation is supplied", async () => {
  await assert.rejects(
    extractEnterpriseProblemDocument({ filename: "scan.png", mimeType: "image/png", bytes: Buffer.from([137,80,78,71]) }),
    /LOCAL_OCR_ENGINE_REQUIRED/,
  );
});

testCase("rejects extension/content-type mismatches and oversize inputs", async () => {
  await assert.rejects(
    extractEnterpriseProblemDocument({ filename: "bad.pdf", mimeType: "text/plain", bytes: Buffer.from("%PDF-1.4") }),
    /content type/,
  );
  await assert.rejects(
    extractEnterpriseProblemDocument({ filename: "large.txt", mimeType: "text/plain", bytes: new Uint8Array(20 * 1024 * 1024 + 1) }),
    /20 MiB/,
  );
});
