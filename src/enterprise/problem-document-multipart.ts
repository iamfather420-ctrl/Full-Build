import Busboy from "busboy";
import type { Request } from "express";

export const MULTIPART_REQUEST_MAX_BYTES = 16 * 1024 * 1024;
const FIELD_LIMITS: Record<string, number> = { title: 160, industry: 120, description: 20_000, expected_outcome: 4_000, constraints: 12_000 };
export interface ProblemMultipartInput { fields: Record<string, string>; files: Array<{ filename: string; declaredMime: string; bytes: Buffer }> }

/** Consume only authenticated requests. Busboy bounds fields, files, parts and total input before buffering each capped file. */
export function parseProblemMultipart(req: Request): Promise<ProblemMultipartInput> {
  return new Promise((resolve, reject) => {
    let parser: ReturnType<typeof Busboy>;
    try { parser = Busboy({ headers: req.headers, limits: { fileSize: 5 * 1024 * 1024, files: 5, fields: 5, parts: 10, fieldSize: 20_000, headerPairs: 32 } }); }
    catch { reject(new TypeError("Malformed multipart request.")); return; }
    const fields: Record<string, string> = Object.create(null);
    const files: ProblemMultipartInput["files"] = [];
    let total = 0, failed = false;
    const fail = (message: string) => { if (!failed) { failed = true; reject(new TypeError(message)); req.unpipe(parser); parser.destroy(); } };
    parser.on("field", (name, value, info) => {
      if (!(name in FIELD_LIMITS) || name in fields || info.valueTruncated || Buffer.byteLength(value) > FIELD_LIMITS[name]) { fail("Unexpected or oversized form field."); return; }
      fields[name] = value;
    });
    parser.on("filesLimit", () => fail("At most 5 supporting documents are allowed."));
    parser.on("fieldsLimit", () => fail("Too many form fields."));
    parser.on("partsLimit", () => fail("Too many multipart parts."));
    parser.on("file", (name, stream, info) => {
      if (name !== "supporting_documents" || files.length >= 5) { stream.resume(); fail("Unexpected file field or too many files."); return; }
      const chunks: Buffer[] = []; let size = 0;
      stream.on("limit", () => fail("Each supporting document must be at most 5 MiB."));
      stream.on("data", chunk => { const part = Buffer.from(chunk); size += part.length; total += part.length; if (total > 15 * 1024 * 1024) fail("Supporting documents exceed 15 MiB total."); else chunks.push(part); });
      stream.on("end", () => { if (!failed) files.push({ filename: info.filename, declaredMime: info.mimeType, bytes: Buffer.concat(chunks, size) }); });
    });
    req.on("data", () => { /* count incoming wire bytes including boundaries and fields */ });
    let wireBytes = 0;
    req.on("data", chunk => { wireBytes += Buffer.byteLength(chunk); if (wireBytes > MULTIPART_REQUEST_MAX_BYTES) fail("Multipart request exceeds 16 MiB."); });
    parser.on("error", () => fail("Malformed multipart request."));
    parser.on("close", () => { if (!failed) resolve({ fields, files }); });
    req.pipe(parser);
  });
}
