import { randomUUID, createHash } from "node:crypto";
import { IsolatedExecutionSandbox } from "../security/IsolatedExecutionSandbox.js";
import { validateSoftwareArtifactManifest, type SoftwareArtifactManifest } from "./software-artifact-contract.js";

const MAX_FILES = 1000;
const MAX_FILE_BASE64 = Math.ceil(2 * 1024 * 1024 / 3) * 4;
const MAX_INPUT_BYTES = 24 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 29 * 1024 * 1024;

export interface SoftwareProjectInput {
  kind: "web_app" | "api_service";
  target: "browser" | "server";
  displayName: string;
  version: string;
  files: Array<{ path: string; contentBase64: string }>;
}

export type SoftwareBuildResult =
  | { status: "NOT_PROVIDED_BY_KINETIC" }
  | { status: "BUILDER_NOT_CONFIGURED" }
  | { status: "BUILD_BLOCKED"; reason: string }
  | { status: "BUILT"; manifest: SoftwareArtifactManifest; bytes: Buffer };

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function safeProjectPath(path: string): boolean {
  const parts = path.split("/");
  const forbidden = new Set(["node_modules", "dist", "build", "id_rsa", "id_ed25519"]);
  return path.length > 0 && path.length <= 240 && !path.startsWith("/") && !path.includes("\\") &&
    !Array.from(path).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) &&
    parts.every(part => part && part !== "." && part !== ".." && !part.startsWith(".") && !forbidden.has(part.toLowerCase()));
}

