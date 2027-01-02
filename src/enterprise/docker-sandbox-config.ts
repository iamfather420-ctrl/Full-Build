/**
 * Docker sandbox host wiring for Stage 6 (enterprise worker).
 *
 * The worker talks to a remote Docker daemon (Oracle Always Free host) over
 * mutual TLS. This module is the single place that:
 *  - materializes client certs from Render secret files (/etc/secrets/*)
 *    or PEM env vars into a private tmp dir (0700 dir, 0400 key),
 *  - validates the full config with exact blocker codes (never values),
 *  - preflights daemon reachability + pinned image presence (pull by
 *    digest if absent), cached per process.
 * Fail-closed: any gap => exact blocker code, Stage 6 BLOCKED.
 * Secret values are never logged or returned.
 */
import { spawn } from "node:child_process";
import {
  chmodSync, closeSync, constants as fsConstants, existsSync, fchmodSync,
  lstatSync, mkdirSync, openSync, readFileSync, statSync, writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type SandboxBlockerCode =
  | "DOCKER_HOST_MISSING" | "DOCKER_HOST_INVALID" | "DOCKER_TLS_VERIFY_MISSING"
  | "TLS_CERT_MISSING" | "TLS_CERT_INVALID" | "IMAGE_MISSING" | "IMAGE_UNPINNED"
  | "DOCKER_UNREACHABLE" | "IMAGE_ABSENT" | "SOURCE_INVALID" | "RECEIPT_INVALID"
  | "SANDBOX_EXECUTION_FAILED";

export interface DockerSandboxConfigStatus {
  ready: boolean;
  blocker: SandboxBlockerCode | null;
  missing: string[];
  certSource: "cert_path" | "secret_files" | "pem_env" | "none";
  imageDigest: string | null;
}

const CERT_FILES = ["ca.pem", "cert.pem", "key.pem"] as const;
const PEM_ENV: Record<(typeof CERT_FILES)[number], string> = {
  "ca.pem": "SOLVEX_DOCKER_CA_PEM",
  "cert.pem": "SOLVEX_DOCKER_CERT_PEM",
  "key.pem": "SOLVEX_DOCKER_KEY_PEM",
};
const SECRET_FILE_NAMES: Record<(typeof CERT_FILES)[number], string[]> = {
  "ca.pem": ["solvex-docker-ca.pem", "ca.pem"],
  "cert.pem": ["solvex-docker-cert.pem", "cert.pem"],
  "key.pem": ["solvex-docker-key.pem", "key.pem"],
};

export function sandboxImageDigest(image: string): string | null {
  const m = image.trim().match(/@(sha256:[a-f0-9]{64})$/i);
  return m ? m[1].toLowerCase() : null;
}

function certDirValid(dir: string): boolean {
  try {
    // Fail closed on symlinks: a symlinked cert dir/file could point the
    // private key at an attacker-chosen location.
    const dirStat = lstatSync(dir);
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return false;
    return CERT_FILES.every(f => {
      const st = lstatSync(join(dir, f));
      return !st.isSymbolicLink() && st.isFile() && st.size > 0;
    });
  } catch { return false; }
}

/**
 * Materialize certs if DOCKER_CERT_PATH does not already point at a valid
 * bundle. Sources, in order: existing DOCKER_CERT_PATH, Render secret
 * files under SOLVEX_DOCKER_SECRET_DIR (default /etc/secrets), PEM env
 * vars. On success sets process.env.DOCKER_CERT_PATH. Never logs values.
 */
export function materializeDockerCerts(env: NodeJS.ProcessEnv = process.env): DockerSandboxConfigStatus["certSource"] {
  const existing = env.DOCKER_CERT_PATH?.trim();
  if (existing && certDirValid(existing)) return "cert_path";
  const secretDir = env.SOLVEX_DOCKER_SECRET_DIR?.trim() || "/etc/secrets";
  const fromFiles = CERT_FILES.map(f => {
    for (const name of SECRET_FILE_NAMES[f]) {
      const p = join(secretDir, name);
      if (existsSync(p)) { try { return readFileSync(p, "utf8"); } catch { return ""; } }
    }
    return "";
  });
  const fromEnv = CERT_FILES.map(f => (env[PEM_ENV[f]] ?? "").replace(/\\n/g, "\n"));
  const contents = fromFiles.every(c => c.includes("BEGIN")) ? fromFiles
    : fromEnv.every(c => c.includes("BEGIN")) ? fromEnv : null;
  if (!contents) return "none";
  const source = contents === fromFiles ? "secret_files" as const : "pem_env" as const;
  const dir = join(tmpdir(), "solvex-docker-certs");
  try {
    // Refuse a pre-planted symlink (or non-directory) at the destination:
    // following it would write the private key outside the private dir.
    try {
      const existingDir = lstatSync(dir);
      if (existingDir.isSymbolicLink() || !existingDir.isDirectory()) return "none";
    } catch { /* absent: created below */ }
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    // mkdir mode applies only on creation; enforce on pre-existing dirs too.
    chmodSync(dir, 0o700);
    // Pre-check every destination before writing any of them, so a
    // planted symlink refuses the whole materialization untouched.
    for (const f of CERT_FILES) {
      try {
        const existingFile = lstatSync(join(dir, f));
        if (existingFile.isSymbolicLink() || !existingFile.isFile()) return "none";
      } catch { /* absent: created by the write below */ }
    }
    for (const [i, f] of CERT_FILES.entries()) {
      const target = join(dir, f);
      try {
        // A previous materialization left files read-only; make writable
        // for the rewrite, then chmod to the final mode after writing
        // (open mode applies only on creation).
        chmodSync(target, 0o600);
      } catch { /* absent: created by the write below */ }
      // O_NOFOLLOW closes the check/write race: if the destination was
      // swapped for a symlink after the pre-check, the open fails closed
      // instead of writing the key through the link.
      const fd = openSync(target,
        fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_TRUNC | fsConstants.O_NOFOLLOW,
        0o600);
      try {
        writeSync(fd, contents[i].endsWith("\n") ? contents[i] : contents[i] + "\n");
        fchmodSync(fd, f === "key.pem" ? 0o400 : 0o444);
      } finally {
        closeSync(fd);
      }
    }
  } catch {
    return "none";
  }
  env.DOCKER_CERT_PATH = dir;
  return source;
}

/** Pure config validation. Returns exact blocker, env-var names only. */
export function validateDockerSandboxConfig(
  env: NodeJS.ProcessEnv = process.env,
  certSource: DockerSandboxConfigStatus["certSource"] = "none",
): DockerSandboxConfigStatus {
  const missing: string[] = [];
  const host = env.DOCKER_HOST?.trim() ?? "";
  const image = env.SOLVEX_SANDBOX_IMAGE?.trim() ?? "";
  const digest = sandboxImageDigest(image);
  const base = { certSource, imageDigest: digest };
  if (!host) return { ready: false, blocker: "DOCKER_HOST_MISSING", missing: ["DOCKER_HOST"], ...base };
  if (!/^tcp:\/\/[^\s/:]+:\d+$/.test(host)) return { ready: false, blocker: "DOCKER_HOST_INVALID", missing: ["DOCKER_HOST"], ...base };
  if (env.DOCKER_TLS_VERIFY?.trim() !== "1") return { ready: false, blocker: "DOCKER_TLS_VERIFY_MISSING", missing: ["DOCKER_TLS_VERIFY"], ...base };
  const certPath = env.DOCKER_CERT_PATH?.trim() ?? "";
  if (!certPath || !certDirValid(certPath)) {
    return { ready: false, blocker: "TLS_CERT_MISSING", missing: ["DOCKER_CERT_PATH (ca.pem/cert.pem/key.pem)"], ...base };
  }
  try {
    const keyMode = statSync(join(certPath, "key.pem")).mode & 0o077;
    if (keyMode !== 0 && certSource !== "cert_path") throw new Error("key perms");
    for (const f of CERT_FILES) {
      if (!readFileSync(join(certPath, f), "utf8").includes("BEGIN")) throw new Error("pem");
    }
  } catch {
    return { ready: false, blocker: "TLS_CERT_INVALID", missing: ["DOCKER_CERT_PATH (valid PEM bundle)"], ...base };
  }
  if (!image) return { ready: false, blocker: "IMAGE_MISSING", missing: ["SOLVEX_SANDBOX_IMAGE"], ...base };
  if (!digest) return { ready: false, blocker: "IMAGE_UNPINNED", missing: ["SOLVEX_SANDBOX_IMAGE (name@sha256:<digest>)"], ...base };
  return { ready: true, blocker: null, missing, ...base };
}

export type DockerCliRunner = (args: string[], env: NodeJS.ProcessEnv, timeoutMs: number) =>
  Promise<{ code: number | null; output: string }>;

export const runDockerCli: DockerCliRunner = (args, env, timeoutMs) => new Promise(resolve => {
  const child = spawn("docker", args, { stdio: ["ignore", "pipe", "pipe"], env });
  let output = "";
  const timer = setTimeout(() => { child.kill("SIGKILL"); }, timeoutMs);
  child.stdout.on("data", b => { output += b.toString(); });
  child.stderr.on("data", b => { output += b.toString(); });
  child.on("error", () => { clearTimeout(timer); resolve({ code: null, output }); });
  child.on("close", code => { clearTimeout(timer); resolve({ code, output }); });
});

export function dockerClientEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return {
    PATH: env.PATH ?? "/usr/bin:/bin",
    DOCKER_HOST: env.DOCKER_HOST, DOCKER_TLS_VERIFY: env.DOCKER_TLS_VERIFY,
    DOCKER_CERT_PATH: env.DOCKER_CERT_PATH,
  };
}

