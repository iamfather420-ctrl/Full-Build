import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile, chmod } from "node:fs/promises";
import { dirname, join } from "node:path";

export function sha256Hex(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export async function runCommand(
  command: string,
  args: readonly string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number; input?: string } = {},
): Promise<CommandResult> {
  return await new Promise((resolve, reject) => {
    const child = spawn(command, [...args], {
      cwd: options.cwd,
      env: options.env ?? process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
    }, options.timeoutMs ?? 60_000);
    child.stdout.on("data", chunk => stdout.push(Buffer.from(chunk)));
    child.stderr.on("data", chunk => stderr.push(Buffer.from(chunk)));
    child.on("error", error => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", code => {
      clearTimeout(timer);
      resolve({
        code: code ?? 1,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      });
    });
    if (options.input !== undefined) child.stdin.end(options.input);
    else child.stdin.end();
  });
}

export async function runCommandBinary(
  command: string,
  args: readonly string[],
  options: { cwd?: string; timeoutMs?: number } = {},
): Promise<{ code: number; stdout: Buffer; stderr: string }> {
  return await new Promise((resolve, reject) => {
    const child = spawn(command, [...args], {
      cwd: options.cwd,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const timer = setTimeout(() => child.kill("SIGKILL"), options.timeoutMs ?? 60_000);
    child.stdout.on("data", chunk => stdout.push(Buffer.from(chunk)));
    child.stderr.on("data", chunk => stderr.push(Buffer.from(chunk)));
    child.on("error", error => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", code => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr).toString("utf8") });
    });
  });
}

export async function commandExists(command: string): Promise<boolean> {
  const probe = process.platform === "win32" ? "where" : "which";
  try {
    const result = await runCommand(probe, [command], { timeoutMs: 5_000 });
    return result.code === 0 && result.stdout.trim().length > 0;
  } catch {
    return false;
  }
}

export async function writeFileEnsured(path: string, contents: string | Uint8Array, mode?: number): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, contents);
  if (mode !== undefined) await chmod(path, mode);
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function u16(value: number): Buffer {
  const buf = Buffer.alloc(2);
  buf.writeUInt16LE(value);
  return buf;
}
function u32(value: number): Buffer {
  const buf = Buffer.alloc(4);
  buf.writeUInt32LE(value >>> 0);
  return buf;
}

/** Store-only ZIP writer. Paths must already be validated by the caller. */
export function zipStore(files: Array<{ path: string; bytes: Uint8Array }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.path, "utf8");
    const data = Buffer.from(file.bytes);
    const crc = crc32(data);
    const local = Buffer.concat([
      u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0),
      u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0), name, data,
    ]);
    locals.push(local);
    centrals.push(Buffer.concat([
      u32(0x02014b50), u16(0x0314), u16(20), u16(0), u16(0), u16(0), u16(0),
      u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0), u16(0),
      u16(0), u16(0), u32(0), u32(offset), name,
    ]));
    offset += local.length;
  }
  const central = Buffer.concat(centrals);
  const local = Buffer.concat(locals);
  return Buffer.concat([
    local, central,
    u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length),
    u32(central.length), u32(local.length), u16(0),
  ]);
}

export async function tarGzipDirectory(cwd: string, sourceDir: string, outputPath: string): Promise<void> {
  const result = await runCommand("tar", ["-czf", outputPath, "-C", sourceDir, "."], { cwd, timeoutMs: 30_000 });
  if (result.code !== 0) throw new Error(`tar_gzip_failed:${result.stderr.slice(0, 240)}`);
}

function bothEndian32(value: number): Buffer {
  const buf = Buffer.alloc(8);
  buf.writeUInt32LE(value >>> 0, 0);
  buf.writeUInt32BE(value >>> 0, 4);
  return buf;
}
function bothEndian16(value: number): Buffer {
  const buf = Buffer.alloc(4);
  buf.writeUInt16LE(value, 0);
  buf.writeUInt16BE(value, 2);
  return buf;
}

