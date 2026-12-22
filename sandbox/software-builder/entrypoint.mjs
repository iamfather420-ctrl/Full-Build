import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const MAX_FILES = 1000;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 16 * 1024 * 1024;
const MAX_INPUT_BYTES = 24 * 1024 * 1024;
const encoder = new TextEncoder();

function sha256(bytes) { return createHash("sha256").update(bytes).digest("hex"); }
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function u16(value) { const b = Buffer.alloc(2); b.writeUInt16LE(value); return b; }
function u32(value) { const b = Buffer.alloc(4); b.writeUInt32LE(value >>> 0); return b; }
function safePath(path) {
  return typeof path === "string" && path.length > 0 && path.length <= 240 &&
    !path.startsWith("/") && !path.includes("\\") && !/[\u0000-\u001f\u007f]/.test(path) &&
    path.split("/").every(part => part && part !== "." && part !== ".." && !part.startsWith(".")) &&
    !/(^|\/)(node_modules|\.git|\.next|dist|build)(\/|$)/i.test(path) &&
    !/(^|\/)(\.env(?:\..*)?|\.npmrc|\.pypirc|id_rsa|id_ed25519)$/i.test(path);
}
function zip(files) {
  const local = [], central = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.path);
    const data = file.bytes;
    const crc = crc32(data);
    const localHeader = Buffer.concat([
      u32(0x04034b50), u16(20), u16(0x0800), u16(0), u16(0), u16(0x0021),
      u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0), name,
    ]);
    local.push(localHeader, data);
    const centralHeader = Buffer.concat([
      u32(0x02014b50), u16(0x0314), u16(20), u16(0x0800), u16(0),
      u16(0), u16(0x0021), u32(crc), u32(data.length), u32(data.length),
      u16(name.length), u16(0), u16(0), u16(0), u32(0), u32(offset), name,
    ]);
    central.push(centralHeader);
    offset += localHeader.length + data.length;
  }
  const centralBytes = Buffer.concat(central);
  const localBytes = Buffer.concat(local);
  const end = Buffer.concat([
    u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length),
    u32(centralBytes.length), u32(localBytes.length), u16(0),
  ]);
  return Buffer.concat([localBytes, centralBytes, end]);
}
async function reject(reason) {
  await new Promise(resolve => process.stdout.write(JSON.stringify({ state: "SOFTWARE_BUILD_REJECTED", reason }), resolve));
  process.exitCode = 2;
}
let raw = "";
for await (const chunk of process.stdin) {
  raw += chunk.toString("utf8");
  if (Buffer.byteLength(raw, "utf8") > MAX_INPUT_BYTES) {
    await reject("build input exceeds 24 MiB");
    process.exit(2);
  }
}
let input;
try { input = JSON.parse(raw); } catch { await reject("input is not valid JSON"); process.exit(2); }
const isWeb = input?.kind === "web_app" && input?.target === "browser";
const isApi = input?.kind === "api_service" && input?.target === "server";
if (!input || typeof input !== "object" || Array.isArray(input) ||
    (!isWeb && !isApi) || !Array.isArray(input.files) ||
    input.files.length < 1 || input.files.length > MAX_FILES) {
  await reject("supported builds are web_app/browser or api_service/server with a bounded files array");
  process.exit(2);
}
const seen = new Set();
const files = [];
let total = 0;
for (const item of input.files) {
  if (!item || typeof item !== "object" || Array.isArray(item) ||
      !safePath(item.path) || typeof item.contentBase64 !== "string" ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(item.contentBase64)) {
    await reject("file entry has an unsafe path or invalid base64 content");
    process.exit(2);
  }
  if (seen.has(item.path)) { await reject("duplicate project path"); process.exit(2); }
  seen.add(item.path);
  const bytes = Buffer.from(item.contentBase64, "base64");
  if (bytes.toString("base64") !== item.contentBase64 || bytes.length > MAX_FILE_BYTES) {
    await reject("file content is non-canonical or exceeds 2 MiB");
    process.exit(2);
  }
  total += bytes.length;
  if (total > MAX_TOTAL_BYTES) { await reject("project source exceeds 16 MiB"); process.exit(2); }
  files.push({ path: item.path, bytes });
}
if (isWeb && !seen.has("index.html")) { await reject("web application requires index.html"); process.exit(2); }
if (isApi) {
  if (!seen.has("package.json")) { await reject("API service requires package.json"); process.exit(2); }
  let pkg;
  try { pkg = JSON.parse(files.find(file => file.path === "package.json").bytes.toString("utf8")); }
  catch { await reject("API package.json is invalid"); process.exit(2); }
  const entry = typeof pkg.main === "string" ? pkg.main : "index.js";
  if (!safePath(entry) || !seen.has(entry)) { await reject("API service main entrypoint must be included as a safe project file"); process.exit(2); }
}
files.sort((a, b) => a.path.localeCompare(b.path, "en"));
const artifact = zip(files);
const recipe = await readFile("/opt/solvex/entrypoint.mjs");
process.stdout.write(JSON.stringify({
  state: "SOFTWARE_ARTIFACT_BUILT",
  kind: input.kind,
  target: input.target,
  format: "zip",
  contentType: "application/zip",
  fileCount: files.length,
  sourceBytes: total,
  sizeBytes: artifact.length,
  artifactSha256: sha256(artifact),
  buildRecipeSha256: sha256(recipe),
  artifactBase64: artifact.toString("base64"),
  executionPerformed: false,
  dependenciesInstalled: false,
  networkAccess: false,
}));
