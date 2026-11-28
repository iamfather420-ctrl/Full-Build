import { Router, type Request } from "express";
import { hasVerifiedTenantSession } from "../readiness/authorization";

export interface EnterprisePrincipal {
  userId: string;
  tenantId: string;
  role: string;
}

/**
 * Resolve a business principal only from the server-verified OIDC session.
 * Never accepts tenant identity, role, or user identity from request bodies,
 * query parameters, or caller-supplied headers.
 */
export function resolveEnterprisePrincipal(req: Request): EnterprisePrincipal | null {
  const userId = req.user?.id;
  const claims = req.tenantClaims;
  const tenantId = typeof claims?.tenant_id === "string" ? claims.tenant_id : "";
  const role = typeof claims?.role === "string" ? claims.role : "";

  if (!hasVerifiedTenantSession({
    authenticated: req.isAuthenticated?.() === true,
    userId,
    tenantUserId: claims?.user_id,
  })) return null;

  if (!tenantId || !role) return null;
  return { userId: userId!, tenantId, role };
}

export const enterpriseRouter = Router();

/**
 * This endpoint proves only that the request crossed the shared OIDC and
 * active-membership boundary. It does not imply that problem intake,
 * solution execution, marketplace purchasing, or node enrollment is live.
 */
enterpriseRouter.get("/session", (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  if (!principal) {
    res.status(401).json({
      state: "AUTHORIZATION_REQUIRED",
      message: "A verified OIDC session and active tenant membership are required.",
    });
    return;
  }
  res.status(200).json({
    state: "AUTHENTICATED_TENANT_BOUNDARY_ACTIVE",
    user_id: principal.userId,
    tenant_id: principal.tenantId,
    role: principal.role,
    capabilities: {
      problem_intake: "NOT_CONNECTED",
      solution_generation: "NOT_CONNECTED",
      sandbox_verification: "NOT_CONNECTED",
      marketplace_orders: "NOT_CONNECTED",
      agate_node_enrollment: "NOT_CONNECTED",
    },
  });
});
