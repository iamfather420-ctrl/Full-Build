import { pathToFileURL } from "node:url";

/** Private bind check for the dedicated engine listener. Plaintext 2375 and public binds are rejected. */

function ipv4Parts(host) {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const numbers = parts.map((part) => Number(part));
  if (numbers.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  if (parts.some((part) => part.length > 1 && part.startsWith("0"))) return null;
  return numbers;
}

function isPrivateHost(host) {
  const name = host.toLowerCase();
  if (name === "0.0.0.0" || name === "::" || name === "localhost") return false;
  const ipv4 = ipv4Parts(name);
  if (ipv4) {
    const [a, b] = ipv4;
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    return false;
  }
  if (name.includes(":")) {
    const head = name.split(":")[0];
    return /^f[cd][0-9a-f]{0,2}$/i.test(head) || /^fe80$/i.test(head);
  }
  return false;
}

export function validateEngineBind(bind) {
  const value = String(bind ?? "").trim();
  const match = value.match(/^(?:\[([0-9a-f:]+)\]|([0-9a-f:.]+)):(\d{1,5})$/i);
  if (!match) return { ok: false, reason: "ENGINE_BIND_MUST_BE_HOST_PORT" };
  const host = match[1] || match[2];
  const port = Number(match[3]);
  if (port !== 2376) return { ok: false, reason: "ENGINE_TLS_PORT_2376_REQUIRED" };
  if (!isPrivateHost(host)) return { ok: false, reason: "ENGINE_BIND_MUST_BE_PRIVATE" };
  return { ok: true, host, port };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = validateEngineBind(process.argv[2]);
  if (!result.ok) {
    console.error(result.reason);
    process.exit(1);
  }
}
