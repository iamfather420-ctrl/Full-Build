import { inflateRawSync, inflateSync } from "node:zlib";

export const ENTERPRISE_PROBLEM_DOCUMENT_MAX_BYTES = 512 * 1024;
export const ENTERPRISE_PROBLEM_DOCUMENT_MAX_TEXT_CHARS = 12_000;

export type ProblemDocumentKind = "pdf" | "docx" | "txt" | "csv" | "image";
export interface ExtractedProblemDocument {
  kind: ProblemDocumentKind;
  text: string;
  extraction: "NATIVE_TEXT" | "OCR";
  warnings: string[];
}
export interface LocalImageOcr {
  extractText(input: { bytes: Uint8Array; mimeType: "image/png" | "image/jpeg" | "image/webp" }): Promise<string>;
}

function fail(message: string): never { throw new TypeError(message); }
function decodeUtf8(bytes: Uint8Array): string {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/, ""); }
  catch { return fail("Document is not valid UTF-8 text."); }
}
function bounded(text: string): string {
  const normalized = text.replace(/\r\n?/g, "\n").replace(/\u0000/g, "").trim();
  if (!normalized) return fail("No extractable text was found in the document.");
  if (normalized.length > ENTERPRISE_PROBLEM_DOCUMENT_MAX_TEXT_CHARS) {
    return fail("Extracted document text exceeds the 12,000-character worker limit.");
  }
  return normalized;
}
function xmlText(xml: string): string {
  return xml
    .replace(/<w:tab\b[^>]*\/>/g, "\t")
    .replace(/<w:br\b[^>]*\/>/g, "\n")
    .replace(/<\/w:p\s*>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)));
}

/** Minimal ZIP central-directory reader for DOCX. Rejects encrypted, ZIP64, and unsupported compression entries. */
function unzipEntry(bytes: Uint8Array, wanted: string): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return fail("DOCX archive directory is missing or invalid.");
  const count = view.getUint16(eocd + 10, true);
  const directorySize = view.getUint32(eocd + 12, true);
  const directoryOffset = view.getUint32(eocd + 16, true);
  if (count > 10_000 || directoryOffset + directorySize > bytes.length) return fail("DOCX archive directory exceeds safety limits.");
  let offset = directoryOffset;
  for (let i = 0; i < count; i++) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) return fail("DOCX archive entry is malformed.");
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decodeUtf8(bytes.subarray(offset + 46, offset + 46 + nameLength));
    if (flags & 1) return fail("Encrypted DOCX archives are not supported.");
    if (uncompressedSize > ENTERPRISE_PROBLEM_DOCUMENT_MAX_BYTES) return fail("DOCX expanded content exceeds the 512 KiB intake limit.");
    if (name === wanted) {
      if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) return fail("DOCX local entry is malformed.");
      const localNameLength = view.getUint16(localOffset + 26, true);
      const localExtraLength = view.getUint16(localOffset + 28, true);
      const start = localOffset + 30 + localNameLength + localExtraLength;
      const end = start + compressedSize;
      if (end > bytes.length) return fail("DOCX entry data is truncated.");
      const compressed = bytes.subarray(start, end);
      let result: Uint8Array;
      if (method === 0) result = compressed;
      else if (method === 8) result = inflateRawSync(compressed, { maxOutputLength: ENTERPRISE_PROBLEM_DOCUMENT_MAX_BYTES });
      else return fail("DOCX uses an unsupported compression method.");
      if (result.length !== uncompressedSize) return fail("DOCX entry size does not match its archive directory.");
      return result;
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return fail("DOCX main document content is missing.");
}

