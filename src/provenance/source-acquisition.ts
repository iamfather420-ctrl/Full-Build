import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export interface PublicFetchPolicy {
  allowedHosts: readonly string[];
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  userAgent: string;
}

export interface PublicFetchResult {
  finalUrl: string;
  status: number;
  contentType: string | null;
  retrievedAt: string;
  body: Uint8Array;
  sha256: string;
}

type Lookup = (hostname: string) => Promise<Array<{ address: string; family: number }>>;
type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

function isPublicIpv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = parts;
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51) ||
    (a === 203 && b === 0));
}

function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return isPublicIpv4(address);
  if (family === 6) {
    const normalized = address.toLowerCase();
    // Only globally-routable 2000::/3; exclude documentation and transition ranges.
    return normalized.startsWith("2") || normalized.startsWith("3");
  }
  return false;
}

function hostAllowed(hostname: string, allowedHosts: readonly string[]): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return allowedHosts.some(item => {
    const allowed = item.toLowerCase().replace(/\.$/, "");
    return host === allowed;
  });
}

export async function validatePublicSourceUrl(
  rawUrl: string,
  policy: PublicFetchPolicy,
  resolve: Lookup = async hostname => lookup(hostname, { all: true, verbatim: true }),
): Promise<URL> {
  let url: URL;
  try { url = new URL(rawUrl); } catch { throw new Error("SOURCE_URL_INVALID"); }
  if (url.protocol !== "https:" || url.username || url.password || url.port && url.port !== "443" ||
      !hostAllowed(url.hostname, policy.allowedHosts)) {
    throw new Error("SOURCE_URL_NOT_ALLOWED");
  }
  const literalFamily = isIP(url.hostname);
  const addresses = literalFamily
    ? [{ address: url.hostname, family: literalFamily }]
    : await resolve(url.hostname);
  if (!addresses.length || addresses.some(item => !isPublicAddress(item.address))) {
    throw new Error("SOURCE_HOST_RESOLVES_TO_NON_PUBLIC_ADDRESS");
  }
  return url;
}

/**
 * Fetches a bounded public HTTPS resource. Redirects are manually revalidated,
 * and every DNS answer must be globally routable to reduce SSRF/rebinding risk.
 * Deployments should additionally enforce outbound network egress policy.
 */
export async function fetchPublicSource(
  rawUrl: string,
  policy: PublicFetchPolicy,
  dependencies: { resolve?: Lookup; fetcher?: Fetcher } = {},
): Promise<PublicFetchResult> {
  const maxBytes = policy.maxBytes ?? 2_000_000;
  const timeoutMs = policy.timeoutMs ?? 10_000;
  const maxRedirects = policy.maxRedirects ?? 3;
  if (!Number.isInteger(maxBytes) || maxBytes < 1 || maxBytes > 10_000_000 ||
      !Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30_000 ||
      !Number.isInteger(maxRedirects) || maxRedirects < 0 || maxRedirects > 5 ||
      !policy.userAgent.trim()) throw new Error("SOURCE_FETCH_POLICY_INVALID");

  const fetcher = dependencies.fetcher ?? fetch;
  let current = rawUrl;
  for (let redirects = 0; ; redirects++) {
    const url = await validatePublicSourceUrl(current, policy, dependencies.resolve);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetcher(url.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: { "user-agent": policy.userAgent, accept: "text/html,application/json,text/plain,application/xml" },
      });

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        if (redirects >= maxRedirects) throw new Error("SOURCE_REDIRECT_LIMIT_EXCEEDED");
        const location = response.headers.get("location");
        if (!location) throw new Error("SOURCE_REDIRECT_LOCATION_MISSING");
        current = new URL(location, url).toString();
        continue;
      }
      if (!response.ok) throw new Error(`SOURCE_HTTP_STATUS_${response.status}`);
      const length = Number(response.headers.get("content-length") ?? 0);
      if (length > maxBytes) throw new Error("SOURCE_RESPONSE_TOO_LARGE");
      const reader = response.body?.getReader();
      if (!reader) throw new Error("SOURCE_RESPONSE_BODY_MISSING");
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel();
            throw new Error("SOURCE_RESPONSE_TOO_LARGE");
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      const body = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
      const { createHash } = await import("node:crypto");
      return {
        finalUrl: url.toString(),
        status: response.status,
        contentType: response.headers.get("content-type"),
        retrievedAt: new Date().toISOString(),
        body,
        sha256: createHash("sha256").update(body).digest("hex"),
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
