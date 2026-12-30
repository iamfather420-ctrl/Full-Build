import type { Request, Response } from "express";

/**
 * Browser and native origins allowed to call Daisy on the Kinetic Render service.
 * Android WebView / Capacitor / Ionic origins match the marketplace CORS list
 * used for the native app. Same-origin checks are not used: .com, .space, and
 * the Android app are cross-origin to solvex-kinetic-120-clone.
 */
export const DAISY_ALLOWED_ORIGINS = new Set([
  "https://uarefake.com",
  "https://www.uarefake.com",
  "https://uarefake.space",
  "https://www.uarefake.space",
  "https://localhost",
  "capacitor://localhost",
  "ionic://localhost",
]);

export function daisyRequestOrigin(req: Request): string {
  return (req.get("origin") ?? "").trim();
}

export function isAllowedDaisyOrigin(origin: string | undefined): boolean {
  return Boolean(origin && DAISY_ALLOWED_ORIGINS.has(origin));
}

export function applyDaisyCors(req: Request, res: Response): void {
  const origin = daisyRequestOrigin(req);
  if (!DAISY_ALLOWED_ORIGINS.has(origin)) return;
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Credentials", "true");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Max-Age", "600");
}

/**
 * Cross-origin browser calls must present an allowlisted Origin.
 * Native clients may omit Origin when a verified tenant session is present.
 * Public unauthenticated calls always require an allowlisted Origin.
 */
export function daisyOriginDecision(req: Request, authenticated: boolean): "allow" | "reject" {
  const origin = daisyRequestOrigin(req);
  if (!origin) return authenticated ? "allow" : "reject";
  return isAllowedDaisyOrigin(origin) ? "allow" : "reject";
}
