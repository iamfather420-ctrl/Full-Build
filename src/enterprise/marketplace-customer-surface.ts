export const MARKETPLACE_PUBLIC_ORIGINS = new Set([
  "https://uarefake.com",
  "https://www.uarefake.com",
  "https://uarefake.space",
  "https://www.uarefake.space",
  "https://localhost",
  "capacitor://localhost",
  "ionic://localhost",
]);

export const MARKETPLACE_SITE_ORIGIN = "https://uarefake.com";
export const VERIFICATION_SITE_ORIGIN = "https://uarefake.space";

export function productPageUrl(slug: string): string {
  return `${MARKETPLACE_SITE_ORIGIN}/marketplace/products/${encodeURIComponent(slug)}`;
}

export function verificationPageUrl(jobId: string): string {
  return `${VERIFICATION_SITE_ORIGIN}/workspace?job=${encodeURIComponent(jobId)}`;
}

export function applyMarketplaceCors(
  originHeader: string | undefined,
  res: { setHeader(name: string, value: string): void },
): boolean {
  const origin = originHeader?.trim() ?? "";
  if (!origin) return true;
  if (!MARKETPLACE_PUBLIC_ORIGINS.has(origin)) return false;
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Accept, Content-Type, Authorization");
  return true;
}

export function customerSafeError(code: string): { state: string; message: string } {
  const messages: Record<string, string> = {
    AUTHORIZATION_REQUIRED: "Sign in to continue.",
    NOT_FOUND: "The requested product or verification record was not found.",
    ORIGIN_NOT_ALLOWED: "This request origin is not allowed.",
    VERIFICATION_UNAVAILABLE: "Verification is temporarily unavailable.",
    CATALOG_UNAVAILABLE: "The marketplace catalog is temporarily unavailable.",
    REVERIFY_NOT_CONFIRMED: "Re-verification could not be completed.",
    INVALID_ID: "The requested identifier is invalid.",
  };
  return { state: code, message: messages[code] ?? "The request could not be completed." };
}
