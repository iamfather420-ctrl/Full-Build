import assert from "node:assert/strict";
import { createServer } from "node:http";
import express from "express";
import test from "node:test";
import { createHmac } from "node:crypto";
import router, { isTrustedAdminProxy, isVerifiedBusinessAdmin } from "./admin-inquiries.js";

test("only a verified OWNER or ADMIN tenant principal is accepted", () => {
  const make = (role: string, authenticated = true) => ({
    isAuthenticated: () => authenticated,
    user: { id: "user-1" },
    tenantClaims: { user_id: "user-1", tenant_id: "tenant-1", role },
  } as any);
  const previous = process.env.SOLVEX_PUBLIC_INQUIRY_ADMIN_PROXY_SECRET;
  process.env.SOLVEX_PUBLIC_INQUIRY_ADMIN_PROXY_SECRET = "test-proxy-secret";
  const sign = (role: string) => {
    const req: any = make(role);
    req.method = "GET";
    req.originalUrl = "/api/admin/public-inquiries";
    req.headers = {
      "x-solvex-admin-timestamp": String(Math.floor(Date.now() / 1000)),
    };
    req.header = (name: string) => req.headers[name.toLowerCase()];
    const payload = [req.headers["x-solvex-admin-timestamp"], "GET", req.originalUrl, "tenant-1", ""].join("\\n");
    req.headers["x-solvex-admin-signature"] = createHmac("sha256", "test-proxy-secret").update(payload).digest("hex");
    return req;
  };
  assert.equal(isVerifiedBusinessAdmin(sign("OWNER")), true);
  assert.equal(isVerifiedBusinessAdmin(sign("ADMIN")), true);
  assert.equal(isVerifiedBusinessAdmin(sign("CUSTOMER")), false);
  assert.equal(isVerifiedBusinessAdmin({ ...sign("ADMIN"), isAuthenticated: () => false }), false);
  assert.equal(isVerifiedBusinessAdmin({ ...sign("ADMIN"), tenantClaims: { user_id: "other", tenant_id: "tenant-1", role: "ADMIN" } } as any), false);
  const invalid = sign("OWNER");
  invalid.headers["x-solvex-admin-signature"] = "0".repeat(64);
  assert.equal(isVerifiedBusinessAdmin(invalid), false);
  const stale = sign("OWNER");
  stale.headers["x-solvex-admin-timestamp"] = String(Math.floor(Date.now() / 1000) - 120);
  assert.equal(isTrustedAdminProxy(stale), false);
  if (previous === undefined) delete process.env.SOLVEX_PUBLIC_INQUIRY_ADMIN_PROXY_SECRET;
  else process.env.SOLVEX_PUBLIC_INQUIRY_ADMIN_PROXY_SECRET = previous;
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
