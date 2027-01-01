import { Router, type Request, type Response } from "express";
import { neon } from "@neondatabase/serverless";

const router = Router();
const ALLOWED_ORIGINS = new Set(["https://uarefake.com", "https://www.uarefake.com"]);
const INQUIRY_TYPES = new Set([
  "General business inquiry",
  "Partnership inquiry",
  "Commercial inquiry",
  "Marketplace inquiry",
  "Government procurement inquiry",
]);

export function validatePublicInquiry(value: unknown): {
  name: string; email: string; inquiryType: string; message: string; website: string;
} {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError("INVALID_REQUEST");
  const body = value as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const inquiryType = typeof body.inquiryType === "string" ? body.inquiryType : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const website = typeof body.website === "string" ? body.website : "";
  if (name.length < 2 || name.length > 120) throw new TypeError("INVALID_NAME");
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new TypeError("INVALID_EMAIL");
  if (!INQUIRY_TYPES.has(inquiryType)) throw new TypeError("INVALID_INQUIRY_TYPE");
  if (message.length < 15 || message.length > 3000) throw new TypeError("INVALID_MESSAGE");
  if (website.length > 500) throw new TypeError("INVALID_HONEYPOT");
  return { name, email, inquiryType, message, website };
}

function setCors(req: Request, res: Response): boolean {
  const origin = req.header("origin") ?? "";
  if (!ALLOWED_ORIGINS.has(origin)) return false;
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Max-Age", "600");
  return true;
}

router.options("/public/inquiries", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!setCors(req, res)) return res.status(403).json({ state: "ORIGIN_NOT_ALLOWED" });
  return res.status(204).end();
});

router.post("/public/inquiries", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!setCors(req, res)) return res.status(403).json({ state: "ORIGIN_NOT_ALLOWED" });

  let inquiry: ReturnType<typeof validatePublicInquiry>;
  try {
    inquiry = validatePublicInquiry(req.body);
  } catch (error) {
    return res.status(400).json({
      state: "INVALID_INQUIRY",
      reason: error instanceof Error ? error.message : "INVALID_REQUEST",
    });
  }

  // A filled honeypot is acknowledged without persistence, so bots cannot use
  // the response to distinguish the anti-spam path.
  if (inquiry.website.trim()) return res.status(202).json({ accepted: true, state: "RECEIVED" });

  const databaseUrl = process.env.SOLVEX_ENTERPRISE_DATABASE_URL?.trim();
  if (!databaseUrl) return res.status(503).json({ accepted: false, state: "INQUIRY_STORAGE_NOT_CONFIGURED" });

  try {
    const sql = neon(databaseUrl);
    const rows = await sql`
      SELECT solvex_enterprise.submit_public_business_inquiry(
        ${inquiry.name}, ${inquiry.email}, ${inquiry.inquiryType},
        ${inquiry.message}, ${req.header("origin")}
      ) AS result
    `;
    const result = rows[0]?.result as { accepted?: boolean; state?: string; inquiryId?: string; receivedAt?: string } | undefined;
    if (!result?.accepted) {
      return res.status(429).json({ accepted: false, state: result?.state ?? "INQUIRY_RATE_LIMITED" });
    }
    return res.status(201).json({
      accepted: true,
      state: "RECEIVED",
      inquiryId: result.inquiryId,
      receivedAt: result.receivedAt,
      delivery: "PERSISTED_FOR_BUSINESS_REVIEW",
      emailNotification: "NOT_CONFIGURED",
    });
  } catch (error) {
    console.error("[PUBLIC-INQUIRY] persistence failed", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return res.status(503).json({ accepted: false, state: "INQUIRY_STORAGE_UNAVAILABLE" });
  }
});

export default router;
