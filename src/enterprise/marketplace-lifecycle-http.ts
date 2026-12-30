import { Router, type Request, type Response } from "express";
import { hasVerifiedTenantSession } from "../readiness/authorization.js";

function resolveEnterprisePrincipal(req: Request): { userId: string; tenantId: string; role: string } | null {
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
import {
  applyMarketplaceCors,
  customerSafeError,
} from "./marketplace-customer-surface.js";
import { projectPublicMarketplaceProduct, projectTerminalVerification } from "./marketplace-customer-projection.js";
import { reverifyMarketplaceLifecycle } from "./marketplace-lifecycle.js";
import {
  getLifecycleByJob,
  getLifecycleByProductId,
  listLifecycleRecords,
  listPublishedLifecycleRecords,
} from "./marketplace-lifecycle-store.js";

const RESOURCE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const marketplaceLifecycleRouter = Router();

function cors(req: Request, res: Response): boolean {
  res.setHeader("Cache-Control", "no-store");
  if (!applyMarketplaceCors(req.header("origin"), res)) {
    res.status(403).json(customerSafeError("ORIGIN_NOT_ALLOWED"));
    return false;
  }
  return true;
}

marketplaceLifecycleRouter.options("/marketplace/products", (req, res) => {
  if (!cors(req, res)) return;
  res.status(204).end();
});
marketplaceLifecycleRouter.options("/marketplace/products/:productId", (req, res) => {
  if (!cors(req, res)) return;
  res.status(204).end();
});
marketplaceLifecycleRouter.options("/marketplace/catalog", (req, res) => {
  if (!cors(req, res)) return;
  res.status(204).end();
});

marketplaceLifecycleRouter.get("/marketplace/products", (req, res) => {
  if (!cors(req, res)) return;
  const category = typeof req.query.category === "string" ? req.query.category : "";
  const platform = typeof req.query.platform === "string" ? req.query.platform : "";
  const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
  const products = listPublishedLifecycleRecords()
    .filter(record => !category || record.artifact.category === category)
    .filter(record => !platform || record.artifact.platform === platform)
    .filter(record => !q || record.artifact.displayName.toLowerCase().includes(q) || record.artifact.description.toLowerCase().includes(q))
    .map(projectPublicMarketplaceProduct);
  res.status(200).json({
    products,
    executionAuthorized: false,
  });
});

marketplaceLifecycleRouter.get("/marketplace/products/:productId", (req, res) => {
  if (!cors(req, res)) return;
  const record = getLifecycleByProductId(req.params.productId);
  if (!record || record.state !== "PUBLISHED") {
    res.status(404).json(customerSafeError("NOT_FOUND"));
    return;
  }
  res.status(200).json({
    product: {
      ...projectPublicMarketplaceProduct(record),
      versions: record.versionHistory.map(item => ({
        version: item.version,
        artifactSha256: item.artifactSha256,
        recordedAt: item.recordedAt,
      })),
    },
    executionAuthorized: false,
  });
});

marketplaceLifecycleRouter.get("/solution-jobs/:jobId/verification", (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json(customerSafeError("AUTHORIZATION_REQUIRED"));
    return;
  }
  if (!RESOURCE_ID.test(req.params.jobId)) {
    res.status(400).json(customerSafeError("INVALID_ID"));
    return;
  }
  const record = getLifecycleByJob(principal.tenantId, req.params.jobId);
  if (!record) {
    res.status(404).json(customerSafeError("NOT_FOUND"));
    return;
  }
  res.status(200).json({
    verification: projectTerminalVerification(record),
    executionAuthorized: false,
  });
});

marketplaceLifecycleRouter.get("/solution-jobs/:jobId/verification/evidence", (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json(customerSafeError("AUTHORIZATION_REQUIRED"));
    return;
  }
  if (!RESOURCE_ID.test(req.params.jobId)) {
    res.status(400).json(customerSafeError("INVALID_ID"));
    return;
  }
  const record = getLifecycleByJob(principal.tenantId, req.params.jobId);
  if (!record) {
    res.status(404).json(customerSafeError("NOT_FOUND"));
    return;
  }
  res.status(200).json({
    evidence: {
      artifactSha256: record.artifact.artifactSha256,
      evidenceSha256: record.verdict?.evidenceSha256 ?? null,
      checks: record.checks?.checks ?? [],
      sbom: record.checks?.sbom ?? null,
      execution: record.execution,
      verdict: record.verdict?.verdict ?? null,
    },
    executionAuthorized: false,
  });
});

marketplaceLifecycleRouter.post("/solution-jobs/:jobId/verification/reverify", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json(customerSafeError("AUTHORIZATION_REQUIRED"));
    return;
  }
  if (!RESOURCE_ID.test(req.params.jobId)) {
    res.status(400).json(customerSafeError("INVALID_ID"));
    return;
  }
  const existing = getLifecycleByJob(principal.tenantId, req.params.jobId);
  if (!existing) {
    res.status(404).json(customerSafeError("NOT_FOUND"));
    return;
  }
  try {
    const record = await reverifyMarketplaceLifecycle(principal.tenantId, req.params.jobId);
    res.status(200).json({
      verification: projectTerminalVerification(record),
      executionAuthorized: false,
    });
  } catch {
    res.status(503).json(customerSafeError("REVERIFY_NOT_CONFIRMED"));
  }
});

marketplaceLifecycleRouter.get("/marketplace/verification-candidates", (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json(customerSafeError("AUTHORIZATION_REQUIRED"));
    return;
  }
  res.status(200).json({
    candidates: listLifecycleRecords(principal.tenantId).map(projectTerminalVerification),
    executionAuthorized: false,
  });
});
