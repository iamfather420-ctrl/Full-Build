import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { neon } from "@neondatabase/serverless";

const router = Router();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isTrustedAdminProxy(req: Request, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  const secret = process.env.SOLVEX_PUBLIC_INQUIRY_ADMIN_PROXY_SECRET?.trim() ?? "";
  const timestamp = req.header("x-solvex-admin-timestamp") ?? "";
  const signature = req.header("x-solvex-admin-signature") ?? "";
  const tenantId = typeof req.tenantClaims?.tenant_id === "string" ? req.tenantClaims.tenant_id : "";
  if (!secret || !/^\d{10}$/.test(timestamp) || Math.abs(nowSeconds - Number(timestamp)) > 60 ||
      !/^[a-f0-9]{64}$/.test(signature) || !tenantId) return false;
  const bodyText = req.method.toUpperCase() === "GET" ? "" : JSON.stringify(req.body ?? {});
  const path = req.originalUrl.split("?")[0];
  const payload = [timestamp, req.method.toUpperCase(), path, tenantId, bodyText].join("\n");
  const expected = createHmac("sha256", secret).update(payload).digest();
  const supplied = Buffer.from(signature, "hex");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function isVerifiedBusinessAdmin(req: Request): boolean {
  const claims = req.tenantClaims;
  const userId = req.user?.id;
  const tenantUserId = claims?.user_id;
  const role = typeof claims?.role === "string" ? claims.role.toUpperCase() : "";
  return req.isAuthenticated?.() === true &&
    userId !== undefined && userId !== null &&
    String(tenantUserId) === String(userId) &&
    typeof claims?.tenant_id === "string" && claims.tenant_id.length > 0 &&
    (role === "OWNER" || role === "ADMIN") &&
    isTrustedAdminProxy(req);
}

function json(res: Response, status: number, body: unknown) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  res.status(status).json(body);
}
function database() {
  const url = process.env.SOLVEX_ENTERPRISE_DATABASE_URL?.trim();
  if (!url) throw new Error("INQUIRY_STORAGE_NOT_CONFIGURED");
  return neon(url);
}

router.get("/public-inquiries", async (req, res) => {
  if (!isVerifiedBusinessAdmin(req)) return json(res, 403, { state: "BUSINESS_ADMIN_AUTHORITY_REQUIRED" });
  try {
    const rows = await database()`SELECT solvex_enterprise.admin_list_public_business_inquiries(100) AS result`;
    return json(res, 200, rows[0]?.result ?? { inquiries: [], notifications: [], unreadCount: 0 });
  } catch {
    return json(res, 503, { state: "ADMIN_INQUIRY_INBOX_UNAVAILABLE" });
  }
});

router.patch("/public-inquiries/:id", async (req, res) => {
  if (!isVerifiedBusinessAdmin(req)) return json(res, 403, { state: "BUSINESS_ADMIN_AUTHORITY_REQUIRED" });
  if (!UUID.test(req.params.id) || !req.body || typeof req.body !== "object" || Array.isArray(req.body) ||
      Object.keys(req.body).some(key => !["status", "markRead"].includes(key)) ||
      (req.body.status !== undefined && !["NEW", "REVIEWING", "CLOSED", "SPAM"].includes(req.body.status)) ||
      (req.body.markRead !== undefined && typeof req.body.markRead !== "boolean")) {
    return json(res, 400, { state: "INVALID_ADMIN_INQUIRY_UPDATE" });
  }
  try {
    const status = req.body.status ?? null;
    const markRead = req.body.markRead ?? true;
    const rows = await database()`
      SELECT solvex_enterprise.admin_update_public_business_inquiry(
        ${req.params.id}::uuid, ${status}, ${markRead}
      ) AS result
    `;
    const result = rows[0]?.result as { updated?: boolean; state?: string } | undefined;
    if (!result?.updated) return json(res, 404, { state: result?.state ?? "INQUIRY_NOT_FOUND" });
    return json(res, 200, result);
  } catch {
    return json(res, 503, { state: "ADMIN_INQUIRY_UPDATE_UNAVAILABLE" });
  }
});

export default router;
