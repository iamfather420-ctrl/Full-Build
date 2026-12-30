import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { marketplaceLifecycleRouter } from "./marketplace-lifecycle-http.js";
import { advanceMarketplaceLifecycle } from "./marketplace-lifecycle.js";
import { resetMarketplaceLifecycleStore } from "./marketplace-lifecycle-store.js";

const JOB = "b9a8c7d6-e5f4-4a3b-8c2d-1e0f9a8b7c6d";
const SOURCE = Buffer.from("export default async function(input) { return { ok: true, value: input.probe === true }; }");

async function withServer(principal: { userId: string; tenantId: string; role: string } | null, run: (base: string) => Promise<void>) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.isAuthenticated = (() => principal !== null) as typeof req.isAuthenticated;
    if (principal) {
      req.user = { id: principal.userId } as Express.User;
      req.tenantClaims = { user_id: principal.userId, tenant_id: principal.tenantId, role: principal.role };
    }
    next();
  });
  app.use(marketplaceLifecycleRouter);
  const server = app.listen(0);
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("listen failed");
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test.beforeEach(async () => {
  resetMarketplaceLifecycleStore();
  await advanceMarketplaceLifecycle({
    tenantId: "tenant-a",
    jobId: JOB,
    displayName: "Clinic intake helper",
    description: "Customer-submitted scheduling conflict for a clinic intake workflow.",
    category: "jit_function",
    platform: "server",
    format: "node-esm-default-function-v1",
    bytes: SOURCE,
    sourceSha256: "b".repeat(64),
    generatorId: "worker-1",
    passedStageCount: 21,
    integrityVerdict: "VERIFIED",
  });
});

test("verification status is tenant-scoped and hidden from other tenants", async () => {
  await withServer({ userId: "user-a", tenantId: "tenant-a", role: "MEMBER" }, async (base) => {
    const response = await fetch(`${base}/solution-jobs/${JOB}/verification`);
    assert.equal(response.status, 200);
    const body = await response.json() as { verification: { artifactSha256: string; executionAuthorized: boolean } };
    assert.equal(body.verification.executionAuthorized, false);
    assert.match(body.verification.artifactSha256, /^[a-f0-9]{64}$/);
  });
  await withServer({ userId: "user-b", tenantId: "tenant-b", role: "MEMBER" }, async (base) => {
    const response = await fetch(`${base}/solution-jobs/${JOB}/verification`);
    assert.equal(response.status, 404);
  });
});

test("unauthenticated verification reads are rejected", async () => {
  await withServer(null, async (base) => {
    const response = await fetch(`${base}/solution-jobs/${JOB}/verification`);
    assert.equal(response.status, 401);
  });
});

test("public product list stays empty until publication gates pass", async () => {
  await withServer(null, async (base) => {
    const response = await fetch(`${base}/marketplace/products`, { headers: { origin: "https://uarefake.com" } });
    assert.equal(response.status, 200);
    const body = await response.json() as { products: unknown[] };
    assert.deepEqual(body.products, []);
  });
});

test("catalog and products share the canonical published contract and stay empty while pricing is unapproved", async () => {
  await withServer(null, async (base) => {
    const catalog = await fetch(`${base}/marketplace/catalog`, { headers: { origin: "https://uarefake.com" } });
    const products = await fetch(`${base}/marketplace/products`, { headers: { origin: "https://uarefake.space" } });
    const android = await fetch(`${base}/marketplace/catalog`, { headers: { origin: "https://localhost" } });
    assert.equal(catalog.status, 200);
    assert.equal(products.status, 200);
    assert.equal(android.status, 200);
    const catalogBody = await catalog.json() as { state: string; products: unknown[]; execution_authorized: boolean };
    const productsBody = await products.json() as { products: unknown[] };
    assert.equal(catalogBody.state, "AUTHORITATIVE_PUBLISHED_CATALOG");
    assert.equal(catalogBody.execution_authorized, false);
    assert.deepEqual(catalogBody.products, []);
    assert.deepEqual(productsBody.products, []);
  });
});
