export const PUBLIC_APP_HOSTS = new Set(["uarefake.com", "www.uarefake.com", "uarefake.space", "www.uarefake.space"]);
export const KINETIC_BACKEND_HOST = "solvex-kinetic-120-clone.onrender.com";
const NEON_AUTH_HOST_SUFFIX = ".neonauth.c-4.us-east-2.aws.neon.tech";

function firstHeader(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value ?? "").split(",")[0].trim().toLowerCase();
}

/**
 * Browser origin for OIDC redirects. A Render hostname is never accepted, even
 * when it arrives in x-forwarded-host, because Render may replace that header
 * with its own public host.
 */
export function trustedPublicOrigin(headers: {
  host?: string | string[];
  "x-forwarded-host"?: string | string[];
} | undefined): string {
  const forwarded = firstHeader(headers?.["x-forwarded-host"]);
  const host = firstHeader(headers?.host);
  if (PUBLIC_APP_HOSTS.has(forwarded)) return `https://${forwarded}`;
  if (PUBLIC_APP_HOSTS.has(host)) return `https://${host}`;
  return "https://uarefake.com";
}

/**
 * Translate an upstream Location into a browser navigation that stays on
 * the trusted SOLVEX app domains, or a Neon Auth URL. Render hostnames become same-origin paths.
 * Anything else is rejected.
 */
export function browserFacingLocation(value: string): string | null {
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  const path = `${url.pathname}${url.search}`;
  if (!path.startsWith("/") || path.startsWith("//")) return null;
  if (host === KINETIC_BACKEND_HOST || PUBLIC_APP_HOSTS.has(host)) return path;
  if (host.endsWith(NEON_AUTH_HOST_SUFFIX) && host !== NEON_AUTH_HOST_SUFFIX.slice(1)) return url.toString();
  return null;
}
