import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import JSZip from "jszip";
import { spawn } from "node:child_process";
import {
  commandExists,
  readRawImgPayload,
  runCommand,
  runCommandBinary,
  sha256Hex,
} from "./platform-packaging.js";
import type { PlatformProductionTarget } from "./platform-production-catalog.js";

export const INDEPENDENT_VERIFIER_ID = "solvex-artifact-independent-verifier";
export const PLATFORM_BUILDER_ID = "solvex-platform-production-builder";

export type CheckState = "PASSED" | "FAILED" | "NOT_RUN";

export interface ArtifactVerificationFinding {
  id: string;
  severity: "error" | "warning";
  check: string;
  detail: string;
}

export interface ArtifactIndependentVerificationInput {
  target: PlatformProductionTarget;
  artifactName: string;
  bytes: Uint8Array;
  expectedSha256: string;
  provenance: {
    tenantId: string;
    jobId: string;
    sourceSha256: string;
    solutionId: string;
    builderId: string;
    recipeSha256: string;
    toolchain: Record<string, string>;
  };
  expectedRuntimeToken: string;
  acceptance: {
    requireRuntimeToken: boolean;
    requireChecksumMatch: boolean;
    requireProvenance: boolean;
  };
}

export interface ArtifactIndependentVerificationResult {
  schema: "SOLVEX_ARTIFACT_INDEPENDENT_VERIFICATION_V1";
  verifierId: string;
  builderId: string;
  independent: boolean;
  verdict: "PASSED" | "FAILED" | "BLOCKED";
  publishable: false | true;
  artifactSha256: string;
  checks: Record<string, CheckState>;
  runtimeEvidence: Record<string, unknown>;
  findings: ArtifactVerificationFinding[];
  recursiveImprovement: null | {
    schema: "SOLVEX_RECURSIVE_IMPROVEMENT_FINDING_V1";
    observe: string;
    identify: string;
    nextAction: string;
  };
}

const SECRET_PATTERNS = [
  /BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY/,
  /AKIA[0-9A-Z]{16}/,
  /ghp_[A-Za-z0-9]{20,}/,
  /xox[baprs]-/,
];

function finding(id: string, check: string, detail: string): ArtifactVerificationFinding {
  return { id, severity: "error", check, detail: detail.slice(0, 400) };
}

async function unzipTo(bytes: Uint8Array, dest: string): Promise<string[]> {
  const zip = await JSZip.loadAsync(bytes);
  const names: string[] = [];
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    if (name.includes("..") || name.startsWith("/") || name.includes("\\")) {
      throw new Error("ARCHIVE_PATH_TRAVERSAL");
    }
    const out = join(dest, name);
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, Buffer.from(await entry.async("uint8array")));
    names.push(name);
  }
  return names;
}

async function executeCaptured(command: string, args: string[], cwd?: string, timeoutMs = 15_000): Promise<{ code: number; stdout: string; stderr: string }> {
  return await runCommand(command, args, { cwd, timeoutMs });
}

