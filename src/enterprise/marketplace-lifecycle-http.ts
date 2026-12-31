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
import {
  hydrateMarketplaceLifecycleStore,
  reverifyMarketplaceLifecycle,
  rollbackMarketplaceProduct,
  withdrawMarketplaceProduct,
} from "./marketplace-lifecycle.js";
import {
  getLifecycleByJob,
  getLifecycleByProductId,
  listLifecycleRecords,
  listPublishedLifecycleRecords,
} from "./marketplace-lifecycle-store.js";
import { marketplaceDurablePersistenceReady } from "./marketplace-lifecycle-persistence.js";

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

async function hydratePublicCatalog(): Promise<void> {
  await hydrateMarketplaceLifecycleStore();
}

function publishedContractProducts() {
  return listPublishedLifecycleRecords()
    .filter(record => record.verdict?.verdict === "VERIFIED")
    .map(projectPublicMarketplaceProduct);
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

marketplaceLifecycleRouter.get("/marketplace/catalog", async (req, res) => {
  if (!cors(req, res)) return;
  try {
    await hydratePublicCatalog();
    const products = publishedContractProducts().map(product => ({
      ...product,
      shortDescription: product.description.slice(0, 240),
      evidenceBundleSha256: product.evidenceSha256,
      approvedForCommercialRelease: true,
      purpose: product.description,
      problemAddressed: product.description,
      capabilities: [],
      features: [],
      compatibility: [],
    }));
    const persistence = await marketplaceDurablePersistenceReady();
    res.status(200).json({
      state: "AUTHORITATIVE_PUBLISHED_CATALOG",
      products,
      persistence: persistence.ready ? "READY" : persistence.reason,
      persistenceDiagnostic: persistence.backend === "postgres"
        ? (persistence.diagnostic ?? "MARKETPLACE_DATABASE_QUERY_FAILED")
        : "MARKETPLACE_POSTGRES_NOT_CONFIGURED",
      execution_authorized: false,
      executionAuthorized: false,
    });
  } catch {
    res.status(503).json({
      state: "AUTHORITATIVE_CATALOG_UNAVAILABLE",
      products: [],
      execution_authorized: false,
    });
  }
});

marketplaceLifecycleRouter.get("/marketplace/products", async (req, res) => {
  if (!cors(req, res)) return;
  await hydratePublicCatalog();
  const category = typeof req.query.category === "string" ? req.query.category : "";
  const platform = typeof req.query.platform === "string" ? req.query.platform : "";
  const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
  const products = listPublishedLifecycleRecords()
    .filter(record => record.verdict?.verdict === "VERIFIED")
    .filter(record => !category || record.artifact.category === category)
    .filter(record => !platform || record.artifact.platform === platform)
    .filter(record => !q || record.artifact.displayName.toLowerCase().includes(q) || record.artifact.description.toLowerCase().includes(q))
    .map(projectPublicMarketplaceProduct);
  res.status(200).json({
    products,
    executionAuthorized: false,
  });
});

marketplaceLifecycleRouter.get("/marketplace/products/:productId", async (req, res) => {
  if (!cors(req, res)) return;
  await hydratePublicCatalog();
  const record = getLifecycleByProductId(req.params.productId);
  if (!record || record.state !== "PUBLISHED" || record.verdict?.verdict !== "VERIFIED") {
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

marketplaceLifecycleRouter.get("/solution-jobs/:jobId/verification", async (req, res) => {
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
  await hydrateMarketplaceLifecycleStore(principal.tenantId);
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

marketplaceLifecycleRouter.get("/solution-jobs/:jobId/verification/evidence", async (req, res) => {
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
  await hydrateMarketplaceLifecycleStore(principal.tenantId);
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
  await hydrateMarketplaceLifecycleStore(principal.tenantId);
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

marketplaceLifecycleRouter.get("/marketplace/verification-candidates", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json(customerSafeError("AUTHORIZATION_REQUIRED"));
    return;
  }
  await hydrateMarketplaceLifecycleStore(principal.tenantId);
  res.status(200).json({
    candidates: listLifecycleRecords(principal.tenantId).map(projectTerminalVerification),
    executionAuthorized: false,
  });
});

marketplaceLifecycleRouter.post("/marketplace/products/:productId/withdraw", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json(customerSafeError("AUTHORIZATION_REQUIRED"));
    return;
  }
  if (!["OWNER", "ADMIN"].includes(principal.role.toUpperCase())) {
    res.status(403).json({ state: "OWNER_OR_ADMIN_REQUIRED", executionAuthorized: false });
    return;
  }
  try {
    const record = await withdrawMarketplaceProduct({
      tenantId: principal.tenantId,
      productId: req.params.productId,
      reviewerRole: principal.role,
    });
    res.status(200).json({
      productId: record.productId,
      state: record.state,
      executionAuthorized: false,
    });
  } catch (error) {
    res.status(409).json({
      state: error instanceof Error ? error.message : "WITHDRAWAL_NOT_CONFIRMED",
      executionAuthorized: false,
    });
  }
});

marketplaceLifecycleRouter.post("/marketplace/products/:productId/rollback", async (req, res) => {
  const principal = resolveEnterprisePrincipal(req);
  res.setHeader("Cache-Control", "no-store");
  if (!principal) {
    res.status(401).json(customerSafeError("AUTHORIZATION_REQUIRED"));
    return;
  }
  if (!["OWNER", "ADMIN"].includes(principal.role.toUpperCase())) {
    res.status(403).json({ state: "OWNER_OR_ADMIN_REQUIRED", executionAuthorized: false });
    return;
  }
  const version = Number(req.body?.version);
  if (!Number.isSafeInteger(version) || version < 1) {
    res.status(400).json({ state: "INVALID_VERSION", executionAuthorized: false });
    return;
  }
  try {
    const record = await rollbackMarketplaceProduct({
      tenantId: principal.tenantId,
      productId: req.params.productId,
      version,
      reviewerRole: principal.role,
    });
    res.status(200).json({
      productId: record.productId,
      version: record.artifact.version,
      artifactSha256: record.artifact.artifactSha256,
      state: record.state,
      executionAuthorized: false,
    });
  } catch (error) {
    res.status(409).json({
      state: error instanceof Error ? error.message : "ROLLBACK_NOT_CONFIRMED",
      executionAuthorized: false,
    });
  }
});
