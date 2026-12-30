import type { NextFunction, Request, Response } from "express";

/**
 * Browser and native origins already trusted by Kinetic marketplace and Daisy
 * CORS checks. Unknown origins fail closed and receive no ACAO header.
 */
export const SOLVEX_ALLOWED_ORIGINS = new Set([
  "https://uarefake.com",
  "https://www.uarefake.com",
  "https://uarefake.space",
  "https://www.uarefake.space",
  "https://localhost",
  "capacitor://localhost",
  "ionic://localhost",
]);

export function isAllowedSolvexOrigin(origin: string | undefined): boolean {
  return Boolean(origin && SOLVEX_ALLOWED_ORIGINS.has(origin));
}

export function solvexCorsOrigin(
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void,
): void {
  if (!origin) {
    callback(null, true);
    return;
  }
  callback(null, SOLVEX_ALLOWED_ORIGINS.has(origin));
}

export function applySecurityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  // Inline script/style remain required by the existing customer workspace HTML.
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
  );
  next();
}