function isoPad(value: string, length: number): Buffer {
  const buf = Buffer.alloc(length, 0x20);
  Buffer.from(value.slice(0, length), "ascii").copy(buf);
  return buf;
}

function isoDirRecord(name: Buffer, extent: number, size: number, directory: boolean): Buffer {
  const length = 33 + name.length + (name.length % 2 === 0 ? 1 : 0);
  const buf = Buffer.alloc(length);
  buf[0] = length;
  bothEndian32(extent).copy(buf, 2);
  bothEndian32(size).copy(buf, 10);
  buf[25] = directory ? 2 : 0;
  bothEndian16(1).copy(buf, 28);
  buf[32] = name.length;
  name.copy(buf, 33);
  return buf;
}

/** First-party ISO9660 image with a single root file. No third-party ISO tool required. */
export function writeIso9660(fileName: string, contents: Uint8Array): Buffer {
  const sector = 2048;
  const data = Buffer.from(contents);
  const fileSectors = Math.max(1, Math.ceil(data.length / sector));
  const rootExtent = 20;
  const fileExtent = 21;
  const volumeSectors = fileExtent + fileSectors;
  const image = Buffer.alloc(volumeSectors * sector);
  const pvd = Buffer.alloc(sector);
  pvd[0] = 1;
  pvd.write("CD001", 1, "ascii");
  pvd[6] = 1;
  isoPad("SOLVEX", 32).copy(pvd, 8);
  isoPad("SOLVEX_ISO", 32).copy(pvd, 40);
  bothEndian32(volumeSectors).copy(pvd, 80);
  bothEndian16(1).copy(pvd, 120);
  bothEndian16(1).copy(pvd, 124);
  bothEndian16(sector).copy(pvd, 128);
  bothEndian32(10).copy(pvd, 132);
  pvd.writeUInt32LE(18, 140);
  pvd.writeUInt32BE(19, 148);
  const root = isoDirRecord(Buffer.from([0]), rootExtent, sector, true);
  root.copy(pvd, 156);
  isoPad("SOLVEX", 128).copy(pvd, 190);
  pvd[881] = 1;
  pvd.copy(image, 16 * sector);
  const terminator = Buffer.alloc(sector);
  terminator[0] = 255;
  terminator.write("CD001", 1, "ascii");
  terminator[6] = 1;
  terminator.copy(image, 17 * sector);
  const pathTable = Buffer.alloc(sector);
  pathTable[0] = 1;
  pathTable.writeUInt32LE(rootExtent, 2);
  pathTable[6] = 1;
  pathTable.copy(image, 18 * sector);
  const pathTableBe = Buffer.alloc(sector);
  pathTableBe[0] = 1;
  pathTableBe.writeUInt32BE(rootExtent, 2);
  pathTableBe[6] = 1;
  pathTableBe.copy(image, 19 * sector);
  const rootDir = Buffer.alloc(sector);
  let cursor = 0;
  const self = isoDirRecord(Buffer.from([0]), rootExtent, sector, true);
  self.copy(rootDir, cursor); cursor += self.length;
  const parent = isoDirRecord(Buffer.from([1]), rootExtent, sector, true);
  parent.copy(rootDir, cursor); cursor += parent.length;
  const ident = Buffer.from(`${fileName.toUpperCase()};1`, "ascii");
  isoDirRecord(ident, fileExtent, data.length, false).copy(rootDir, cursor);
  rootDir.copy(image, rootExtent * sector);
  data.copy(image, fileExtent * sector);
  return image;
}

export function writeRawImg(payload: Uint8Array): Buffer {
  const header = Buffer.alloc(512);
  header.write("SOLVEXIMG", 0, "ascii");
  header.writeUInt32LE(payload.length, 16);
  header.write(sha256Hex(payload), 20, "ascii");
  const body = Buffer.concat([header, Buffer.from(payload)]);
  const padded = Buffer.alloc(Math.ceil(body.length / 512) * 512);
  body.copy(padded);
  return padded;
}

