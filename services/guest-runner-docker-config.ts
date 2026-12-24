import { lstatSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

export type GuestDockerEnvironment = Record<string, string | undefined>;
export type GuestDockerMtlsCheck =
  | { ok: true; host: string; certPath: string; engineId: string }
  | { ok: false; reason: string };

/** Rejects local/unverified Docker and requires a pinned dedicated engine identity. */
export function validateGuestDockerMtls(env: GuestDockerEnvironment = process.env): GuestDockerMtlsCheck {
  const host = env.DOCKER_HOST?.trim() ?? "";
  const certPath = env.DOCKER_CERT_PATH?.trim() ?? "";
  const engineId = env.SOLVEX_GUEST_DOCKER_ENGINE_ID?.trim() ?? "";
  if (!/^tcp:\/\/[^/?#\s:@]+:\d{1,5}$/.test(host)) return { ok: false, reason: "DOCKER_HOST_MUST_BE_REMOTE_TCP" };
  const hostname = host.slice(6).split(":")[0].toLowerCase();
  if (["localhost", "127.0.0.1", "::1", "0.0.0.0"].includes(hostname)) return { ok: false, reason: "DOCKER_HOST_MUST_NOT_BE_LOOPBACK" };
  const port = Number(host.slice(host.lastIndexOf(":") + 1));
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, reason: "DOCKER_HOST_PORT_INVALID" };
  if (env.DOCKER_TLS_VERIFY !== "1") return { ok: false, reason: "DOCKER_TLS_VERIFY_MUST_BE_ENABLED" };
  if (!certPath || !isAbsolute(certPath)) return { ok: false, reason: "DOCKER_CERT_PATH_MUST_BE_ABSOLUTE" };
  if (!/^[A-Za-z0-9:_-]{8,128}$/.test(engineId)) return { ok: false, reason: "DEDICATED_DOCKER_ENGINE_ID_REQUIRED" };
  try {
    const directory = lstatSync(resolve(certPath));
    if (!directory.isDirectory() || directory.isSymbolicLink()) return { ok: false, reason: "DOCKER_CERT_PATH_INVALID" };
    for (const filename of ["ca.pem", "cert.pem", "key.pem"]) {
      const file = lstatSync(resolve(certPath, filename));
      if (!file.isFile() || file.isSymbolicLink() || file.size === 0) return { ok: false, reason: "DOCKER_MTLS_CERTIFICATE_SET_INCOMPLETE" };
      if (filename === "key.pem" && (file.mode & 0o077) !== 0) return { ok: false, reason: "DOCKER_CLIENT_PRIVATE_KEY_PERMISSIONS_TOO_OPEN" };
    }
  } catch {
    return { ok: false, reason: "DOCKER_MTLS_CERTIFICATE_SET_UNAVAILABLE" };
  }
  return { ok: true, host, certPath, engineId };
}