let preflightCache: { key: string; at: number; blocker: SandboxBlockerCode | null } | null = null;

/**
 * Daemon + image preflight: `docker version`, then image inspect; if the
 * pinned image is absent, pull by digest once. Cached 60s per config.
 */
export async function preflightDockerSandbox(
  env: NodeJS.ProcessEnv = process.env,
  run: DockerCliRunner = runDockerCli,
  now: () => number = Date.now,
): Promise<SandboxBlockerCode | null> {
  const image = env.SOLVEX_SANDBOX_IMAGE?.trim() ?? "";
  const key = `${env.DOCKER_HOST}|${image}`;
  if (preflightCache && preflightCache.key === key && now() - preflightCache.at < 60_000) {
    return preflightCache.blocker;
  }
  const clientEnv = dockerClientEnv(env);
  let blocker: SandboxBlockerCode | null = null;
  const version = await run(["version", "--format", "{{.Server.Version}}"], clientEnv, 15_000);
  if (version.code !== 0) blocker = "DOCKER_UNREACHABLE";
  else {
    const inspect = await run(["image", "inspect", image, "--format", "{{.Id}}"], clientEnv, 15_000);
    if (inspect.code !== 0) {
      const pull = await run(["pull", image], clientEnv, 300_000);
      if (pull.code !== 0) blocker = "IMAGE_ABSENT";
    }
  }
  preflightCache = { key, at: now(), blocker };
  return blocker;
}

export function resetDockerPreflightCache(): void { preflightCache = null; }

/** Boot hook: materialize + validate + structured status (no values). */
export function initializeDockerSandbox(env: NodeJS.ProcessEnv = process.env): DockerSandboxConfigStatus {
  const certSource = materializeDockerCerts(env);
  const status = validateDockerSandboxConfig(env, certSource);
  console.log(JSON.stringify({
    event: "enterprise_worker_docker_sandbox_config",
    status: status.ready ? "ready" : "blocked",
    blocker: status.blocker, missing: status.missing, cert_source: status.certSource,
  }));
  return status;
}