export function readRawImgPayload(image: Uint8Array): Buffer {
  const buf = Buffer.from(image);
  if (buf.length < 512 || buf.subarray(0, 9).toString("ascii") !== "SOLVEXIMG") {
    throw new Error("IMG_HEADER_INVALID");
  }
  const size = buf.readUInt32LE(16);
  const digest = buf.subarray(20, 84).toString("ascii");
  const payload = buf.subarray(512, 512 + size);
  if (payload.length !== size || sha256Hex(payload) !== digest) throw new Error("IMG_PAYLOAD_INTEGRITY_FAILED");
  return payload;
}

export interface OciLayout {
  archive: Buffer;
  imageDigest: string;
}

/** First-party OCI image layout. Does not require a Docker daemon. */
export function writeOciLayout(input: {
  binaryName: string;
  binary: Uint8Array;
  createdAt: string;
}): OciLayout {
  const layerTar = writeSimpleTar([{ path: input.binaryName, bytes: input.binary, mode: 0o755 }]);
  const layerDigest = sha256Hex(layerTar);
  const config = Buffer.from(JSON.stringify({
    created: input.createdAt,
    architecture: "amd64",
    os: "linux",
    config: { Entrypoint: [`/${input.binaryName}`], WorkingDir: "/" },
    rootfs: { type: "layers", diff_ids: [`sha256:${layerDigest}`] },
  }), "utf8");
  const configDigest = sha256Hex(config);
  const manifest = Buffer.from(JSON.stringify({
    schemaVersion: 2,
    mediaType: "application/vnd.oci.image.manifest.v1+json",
    config: {
      mediaType: "application/vnd.oci.image.config.v1+json",
      digest: `sha256:${configDigest}`,
      size: config.length,
    },
    layers: [{
      mediaType: "application/vnd.oci.image.layer.v1.tar",
      digest: `sha256:${layerDigest}`,
      size: layerTar.length,
    }],
  }), "utf8");
  const manifestDigest = sha256Hex(manifest);
  const index = Buffer.from(JSON.stringify({
    schemaVersion: 2,
    manifests: [{
      mediaType: "application/vnd.oci.image.manifest.v1+json",
      digest: `sha256:${manifestDigest}`,
      size: manifest.length,
    }],
  }), "utf8");
  const archive = zipStore([
    { path: "oci-layout", bytes: Buffer.from(JSON.stringify({ imageLayoutVersion: "1.0.0" })) },
    { path: "index.json", bytes: index },
    { path: `blobs/sha256/${layerDigest}`, bytes: layerTar },
    { path: `blobs/sha256/${configDigest}`, bytes: config },
    { path: `blobs/sha256/${manifestDigest}`, bytes: manifest },
  ]);
  return { archive, imageDigest: `sha256:${manifestDigest}` };
}

function writeSimpleTar(files: Array<{ path: string; bytes: Uint8Array; mode: number }>): Buffer {
  const chunks: Buffer[] = [];
  for (const file of files) {
    const header = Buffer.alloc(512);
    header.write(file.path.slice(0, 100), 0, "utf8");
    header.write(file.mode.toString(8).padStart(7, "0"), 100, "ascii");
    header.write("0000000", 108, "ascii");
    header.write("0000000", 116, "ascii");
    header.write(file.bytes.length.toString(8).padStart(11, "0"), 124, "ascii");
    header.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, "0"), 136, "ascii");
    header.write("        ", 148, "ascii");
    header[156] = 48;
    header.write("ustar", 257, "ascii");
    header.write("00", 263, "ascii");
    let sum = 0;
    for (const byte of header) sum += byte;
    header.write(sum.toString(8).padStart(6, "0"), 148, "ascii");
    header[154] = 0;
    header[155] = 0x20;
    chunks.push(header, Buffer.from(file.bytes));
    const pad = (512 - (file.bytes.length % 512)) % 512;
    if (pad) chunks.push(Buffer.alloc(pad));
  }
  chunks.push(Buffer.alloc(1024));
  return Buffer.concat(chunks);
}

export async function readUtf8(path: string): Promise<string> {
  return await readFile(path, "utf8");
}

export function workspacePath(root: string, ...parts: string[]): string {
  return join(root, ...parts);
}