function pdfLiteral(source: string, start: number): { value: string; end: number } {
  let depth = 1, value = "", i = start + 1;
  while (i < source.length && depth > 0) {
    const c = source[i++];
    if (c === "\\") {
      const next = source[i++];
      if (next === "n") value += "\n";
      else if (next === "r") value += "\r";
      else if (next === "t") value += "\t";
      else if (next === "b") value += "\b";
      else if (next === "f") value += "\f";
      else if (next === "\n") { /* line continuation */ }
      else if (next === "\r") { if (source[i] === "\n") i++; }
      else if (/[0-7]/.test(next ?? "")) {
        let octal = next;
        for (let j = 0; j < 2 && /[0-7]/.test(source[i] ?? ""); j++) octal += source[i++];
        value += String.fromCharCode(parseInt(octal, 8));
      } else value += next ?? "";
    } else if (c === "(") { depth++; value += c; }
    else if (c === ")") { depth--; if (depth) value += c; }
    else value += c;
  }
  if (depth !== 0) return fail("PDF contains an unterminated text string.");
  return { value, end: i };
}
function decodePdfHex(hex: string): string {
  const clean = hex.replace(/\s/g, "");
  if (clean.length % 2) return fail("PDF contains malformed hexadecimal text.");
  const bytes = Uint8Array.from(clean.match(/.{2}/g) ?? [], pair => parseInt(pair, 16));
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    return out;
  }
  return new TextDecoder("windows-1252").decode(bytes);
}
function extractPdfText(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes).toString("latin1");
  if (!raw.startsWith("%PDF-")) return fail("File extension and PDF signature do not match.");
  const chunks: string[] = [];
  const streamPattern = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  for (const match of raw.matchAll(streamPattern)) {
    const stream = match[1];
    const before = raw.slice(Math.max(0, (match.index ?? 0) - 600), match.index);
    let content = stream;
    if (/\/FlateDecode\b/.test(before)) {
      try { content = inflateSync(Buffer.from(stream, "latin1"), { maxOutputLength: ENTERPRISE_PROBLEM_DOCUMENT_MAX_BYTES }).toString("latin1"); }
      catch { continue; }
    }
    if (content.length > ENTERPRISE_PROBLEM_DOCUMENT_MAX_BYTES) continue;
    // Extract PDF text-showing operators from page content streams. Font CMaps are not interpreted.
    for (let i = 0; i < content.length;) {
      if (content[i] === "(") {
        const parsed = pdfLiteral(content, i);
        let j = parsed.end;
        while (/\s/.test(content[j] ?? "")) j++;
        if (/^(Tj|['"])/.test(content.slice(j, j + 2))) chunks.push(parsed.value);
        i = parsed.end;
      } else if (content[i] === "<" && content[i + 1] !== "<") {
        const end = content.indexOf(">", i + 1);
        if (end > i) {
          const value = decodePdfHex(content.slice(i + 1, end));
          const tail = content.slice(end + 1).match(/^\s*(?:Tj|['"])/);
          if (tail) chunks.push(value);
          i = end + 1;
        } else i++;
      } else if (content.startsWith("TJ", i)) {
        chunks.push(" ");
        i += 2;
      } else i++;
    }
  }
  return bounded(chunks.join(" ").replace(/[ \t]+/g, " "));
}

export async function extractEnterpriseProblemDocument(input: {
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
  localImageOcr?: LocalImageOcr;
}): Promise<ExtractedProblemDocument> {
  const { filename, mimeType, bytes } = input;
  if (!filename || filename.length > 255 || /[\\/\u0000]/.test(filename)) return fail("Document filename is invalid.");
  if (!bytes.length || bytes.length > ENTERPRISE_PROBLEM_DOCUMENT_MAX_BYTES) return fail("Each document must be between 1 byte and 512 KiB.");
  const extension = filename.toLowerCase().split(".").pop();
  if (extension === "txt" || extension === "csv") {
    if (mimeType !== "text/plain" && mimeType !== "text/csv" && mimeType !== "application/vnd.ms-excel" && mimeType !== "application/octet-stream") {
      return fail("Text/CSV extension does not match its declared content type.");
    }
    const text = bounded(decodeUtf8(bytes));
    return { kind: extension, text, extraction: "NATIVE_TEXT", warnings: [] };
  }
  if (extension === "docx") {
    if (mimeType !== "application/vnd.openxmlformats-officedocument.wordprocessingml.document" && mimeType !== "application/zip" && mimeType !== "application/octet-stream") {
      return fail("DOCX extension does not match its declared content type.");
    }
    const xml = decodeUtf8(unzipEntry(bytes, "word/document.xml"));
    return { kind: "docx", text: bounded(xmlText(xml)), extraction: "NATIVE_TEXT", warnings: [] };
  }
  if (extension === "pdf") {
    if (mimeType !== "application/pdf" && mimeType !== "application/octet-stream") return fail("PDF extension does not match its declared content type.");
    return { kind: "pdf", text: extractPdfText(bytes), extraction: "NATIVE_TEXT", warnings: ["PDF font encodings and scanned-page OCR are not interpreted by the built-in text extractor."] };
  }
  if (["png", "jpg", "jpeg", "webp"].includes(extension ?? "")) {
    const expected = extension === "png" ? "image/png" : extension === "webp" ? "image/webp" : "image/jpeg";
    if (mimeType !== expected) return fail("Image extension does not match its declared content type.");
    if (!input.localImageOcr) return fail("LOCAL_OCR_ENGINE_REQUIRED: image attachments are not accepted until a local OCR engine is configured.");
    const text = bounded(await input.localImageOcr.extractText({ bytes, mimeType: expected }));
    return { kind: "image", text, extraction: "OCR", warnings: [] };
  }
  return fail("Unsupported document type. Accepted types: PDF, DOCX, TXT, CSV, PNG, JPG, JPEG, WEBP.");
}