function parseProject(value: unknown): SoftwareProjectInput | null {
  if (value === undefined || value === null) return null;
  if (!record(value) || !["web_app", "api_service"].includes(String(value.kind)) ||
      !["browser", "server"].includes(String(value.target)) ||
      (value.kind === "web_app" && value.target !== "browser") ||
      (value.kind === "api_service" && value.target !== "server") ||
      typeof value.displayName !== "string" || !/^[A-Za-z0-9][A-Za-z0-9 ._+-]{0,119}$/.test(value.displayName) ||
      typeof value.version !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/.test(value.version) ||
      !Array.isArray(value.files) || value.files.length < 1 || value.files.length > MAX_FILES) {
    throw new TypeError("Kinetic software project does not match the bounded web/API project contract.");
  }
  const files: SoftwareProjectInput["files"] = [];
  const seenPaths = new Set<string>();
  let totalEncoded = 0;
  for (const item of value.files) {
    if (!record(item) || typeof item.path !== "string" || !safeProjectPath(item.path) ||
        typeof item.contentBase64 !== "string" || item.contentBase64.length < 4 ||
        item.contentBase64.length > MAX_FILE_BASE64 ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(item.contentBase64) ||
        Buffer.from(item.contentBase64, "base64").toString("base64") !== item.contentBase64) {
      throw new TypeError("Kinetic software project contains a malformed or oversized file.");
    }
    if (seenPaths.has(item.path)) throw new TypeError("Kinetic software project contains duplicate paths.");
    seenPaths.add(item.path);
    totalEncoded += item.contentBase64.length;
    if (totalEncoded > MAX_INPUT_BYTES) throw new TypeError("Kinetic software project exceeds the bounded input size.");
    files.push({ path: item.path, contentBase64: item.contentBase64 });
  }
  return {
    kind: value.kind as SoftwareProjectInput["kind"],
    target: value.target as SoftwareProjectInput["target"],
    displayName: value.displayName,
    version: value.version,
    files,
  };
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function buildSoftwareArtifactCandidate(input: {
  project: unknown;
  tenantId: string;
  jobId: string;
  sourceSha256: string;
  runSandbox?: typeof IsolatedExecutionSandbox.execute;
}): Promise<SoftwareBuildResult> {
  const project = parseProject(input.project);
  if (!project) return { status: "NOT_PROVIDED_BY_KINETIC" };
  if (!input.tenantId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.jobId) ||
      !/^[a-f0-9]{64}$/.test(input.sourceSha256)) {
    return { status: "BUILD_BLOCKED", reason: "SIGNED_BUILD_BINDING_INVALID" };
  }
  const image = process.env.SOLVEX_SOFTWARE_BUILDER_IMAGE?.trim() ?? "";
  const dockerHost = process.env.DOCKER_HOST?.trim() ?? "";
  if (!/@sha256:[a-f0-9]{64}$/i.test(image) || !dockerHost.startsWith("tcp://") ||
      process.env.DOCKER_TLS_VERIFY !== "1" || !process.env.DOCKER_CERT_PATH?.trim()) {
    return { status: "BUILDER_NOT_CONFIGURED" };
  }
  const payload = JSON.stringify({ kind: project.kind, target: project.target, files: project.files });
  if (Buffer.byteLength(payload, "utf8") > MAX_INPUT_BYTES) {
    return { status: "BUILD_BLOCKED", reason: "PROJECT_INPUT_EXCEEDS_LIMIT" };
  }
  const runSandbox = input.runSandbox ?? IsolatedExecutionSandbox.execute;
  const result = await runSandbox(image, [], payload, {
    timeoutMs: 30_000,
    memoryBytes: 256 * 1024 * 1024,
    cpuCount: 1,
    pidsLimit: 32,
    maxOutputBytes: MAX_OUTPUT_BYTES,
  });
  if (!result.passed) return { status: "BUILD_BLOCKED", reason: result.error ?? "ISOLATED_BUILDER_FAILED" };
  let output: unknown;
  try { output = JSON.parse(result.output); }
  catch { return { status: "BUILD_BLOCKED", reason: "BUILDER_OUTPUT_INVALID_JSON" }; }
  if (!record(output) || output.state !== "SOFTWARE_ARTIFACT_BUILT" ||
      output.kind !== project.kind || output.target !== project.target || output.format !== "zip" ||
      output.contentType !== "application/zip" || output.executionPerformed !== false ||
      output.dependenciesInstalled !== false || output.networkAccess !== false ||
      typeof output.artifactBase64 !== "string" ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)$/.test(output.artifactBase64) ||
      typeof output.artifactSha256 !== "string" || !/^[a-f0-9]{64}$/.test(output.artifactSha256) ||
      typeof output.buildRecipeSha256 !== "string" || !/^[a-f0-9]{64}$/.test(output.buildRecipeSha256)) {
    return { status: "BUILD_BLOCKED", reason: "BUILDER_OUTPUT_CONTRACT_REJECTED" };
  }
  const bytes = Buffer.from(output.artifactBase64, "base64");
  if (bytes.length < 22 || bytes.length > 20 * 1024 * 1024 ||
      bytes.toString("base64") !== output.artifactBase64 ||
      sha256(bytes) !== output.artifactSha256 ||
      bytes.readUInt32LE(0) !== 0x04034b50 ||
      bytes.length !== output.sizeBytes) {
    return { status: "BUILD_BLOCKED", reason: "BUILDER_ARTIFACT_INTEGRITY_FAILED" };
  }
  let entrypoint = project.kind === "web_app" ? "index.html" : "index.js";
  if (project.kind === "api_service") {
    const pkg = project.files.find(file => file.path === "package.json");
    if (pkg) {
      try {
        const parsed = JSON.parse(Buffer.from(pkg.contentBase64, "base64").toString("utf8"));
        if (typeof parsed.main === "string") entrypoint = parsed.main;
      } catch { return { status: "BUILD_BLOCKED", reason: "API_PACKAGE_MANIFEST_INVALID" }; }
    }
  }
  const projectSourceSha256 = sha256(Buffer.from(JSON.stringify(
    [...project.files].sort((a, b) => a.path.localeCompare(b.path)).map(file => ({
      path: file.path,
      contentBase64: file.contentBase64,
    })),
  ), "utf8"));
  const manifest: SoftwareArtifactManifest = {
    schemaVersion: 1,
    artifactId: randomUUID(),
    tenantId: input.tenantId,
    solutionJobId: input.jobId,
    kind: project.kind,
    target: project.target,
    format: "zip",
    displayName: project.displayName,
    version: project.version,
    sourceSha256: input.sourceSha256,
    projectSourceSha256,
    buildRecipeSha256: output.buildRecipeSha256,
    artifactSha256: output.artifactSha256,
    sizeBytes: bytes.length,
    contentType: "application/zip",
    entrypoint,
    createdAt: new Date().toISOString(),
  };
  const manifestCheck = validateSoftwareArtifactManifest(manifest);
  if (!manifestCheck.valid || !manifestCheck.manifest) {
    return { status: "BUILD_BLOCKED", reason: "GENERATED_MANIFEST_REJECTED" };
  }
  return { status: "BUILT", manifest: manifestCheck.manifest, bytes };
}
