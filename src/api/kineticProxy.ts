import type { Request, Response } from "express";

const ALLOWED_KINETIC_HOST = "solvex-kinetic-120-clone.onrender.com";

export function resolveKineticBaseUrl(env: Record<string, string | undefined> = process.env): URL | null {
  const raw = env.SOLVEX_KINETIC_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (
      url.protocol !== "https:" ||
      url.hostname.toLowerCase() !== ALLOWED_KINETIC_HOST ||
      url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash
    ) return null;
    return url;
  } catch {
    return null;
  }
}

function firstHeader(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value ?? "").split(",")[0].trim();
}

function requestBody(req: Request): BodyInit | undefined {
  if (["GET", "HEAD"].includes(req.method.toUpperCase())) return undefined;
  if (req.body === undefined || req.body === null) return undefined;
  if (typeof req.body === "string") return req.body;
  // These proxied endpoints accept JSON; normalize any raw Buffer to UTF-8
  // rather than passing Node's Buffer generic through the Fetch BodyInit type.
  if (Buffer.isBuffer(req.body)) return req.body.toString("utf8");
  return JSON.stringify(req.body);
}

/**
 * Vercel is the public same-origin frontend. Render owns OIDC, tenant sessions,
 * enterprise persistence, and Kinetic execution. Proxying preserves the browser
 * cookie boundary while keeping database and OIDC secrets on Render.
 */
export async function proxyKineticRequest(req: Request, res: Response): Promise<void> {
  const base = resolveKineticBaseUrl();
  if (!base) {
    res.setHeader("Cache-Control", "no-store");
    res.status(503).json({ state: "KINETIC_UPSTREAM_NOT_CONFIGURED" });
    return;
  }

  const incoming = new URL(req.url ?? "/", "https://uarefake.com");
  const target = new URL(incoming.pathname + incoming.search, base);
  const headers = new Headers();
  for (const name of ["accept", "content-type", "cookie", "authorization", "origin", "user-agent", "x-request-id", "x-correlation-id"]) {
    const value = req.get(name);
    if (value) headers.set(name, value);
  }

  // Host is supplied by Vercel's request routing; do not trust a client-supplied
  // x-forwarded-host header when constructing the upstream OIDC callback URL.
  const host = firstHeader(req.headers.host);
  headers.set("x-forwarded-host", host || "uarefake.com");
  headers.set("x-forwarded-proto", "https");
  const forwardedFor = firstHeader(req.headers["x-forwarded-for"]);
  if (forwardedFor) headers.set("x-forwarded-for", forwardedFor);
  else if (req.ip) headers.set("x-forwarded-for", req.ip);

  const body = requestBody(req);
  const bodyBytes = typeof body === "string" ? Buffer.byteLength(body, "utf8")
    : body && typeof body === "object" && "byteLength" in body ? Number((body as { byteLength: number }).byteLength) : 0;
  if (bodyBytes > 1_000_000) {
    res.setHeader("Cache-Control", "no-store");
    res.status(413).json({ state: "REQUEST_TOO_LARGE" });
    return;
  }

  try {
    const upstream = await fetch(target, {
      method: req.method,
      headers,
      body,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(65_000),
    });

    res.status(upstream.status);
    for (const name of ["content-type", "cache-control", "pragma", "location", "vary", "www-authenticate", "retry-after", "expires", "etag"]) {
      const value = upstream.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    const cookieHeaders = (upstream.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.();
    if (cookieHeaders?.length) res.setHeader("set-cookie", cookieHeaders);
    else {
      const cookieHeader = upstream.headers.get("set-cookie");
      if (cookieHeader) res.setHeader("set-cookie", cookieHeader);
    }
    if (!upstream.headers.has("cache-control")) res.setHeader("Cache-Control", "no-store");

    if (req.method.toUpperCase() === "HEAD" || upstream.status === 204 || upstream.status === 304) {
      res.end();
      return;
    }
    res.end(Buffer.from(await upstream.arrayBuffer()));
  } catch {
    console.error("[SOLVEX-KINETIC-PROXY] upstream request failed", {
      method: req.method,
      path: incoming.pathname,
    });
    if (!res.headersSent) {
      res.setHeader("Cache-Control", "no-store");
      res.status(502).json({ state: "KINETIC_UPSTREAM_UNAVAILABLE" });
    }
  }
}
