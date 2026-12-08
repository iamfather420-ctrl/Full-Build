import type { Request, Response } from "express";
import { browserFacingLocation } from "./publicOrigin.js";

const ALLOWED_KINETIC_HOST = "solvex-kinetic-120-clone.onrender.com";

export function resolveKineticBaseUrl(env: Record<string, string | undefined> = process.env): URL | null {
  const raw = env.SOLVEX_KINETIC_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.hostname.toLowerCase() !== ALLOWED_KINETIC_HOST ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return url;
  } catch { return null; }
}

function readRequestHeader(req: Request, name: string): string {
  const value = req.headers[name.toLowerCase()];
  return (Array.isArray(value) ? value[0] : value ?? "").split(",")[0].trim();
}

function requestBody(req: Request): BodyInit | undefined {
  if (["GET", "HEAD"].includes(req.method.toUpperCase())) return undefined;
  if (req.body === undefined || req.body === null) return undefined;
  if (typeof req.body === "string") return req.body;
  if (Buffer.isBuffer(req.body)) return req.body.toString("utf8");
  return JSON.stringify(req.body);
}

/** Same-origin Vercel transport. Render remains authoritative for OIDC and tenant sessions. */
export async function proxyKineticRequest(req: Request, res: Response): Promise<void> {
  try {
    const base = resolveKineticBaseUrl();
    if (!base) {
      res.setHeader("Cache-Control", "no-store");
      res.status(503).json({ state: "KINETIC_UPSTREAM_NOT_CONFIGURED" });
      return;
    }

    const incoming = new URL(req.url ?? "/", "https://uarefake.com");
    const target = new URL(incoming.pathname + incoming.search, base);
    const headers = new Headers();
    for (const name of ["accept", "content-type", "cookie", "authorization", "origin", "user-agent",
      "x-request-id", "x-correlation-id"]) {
      const value = readRequestHeader(req, name);
      if (value) headers.set(name, value);
    }

    // Never trust a caller-provided x-forwarded-host. Use Vercel's routed Host.
    const host = readRequestHeader(req, "host");
    headers.set("x-forwarded-host", host || "uarefake.com");
    headers.set("x-forwarded-proto", "https");
    const forwardedFor = readRequestHeader(req, "x-forwarded-for");
    if (forwardedFor) headers.set("x-forwarded-for", forwardedFor);
    else if (req.ip) headers.set("x-forwarded-for", req.ip);

    const body = requestBody(req);
    const bodyBytes = typeof body === "string" ? Buffer.byteLength(body, "utf8")
      : body && typeof body === "object" && "byteLength" in body
        ? Number((body as { byteLength: number }).byteLength) : 0;
    if (bodyBytes > 1_000_000) {
      res.setHeader("Cache-Control", "no-store");
      res.status(413).json({ state: "REQUEST_TOO_LARGE" });
      return;
    }

    const upstream = await fetch(target, {
      method: req.method, headers, body, redirect: "manual", cache: "no-store",
      signal: AbortSignal.timeout(65_000),
    });
    res.status(upstream.status);
    const location = upstream.headers.get("location");
    if (location) {
      const safeLocation = browserFacingLocation(location);
      if (!safeLocation) {
        res.setHeader("Cache-Control", "no-store");
        res.status(502).json({ state: "UNTRUSTED_REDIRECT" });
        return;
      }
      res.setHeader("location", safeLocation);
    }
    for (const name of ["content-type", "cache-control", "pragma", "vary",
      "www-authenticate", "retry-after", "expires", "etag"]) {
      const value = upstream.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    // Preserve each Set-Cookie field independently. A callback can clear four
    // short-lived OIDC cookies and issue the durable sid cookie in one response.
    // Some Fetch runtimes expose getSetCookie(); older ones coalesce fields.
    const getSetCookie = (upstream.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
    const cookies = getSetCookie?.call(upstream.headers);
    if (cookies?.length) {
      res.setHeader("set-cookie", cookies);
    } else {
      const combined = upstream.headers.get("set-cookie");
      if (combined) {
        const splitCookies = combined.split(/,(?=\s*[A-Za-z0-9!#$%&'*+.^_|~-]+=)/);
        res.setHeader("set-cookie", splitCookies);
      }
    }
    if (!upstream.headers.has("cache-control")) res.setHeader("Cache-Control", "no-store");
    if (req.method.toUpperCase() === "HEAD" || upstream.status === 204 || upstream.status === 304) {
      res.end(); return;
    }
    res.end(Buffer.from(await upstream.arrayBuffer()));
  } catch {
    console.error("[SOLVEX-KINETIC-PROXY] upstream request failed", {
      method: req.method, path: req.url,
    });
    if (!res.headersSent) {
      res.setHeader("Cache-Control", "no-store");
      res.status(502).json({ state: "KINETIC_UPSTREAM_UNAVAILABLE" });
    }
  }
}
