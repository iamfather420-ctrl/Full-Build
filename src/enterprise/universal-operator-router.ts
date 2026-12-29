import { Router, type Request, type Response } from "express";
import { resolveEnterprisePrincipal } from "./http.js";
import {
  buildOperatorCatalogResponse,
  buildOperatorStatusResponse,
} from "./universal-operator-http.js";

/**
 * Mount under /api/enterprise (or equivalent) as:
 *   enterpriseRouter.use(createUniversalOperatorRouter());
 *
 * Catalog is tenant-session gated. Never starts workers or issues grants.
 */
export function createUniversalOperatorRouter(): Router {
  const router = Router();

  router.get("/operators", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const principal = resolveEnterprisePrincipal(req);
    if (!principal) {
      res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
      return;
    }
    const result = buildOperatorCatalogResponse(process.env);
    res.status(result.status).json({
      state: "OPERATOR_CATALOG",
      tenant_id: principal.tenantId,
      ...result.body,
    });
  });

  router.get("/operators/:id", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const principal = resolveEnterprisePrincipal(req);
    if (!principal) {
      res.status(401).json({ state: "AUTHORIZATION_REQUIRED" });
      return;
    }
    const result = buildOperatorStatusResponse(String(req.params.id ?? ""), process.env);
    if (result.status === 404) {
      res.status(404).json({ state: "UNKNOWN_OPERATOR", ...result.body });
      return;
    }
    res.status(200).json({
      state: "OPERATOR_STATUS",
      tenant_id: principal.tenantId,
      operator: result.body,
    });
  });

  return router;
}
