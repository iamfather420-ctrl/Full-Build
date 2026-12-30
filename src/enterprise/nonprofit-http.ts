import { Router, type Request, type Response } from "express";
import { hasVerifiedTenantSession } from "../readiness/authorization.js";
import { applyMarketplaceCors, customerSafeError } from "./marketplace-customer-surface.js";
import {
  listNonprofitApplicationsForAdmin,
  readNonprofitApplicationStatus,
  renewNonprofitEntitlement,
  reviewNonprofitApplication,
  revokeNonprofitEntitlement,
  submitNonprofitApplication,
  validateNonprofitApplication,
  validateNonprofitProofDocument,
} from "./nonprofit-applications.js";

const RESOURCE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

function cors(req: Request, res: Response): boolean {
  res.setHeader("Cache-Control", "no-store");
  if (!applyMarketplaceCors(req.header("origin"), res)) {
    res.status(403).json(customerSafeError("ORIGIN_NOT_ALLOWED"));
    return false;
  }
  return true;
}

export const nonprofitPublicRouter = Router();
export const nonprofitAdminRouter = Router();

nonprofitPublicRouter.options("/public/nonprofit-applications", (req, res) => {
  if (!cors(req, res)) return;
  res.status(204).end();
});

nonprofitPublicRouter.post("/public/nonprofit-applications", (req, res) => {
  if (!cors(req, res)) return;
  try {
    const fields = validateNonprofitApplication(req.body);
    let proof = null;
    if (req.body?.proofDocument) {
      const doc = req.body.proofDocument;
      proof = validateNonprofitProofDocument({
        fileName: String(doc.fileName ?? ""),
        contentType: String(doc.contentType ?? ""),
        bytes: Buffer.from(String(doc.contentBase64 ?? ""), "base64"),
      });
    }
    const submitted = submitNonprofitApplication({
      fields,
      proofDocument: proof,
      rateLimitKey: `${req.ip ?? "unknown"}:${fields.contactEmail}`,
    });
    res.status(202).json({
      accepted: true,
      applicationId: submitted.applicationId,
      statusToken: submitted.statusToken,
      status: submitted.status,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "INVALID_REQUEST";
    const status = message === "NONPROFIT_APPLICATION_RATE_LIMITED" ? 429 : 400;
    res.status(status).json({ accepted: false, state: message });
  }
});

nonprofitPublicRouter.get("/public/nonprofit-applications/:applicationId/status", (req, res) => {
  if (!cors(req, res)) return;
  if (!RESOURCE_ID.test(req.params.applicationId)) {
    res.status(400).json(customerSafeError("INVALID_ID"));
    return;
  }
  const token = typeof req.query.statusToken === "string" ? req.query.statusToken : "";
  const status = readNonprofitApplicationStatus(req.params.applicationId, token);
  if (!status) {
    res.status(404).json(customerSafeError("NOT_FOUND"));
    return;
  }
  res.status(200).json(status);
});

nonprofitAdminRouter.get("/nonprofit/applications", (req, res) => {
  const actor = principal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!actor) { res.status(401).json(customerSafeError("AUTHORIZATION_REQUIRED")); return; }
  if (!["OWNER", "ADMIN"].includes(actor.role.toUpperCase())) {
    res.status(403).json({ state: "OWNER_OR_ADMIN_REQUIRED" });
    return;
  }
  res.status(200).json({ applications: listNonprofitApplicationsForAdmin() });
});

nonprofitAdminRouter.post("/nonprofit/applications/:applicationId/review", (req, res) => {
  const actor = principal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!actor) { res.status(401).json(customerSafeError("AUTHORIZATION_REQUIRED")); return; }
  if (!RESOURCE_ID.test(req.params.applicationId)) {
    res.status(400).json(customerSafeError("INVALID_ID"));
    return;
  }
  try {
    const result = reviewNonprofitApplication({
      applicationId: req.params.applicationId,
      decision: req.body?.decision === "REJECT" ? "REJECT" : "APPROVE",
      reason: typeof req.body?.reason === "string" ? req.body.reason : "",
      reviewerId: actor.userId,
      reviewerRole: actor.role,
      tenantId: typeof req.body?.tenantId === "string" ? req.body.tenantId : actor.tenantId,
      expiresAt: typeof req.body?.expiresAt === "string" ? req.body.expiresAt : undefined,
    });
    res.status(200).json({
      applicationId: result.application.id,
      status: result.application.status,
      entitlementId: result.entitlement?.id ?? null,
      executionAuthorized: false,
    });
  } catch (error) {
    res.status(409).json({ state: error instanceof Error ? error.message : "REVIEW_NOT_CONFIRMED" });
  }
});

nonprofitAdminRouter.post("/nonprofit/entitlements/:entitlementId/revoke", (req, res) => {
  const actor = principal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!actor) { res.status(401).json(customerSafeError("AUTHORIZATION_REQUIRED")); return; }
  try {
    const entitlement = revokeNonprofitEntitlement({
      entitlementId: req.params.entitlementId,
      reason: typeof req.body?.reason === "string" ? req.body.reason : "",
      reviewerId: actor.userId,
      reviewerRole: actor.role,
    });
    res.status(200).json({ entitlementId: entitlement.id, status: entitlement.status, executionAuthorized: false });
  } catch (error) {
    res.status(409).json({ state: error instanceof Error ? error.message : "REVOKE_NOT_CONFIRMED" });
  }
});

nonprofitAdminRouter.post("/nonprofit/entitlements/:entitlementId/renew", (req, res) => {
  const actor = principal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!actor) { res.status(401).json(customerSafeError("AUTHORIZATION_REQUIRED")); return; }
  try {
    const entitlement = renewNonprofitEntitlement({
      entitlementId: req.params.entitlementId,
      expiresAt: typeof req.body?.expiresAt === "string" ? req.body.expiresAt : "",
      reviewerId: actor.userId,
      reviewerRole: actor.role,
    });
    res.status(200).json({ entitlementId: entitlement.id, status: entitlement.status, expiresAt: entitlement.expiresAt });
  } catch (error) {
    res.status(409).json({ state: error instanceof Error ? error.message : "RENEW_NOT_CONFIRMED" });
  }
});
