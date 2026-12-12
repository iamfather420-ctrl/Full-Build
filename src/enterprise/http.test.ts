import assert from "node:assert/strict";
import test from "node:test";
import type { Request } from "express";
import { INDEPENDENT_VERIFIER_EVIDENCE_PATH, resolveEnterprisePrincipal } from "./http";

function request(input: {
  authenticated: boolean;
  userId?: string;
  tenantUserId?: unknown;
  tenantId?: unknown;
  role?: unknown;
}): Request {
  return {
    isAuthenticated: () => input.authenticated,
    user: input.userId ? { id: input.userId } : undefined,
    tenantClaims: {
      user_id: input.tenantUserId,
      tenant_id: input.tenantId,
      role: input.role,
    },
  } as unknown as Request;
}

test("enterprise principal requires authenticated OIDC session and matching tenant user", () => {
  assert.deepEqual(
    resolveEnterprisePrincipal(request({
      authenticated: true,
      userId: "user-1",
      tenantUserId: "user-1",
      tenantId: "tenant-1",
      role: "OWNER",
    })),
    { userId: "user-1", tenantId: "tenant-1", role: "OWNER" },
  );
});

test("enterprise principal rejects unauthenticated requests", () => {
  assert.equal(resolveEnterprisePrincipal(request({
    authenticated: false,
    userId: "user-1",
    tenantUserId: "user-1",
    tenantId: "tenant-1",
    role: "OWNER",
  })), null);
});

test("enterprise principal rejects cross-user tenant claims", () => {
  assert.equal(resolveEnterprisePrincipal(request({
    authenticated: true,
    userId: "user-1",
    tenantUserId: "user-2",
    tenantId: "tenant-1",
    role: "OWNER",
  })), null);
});

test("enterprise principal rejects missing tenant or role claims", () => {
  assert.equal(resolveEnterprisePrincipal(request({
    authenticated: true,
    userId: "user-1",
    tenantUserId: "user-1",
    tenantId: "",
    role: "OWNER",
  })), null);
  assert.equal(resolveEnterprisePrincipal(request({
    authenticated: true,
    userId: "user-1",
    tenantUserId: "user-1",
    tenantId: "tenant-1",
    role: "",
  })), null);
});

test("Kinetic uses the independent verifier evidence-bundle contract, not the variables/solution endpoint", () => {
  assert.equal(INDEPENDENT_VERIFIER_EVIDENCE_PATH, "/verify-evidence");
});
