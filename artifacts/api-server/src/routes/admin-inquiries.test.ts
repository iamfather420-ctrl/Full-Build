import assert from "node:assert/strict";
import { createServer } from "node:http";
import express from "express";
import test from "node:test";
import router, { isVerifiedBusinessAdmin } from "./admin-inquiries.js";

test("only a verified OWNER or ADMIN tenant principal is accepted", () => {
  const make = (role: string, authenticated = true) => ({
    isAuthenticated: () => authenticated,
    user: { id: "user-1" },
    tenantClaims: { user_id: "user-1", tenant_id: "tenant-1", role },
  } as any);
  assert.equal(isVerifiedBusinessAdmin(make("OWNER")), true);
  assert.equal(isVerifiedBusinessAdmin(make("ADMIN")), true);
  assert.equal(isVerifiedBusinessAdmin(make("CUSTOMER")), false);
  assert.equal(isVerifiedBusinessAdmin(make("ADMIN", false)), false);
  assert.equal(isVerifiedBusinessAdmin({ ...make("ADMIN"), tenantClaims: { user_id: "other", tenant_id: "tenant-1", role: "ADMIN" } } as any), false);
});

test("rejects unauthenticated and non-admin inbox requests before database access", async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).isAuthenticated = () => true;
    (req as any).user = { id: "customer-1" };
    (req as any).tenantClaims = { user_id: "customer-1", tenant_id: "tenant-1", role: "CUSTOMER" };
    next();
  });
  app.use(router);
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const response = await fetch(`http://127.0.0.1:${address.port}/public-inquiries`);
    assert.equal(response.status, 403);
    assert.equal((await response.json() as any).state, "BUSINESS_ADMIN_AUTHORITY_REQUIRED");
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