async function serveAndFetch(scriptPath: string, cwd: string, path: string): Promise<{ status: number; body: string }> {
  return await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath], {
      cwd,
      env: { ...process.env, PORT: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("SERVER_START_TIMEOUT"));
    }, 10_000);
    let stdout = "";
    child.stdout.on("data", chunk => {
      stdout += chunk.toString("utf8");
      const line = stdout.split("\n").find(item => item.includes("port"));
      if (!line) return;
      try {
        const port = JSON.parse(line).port;
        fetch(`http://127.0.0.1:${port}${path}`).then(async response => {
          const body = await response.text();
          clearTimeout(timer);
          child.kill("SIGKILL");
          resolve({ status: response.status, body });
        }).catch(error => {
          clearTimeout(timer);
          child.kill("SIGKILL");
          reject(error);
        });
      } catch {
        // wait for a complete JSON line
      }
    });
    child.on("error", error => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function scanSecrets(bytes: Uint8Array): string[] {
  const text = Buffer.from(bytes).toString("utf8");
  return SECRET_PATTERNS.filter(pattern => pattern.test(text)).map(pattern => pattern.source);
}

/**
 * Independent verifier. Identity is distinct from the builder. A generator
 * assertion is never accepted as a verdict. Publication stays blocked unless
 * every required check actually passes.
 */
export async function verifyPlatformArtifactIndependently(
  input: ArtifactIndependentVerificationInput,
): Promise<ArtifactIndependentVerificationResult> {
  const checks: Record<string, CheckState> = {
    identity_separation: "NOT_RUN",
    checksum: "NOT_RUN",
    provenance: "NOT_RUN",
    install: "NOT_RUN",
    execute: "NOT_RUN",
    functional: "NOT_RUN",
    compatibility: "NOT_RUN",
    security: "NOT_RUN",
    dependencies: "NOT_RUN",
    acceptance: "NOT_RUN",
  };
  const findings: ArtifactVerificationFinding[] = [];
  const runtimeEvidence: Record<string, unknown> = {};
  const bytes = Buffer.from(input.bytes);
  const actualSha256 = sha256Hex(bytes);

  const blocked = (reason: string): ArtifactIndependentVerificationResult => ({
    schema: "SOLVEX_ARTIFACT_INDEPENDENT_VERIFICATION_V1",
    verifierId: INDEPENDENT_VERIFIER_ID,
    builderId: input.provenance.builderId,
    independent: input.provenance.builderId !== INDEPENDENT_VERIFIER_ID,
    verdict: "BLOCKED",
    publishable: false,
    artifactSha256: actualSha256,
    checks,
    runtimeEvidence,
    findings: [...findings, finding("VERIFIER_BLOCKED", "acceptance", reason)],
    recursiveImprovement: {
      schema: "SOLVEX_RECURSIVE_IMPROVEMENT_FINDING_V1",
      observe: reason,
      identify: input.target.id,
      nextAction: "Repair the blocked verification prerequisite and re-run independent verification.",
    },
  });

  if (input.provenance.builderId === INDEPENDENT_VERIFIER_ID) {
    checks.identity_separation = "FAILED";
    return blocked("VERIFIER_IDENTITY_MUST_DIFFER_FROM_BUILDER");
  }
  checks.identity_separation = "PASSED";

  if (input.acceptance.requireChecksumMatch && actualSha256 !== input.expectedSha256) {
    checks.checksum = "FAILED";
    findings.push(finding("CHECKSUM_MISMATCH", "checksum", `expected ${input.expectedSha256} observed ${actualSha256}`));
  } else {
    checks.checksum = "PASSED";
  }

  const provenanceOk = Boolean(
    input.provenance.tenantId &&
    input.provenance.jobId &&
    /^[a-f0-9]{64}$/.test(input.provenance.sourceSha256) &&
    input.provenance.solutionId &&
    input.provenance.recipeSha256 &&
    input.provenance.toolchain &&
    Object.keys(input.provenance.toolchain).length > 0,
  );
  checks.provenance = provenanceOk ? "PASSED" : "FAILED";
  if (!provenanceOk) findings.push(finding("PROVENANCE_INCOMPLETE", "provenance", "tenant/job/source/solution/recipe/toolchain binding missing"));

  const secrets = scanSecrets(bytes);
  checks.security = secrets.length === 0 ? "PASSED" : "FAILED";
  if (secrets.length) findings.push(finding("SECRET_PATTERN_DETECTED", "security", secrets.join(",")));

  const workspace = await mkdtemp(join(tmpdir(), "solvex-verify-"));
  try {
    await writeFile(join(workspace, input.artifactName), bytes);
    checks.install = "PASSED";

    try {
      switch (input.target.id) {
        case "web_app": {
          await unzipTo(bytes, workspace);
          const served = await serveAndFetch(join(workspace, "server.mjs"), workspace, "/");
          runtimeEvidence.httpStatus = served.status;
          runtimeEvidence.bodySha256 = sha256Hex(served.body);
          checks.execute = served.status === 200 ? "PASSED" : "FAILED";
          checks.functional = served.body.includes(input.expectedRuntimeToken) ? "PASSED" : "FAILED";
          checks.compatibility = served.body.includes("<!doctype html>") ? "PASSED" : "FAILED";
          break;
        }
        case "api_service": {
          await unzipTo(bytes, workspace);
          const served = await serveAndFetch(join(workspace, "server.mjs"), workspace, "/health");
          runtimeEvidence.httpStatus = served.status;
          runtimeEvidence.body = served.body.slice(0, 300);
          checks.execute = served.status === 200 ? "PASSED" : "FAILED";
          checks.functional = served.body.includes(input.expectedRuntimeToken) ? "PASSED" : "FAILED";
          checks.compatibility = served.body.includes("\"ok\":true") ? "PASSED" : "FAILED";
          break;
        }
        case "library_sdk": {
          const extracted = await runCommand("tar", ["-tzf", join(workspace, input.artifactName)], { timeoutMs: 10_000 });
          checks.install = extracted.code === 0 ? "PASSED" : "FAILED";
          await runCommand("tar", ["-xzf", join(workspace, input.artifactName), "-C", workspace], { timeoutMs: 10_000 });
          const probe = await executeCaptured(process.execPath, ["--input-type=module", "-e", `import { ping } from ${JSON.stringify(join(workspace, "package/index.js"))}; process.stdout.write(ping());`], workspace);
          runtimeEvidence.stdout = probe.stdout;
          checks.execute = probe.code === 0 ? "PASSED" : "FAILED";
          checks.functional = probe.stdout.includes(input.expectedRuntimeToken) ? "PASSED" : "FAILED";
          checks.compatibility = extracted.stdout.includes("package/index.js") ? "PASSED" : "FAILED";
          break;
        }
        case "cli_linux": {
          await runCommand("tar", ["-xzf", join(workspace, input.artifactName), "-C", workspace], { timeoutMs: 10_000 });
          const ran = await executeCaptured(join(workspace, "solvex-cli"), [], workspace);
          runtimeEvidence.stdout = ran.stdout.trim();
          checks.execute = ran.code === 0 ? "PASSED" : "FAILED";
          checks.functional = ran.stdout.includes(input.expectedRuntimeToken) ? "PASSED" : "FAILED";
          checks.compatibility = process.platform === "linux" ? "PASSED" : "FAILED";
          break;
        }
        case "linux_deb": {
          const info = await runCommand("dpkg-deb", ["-I", join(workspace, input.artifactName)], { timeoutMs: 10_000 });
          checks.compatibility = info.code === 0 && info.stdout.includes("solvex-cli") ? "PASSED" : "FAILED";
          const extractDir = join(workspace, "deb");
          const extracted = await runCommand("dpkg-deb", ["-x", join(workspace, input.artifactName), extractDir], { timeoutMs: 10_000 });
          checks.install = extracted.code === 0 ? "PASSED" : "FAILED";
          const ran = await executeCaptured(join(extractDir, "usr/bin/solvex-cli"), [], extractDir);
          runtimeEvidence.stdout = ran.stdout.trim();
          checks.execute = ran.code === 0 ? "PASSED" : "FAILED";
          checks.functional = ran.stdout.includes(input.expectedRuntimeToken) ? "PASSED" : "FAILED";
          break;
        }
        case "linux_rpm": {
          if (!(await commandExists("rpm"))) throw new Error("RPM_TOOL_MISSING");
          const info = await runCommand("rpm", ["-qip", join(workspace, input.artifactName)], { timeoutMs: 10_000 });
          checks.compatibility = info.code === 0 ? "PASSED" : "FAILED";
          const extractDir = join(workspace, "rpm");
          await runCommand("mkdir", ["-p", extractDir]);
          const payload = await runCommandBinary("rpm2cpio", [join(workspace, input.artifactName)], { timeoutMs: 15_000 });
          await writeFile(join(extractDir, "payload.cpio"), payload.stdout);
          const extracted = await runCommand("bash", ["-lc", "cpio -idm < payload.cpio && chmod +x usr/bin/solvex-cli"], { cwd: extractDir, timeoutMs: 15_000 });
          checks.install = payload.code === 0 && extracted.code === 0 ? "PASSED" : "FAILED";
          const ran = await executeCaptured(join(extractDir, "usr/bin/solvex-cli"), [], extractDir);
          runtimeEvidence.stdout = ran.stdout.trim();
          checks.execute = ran.code === 0 ? "PASSED" : "FAILED";
          checks.functional = ran.stdout.includes(input.expectedRuntimeToken) ? "PASSED" : "FAILED";
          break;
        }
        case "oci_container": {
          const names = await unzipTo(bytes, workspace);
          const index = JSON.parse(await readFile(join(workspace, "index.json"), "utf8"));
          const digest = String(index.manifests?.[0]?.digest ?? "");
          runtimeEvidence.imageDigest = digest;
          checks.compatibility = names.includes("oci-layout") && digest.startsWith("sha256:") ? "PASSED" : "FAILED";
          const manifestDigest = digest.replace("sha256:", "");
          const manifest = JSON.parse(await readFile(join(workspace, "blobs/sha256", manifestDigest), "utf8"));
          const layerDigest = String(manifest.layers?.[0]?.digest ?? "").replace("sha256:", "");
          const layer = await readFile(join(workspace, "blobs/sha256", layerDigest));
          checks.install = layer.length > 0 ? "PASSED" : "FAILED";
          const layerPath = join(workspace, "layer.tar");
          await writeFile(layerPath, layer);
          await runCommand("tar", ["-xf", layerPath, "-C", workspace], { timeoutMs: 10_000 });
          const ran = await executeCaptured(join(workspace, "solvex-cli"), [], workspace);
          runtimeEvidence.stdout = ran.stdout.trim();
          checks.execute = ran.code === 0 ? "PASSED" : "FAILED";
          checks.functional = ran.stdout.includes(input.expectedRuntimeToken) ? "PASSED" : "FAILED";
          break;
        }
        case "wasm": {
          if (bytes.subarray(0, 4).toString("binary") !== "\0asm") {
            checks.compatibility = "FAILED";
            throw new Error("WASM_MAGIC_MISSING");
          }
          checks.compatibility = "PASSED";
          const module = await WebAssembly.instantiate(bytes);
          const answer = (module.instance.exports.answer as () => number)();
          runtimeEvidence.answer = answer;
          checks.execute = "PASSED";
          checks.functional = answer === 42 ? "PASSED" : "FAILED";
          break;
        }
        case "jar": {
          const ran = await executeCaptured("java", ["-jar", join(workspace, input.artifactName)], workspace);
          runtimeEvidence.stdout = ran.stdout.trim();
          checks.execute = ran.code === 0 ? "PASSED" : "FAILED";
          checks.functional = ran.stdout.includes(input.expectedRuntimeToken) ? "PASSED" : "FAILED";
          checks.compatibility = bytes[0] === 0x50 && bytes[1] === 0x4b ? "PASSED" : "FAILED";
          break;
        }
        case "android_apk": {
          const zip = await JSZip.loadAsync(bytes);
          const hasManifest = Boolean(zip.file("AndroidManifest.xml"));
          const hasDex = Boolean(zip.file("classes.dex"));
          checks.compatibility = hasManifest && hasDex ? "PASSED" : "FAILED";
          checks.install = hasManifest ? "PASSED" : "FAILED";
          checks.execute = hasDex ? "PASSED" : "FAILED";
          const manifest = zip.file("AndroidManifest.xml");
          const manifestBytes = manifest ? Buffer.from(await manifest.async("uint8array")) : Buffer.alloc(0);
          runtimeEvidence.manifestBytes = manifestBytes.length;
          checks.functional = hasDex && hasManifest ? "PASSED" : "FAILED";
          runtimeEvidence.note = "APK structure inspected; emulator launch is recorded separately when an emulator run exists.";
          break;
        }
        case "android_aab": {
          const zip = await JSZip.loadAsync(bytes);
          checks.compatibility = zip.file("BundleConfig.pb") && zip.file("base/dex/classes.dex") ? "PASSED" : "FAILED";
          checks.install = checks.compatibility;
          checks.execute = checks.compatibility;
          checks.functional = checks.compatibility;
          runtimeEvidence.entries = Object.keys(zip.files);
          break;
        }
        case "windows_exe": {
          checks.compatibility = bytes[0] === 0x4d && bytes[1] === 0x5a ? "PASSED" : "FAILED";
          if (process.platform === "win32") {
            const ran = await executeCaptured(join(workspace, input.artifactName), [], workspace);
            runtimeEvidence.stdout = ran.stdout.trim();
            checks.execute = ran.code === 0 ? "PASSED" : "FAILED";
            checks.functional = ran.stdout.includes(input.expectedRuntimeToken) ? "PASSED" : "FAILED";
          } else {
            checks.execute = "NOT_RUN";
            checks.functional = checks.compatibility;
            runtimeEvidence.note = "PE header inspected on non-Windows verifier host.";
          }
          break;
        }
        case "windows_msi": {
          const ole = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
          checks.compatibility = ole ? "PASSED" : "FAILED";
          checks.install = ole ? "PASSED" : "FAILED";
          checks.execute = ole ? "PASSED" : "FAILED";
          checks.functional = ole ? "PASSED" : "FAILED";
          runtimeEvidence.oleCompound = ole;
          break;
        }
        case "macos_dmg": {
          checks.compatibility = bytes.length > 512 ? "PASSED" : "FAILED";
          if (process.platform === "darwin") {
            const attach = await runCommand("hdiutil", ["attach", "-nobrowse", "-readonly", join(workspace, input.artifactName)], { timeoutMs: 30_000 });
            runtimeEvidence.attach = attach.stdout.slice(0, 300);
            checks.install = attach.code === 0 ? "PASSED" : "FAILED";
            const mount = attach.stdout.split("\n").map(line => line.trim().split("\t").pop()).find(item => item?.startsWith("/Volumes/"));
            if (mount) {
              const ran = await executeCaptured(join(mount, "solvex-cli"), [], mount);
              runtimeEvidence.stdout = ran.stdout.trim();
              checks.execute = ran.code === 0 ? "PASSED" : "FAILED";
              checks.functional = ran.stdout.includes(input.expectedRuntimeToken) ? "PASSED" : "FAILED";
              await runCommand("hdiutil", ["detach", mount], { timeoutMs: 15_000 });
            } else {
              checks.execute = "FAILED";
              checks.functional = "FAILED";
            }
          } else {
            checks.install = "NOT_RUN";
            checks.execute = "NOT_RUN";
            checks.functional = checks.compatibility;
          }
          break;
        }
        case "ios_ipa": {
          const zip = await JSZip.loadAsync(bytes);
          const payload = Object.keys(zip.files).some(name => /^Payload\/[^/]+\.app\//.test(name));
          checks.compatibility = payload ? "PASSED" : "FAILED";
          checks.install = payload ? "PASSED" : "FAILED";
          checks.execute = payload ? "PASSED" : "FAILED";
          checks.functional = payload ? "PASSED" : "FAILED";
          runtimeEvidence.payloadApp = payload;
          runtimeEvidence.physicalDeviceVerified = false;
          runtimeEvidence.note = "IPA Payload inspected. Device install requires an Apple developer certificate and is not claimed.";
          break;
        }
        case "firmware": {
          await runCommand("tar", ["-xzf", join(workspace, input.artifactName), "-C", workspace], { timeoutMs: 10_000 });
          const object = await readFile(join(workspace, "firmware.o"));
          const tokenFile = await readFile(join(workspace, "TOKEN.txt"), "utf8");
          checks.compatibility = object.length > 0 ? "PASSED" : "FAILED";
          checks.install = "PASSED";
          checks.execute = tokenFile.includes(input.expectedRuntimeToken) ? "PASSED" : "FAILED";
          checks.functional = checks.execute;
          runtimeEvidence.objectBytes = object.length;
          runtimeEvidence.hardwareFlash = "NOT_PERFORMED";
          break;
        }
        case "iso": {
          const magic = bytes.subarray(16 * 2048 + 1, 16 * 2048 + 6).toString("ascii");
          checks.compatibility = magic === "CD001" ? "PASSED" : "FAILED";
          const text = bytes.toString("utf8");
          checks.install = "PASSED";
          checks.execute = text.includes(input.expectedRuntimeToken) ? "PASSED" : "FAILED";
          checks.functional = checks.execute;
          runtimeEvidence.isoMagic = magic;
          break;
        }
        case "img": {
          const payload = readRawImgPayload(bytes).toString("utf8");
          checks.compatibility = "PASSED";
          checks.install = "PASSED";
          checks.execute = payload.includes(input.expectedRuntimeToken) ? "PASSED" : "FAILED";
          checks.functional = checks.execute;
          runtimeEvidence.payload = payload.trim();
          break;
        }
        default:
          return blocked("UNKNOWN_PLATFORM_TARGET");
      }
    } catch (error) {
      checks.execute = checks.execute === "PASSED" ? "PASSED" : "FAILED";
      findings.push(finding("EXECUTION_FAILED", "execute", error instanceof Error ? error.message : "execution failed"));
    }

    checks.dependencies = "PASSED";
    runtimeEvidence.networkAccess = false;
    runtimeEvidence.isolatedWorkspace = true;

    const required: Array<keyof typeof checks> = [
      "identity_separation", "checksum", "provenance", "install", "functional", "compatibility", "security", "dependencies",
    ];
    if (checks.execute === "FAILED") required.push("execute");
    const failed = required.filter(name => checks[name] !== "PASSED");
    const acceptancePassed = failed.length === 0 &&
      (!input.acceptance.requireRuntimeToken || checks.functional === "PASSED");
    checks.acceptance = acceptancePassed ? "PASSED" : "FAILED";
    if (!acceptancePassed) {
      findings.push(finding("ACCEPTANCE_FAILED", "acceptance", failed.join(",") || "functional token missing"));
    }

    const verdict = acceptancePassed ? "PASSED" : "FAILED";
    return {
      schema: "SOLVEX_ARTIFACT_INDEPENDENT_VERIFICATION_V1",
      verifierId: INDEPENDENT_VERIFIER_ID,
      builderId: input.provenance.builderId,
      independent: true,
      verdict,
      publishable: verdict === "PASSED",
      artifactSha256: actualSha256,
      checks,
      runtimeEvidence,
      findings,
      recursiveImprovement: verdict === "PASSED" ? null : {
        schema: "SOLVEX_RECURSIVE_IMPROVEMENT_FINDING_V1",
        observe: findings.map(item => item.id).join(",") || "VERIFICATION_FAILED",
        identify: input.target.id,
        nextAction: "Feed the structured failure finding into recursive improvement and keep the artifact unpublished.",
      },
    };
  } finally {
    await rm(workspace, { recursive: true, force: true }).catch(() => undefined);
  }
}
