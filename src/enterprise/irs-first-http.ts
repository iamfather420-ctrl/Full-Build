import { Router, type Request, type Response } from "express";
import { hasVerifiedTenantSession } from "../readiness/authorization.js";
import {
  irsFirstAdminSummary,
  listLedgerEntries,
  listRemittanceQueue,
  marketplaceSalePathStatus,
  recordMarketplaceSale,
  recordPeriodTrueUp,
} from "./irs-first-ledger.js";

function principal(req: Request) {
  const userId = req.user?.id;
  const claims = req.tenantClaims;
  const tenantId = typeof claims?.tenant_id === "string" ? claims.tenant_id : "";
  const role = typeof claims?.role === "string" ? claims.role : "";
  if (!hasVerifiedTenantSession({
    authenticated: req.isAuthenticated?.() === true,
    userId,
    tenantUserId: claims?.user_id,
  })) return null;
  if (!tenantId || !role || !userId) return null;
  return { userId, tenantId, role };
}

function requireOwnerAdmin(req: Request, res: Response) {
  const actor = principal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!actor) {
    res.status(401).json({ state: "AUTHORIZATION_REQUIRED", payments_enabled: false });
    return null;
  }
  if (!["OWNER", "ADMIN"].includes(actor.role.toUpperCase())) {
    res.status(403).json({ state: "OWNER_OR_ADMIN_REQUIRED", payments_enabled: false });
    return null;
  }
  return actor;
}

export const irsFirstAdminRouter = Router();

irsFirstAdminRouter.get("/irs-first/summary", (req, res) => {
  if (!requireOwnerAdmin(req, res)) return;
  res.status(200).json({
    ...irsFirstAdminSummary(),
    salePath: marketplaceSalePathStatus(),
  });
});

irsFirstAdminRouter.get("/irs-first/ledger", (req, res) => {
  const actor = requireOwnerAdmin(req, res);
  if (!actor) return;
  const tenantId = typeof req.query.tenantId === "string" ? req.query.tenantId : undefined;
  res.status(200).json({
    entries: listLedgerEntries(tenantId ? { tenantId } : {}),
    hashChainValid: irsFirstAdminSummary().hashChainValid,
    payments_enabled: false,
  });
});

irsFirstAdminRouter.get("/irs-first/remittances", (req, res) => {
  if (!requireOwnerAdmin(req, res)) return;
  res.status(200).json({
    remittances: listRemittanceQueue(),
    automaticPayments: false,
    payments_enabled: false,
  });
});

/** Records an already-occurred sale into the IRS-First ledger. Does not process payment. */
irsFirstAdminRouter.post("/irs-first/sales", (req, res) => {
  const actor = requireOwnerAdmin(req, res);
  if (!actor) return;
  try {
    const recorded = recordMarketplaceSale({
      saleId: String(req.body?.saleId ?? ""),
      tenantId: String(req.body?.tenantId ?? actor.tenantId),
      grossCents: Number(req.body?.grossCents),
      currency: typeof req.body?.currency === "string" ? req.body.currency : "USD",
      occurredAt: typeof req.body?.occurredAt === "string" ? req.body.occurredAt : undefined,
      productId: typeof req.body?.productId === "string" ? req.body.productId : null,
    });
    res.status(recorded.replayed ? 200 : 201).json({
      ...recorded,
      payments_enabled: false,
      automaticPayments: false,
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "SALE_NOT_RECORDED";
    const blocked = reason.startsWith("IRS_FIRST_");
    res.status(blocked ? 409 : 400).json({
      state: reason,
      operatingReleased: false,
      payments_enabled: false,
    });
  }
});

irsFirstAdminRouter.post("/irs-first/true-up", (req, res) => {
  const actor = requireOwnerAdmin(req, res);
  if (!actor) return;
  try {
    const result = recordPeriodTrueUp({
      periodId: String(req.body?.periodId ?? ""),
      actualTaxesPaidCents: Number(req.body?.actualTaxesPaidCents),
      recordedBy: actor.userId,
      reviewerRole: actor.role,
    });
    res.status(201).json({
      ...result,
      automaticPayments: false,
      payments_enabled: false,
    });
  } catch (error) {
    res.status(400).json({
      state: error instanceof Error ? error.message : "TRUE_UP_NOT_RECORDED",
      payments_enabled: false,
    });
  }
});
