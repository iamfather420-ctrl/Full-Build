import assert from "node:assert/strict";
import test from "node:test";
import type { Request } from "express";
import { INDEPENDENT_VERIFIER_EVIDENCE_PATH, enterpriseProblemIntakeCapability, mayRequestIndependentAssessment, resolveEnterprisePrincipal } from "./http";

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

test("problem-intake capability reflects the live database probe instead of a stale fail-closed label", () => {
  assert.equal(enterpriseProblemIntakeCapability({ ready: true, reason: "ready" }), "TENANT_SCOPED_PERSISTENCE_READY");
  assert.equal(enterpriseProblemIntakeCapability({ ready: false, reason: "credential_missing" }), "BLOCKED_CREDENTIAL_MISSING");
  assert.equal(enterpriseProblemIntakeCapability({ ready: false, reason: "schema_missing" }), "BLOCKED_SCHEMA_MISSING");
  assert.equal(enterpriseProblemIntakeCapability({ ready: false, reason: "probe_failed" }), "BLOCKED_PROBE_FAILED");
});

test("a submitting customer may request Stage 5 for their own job without reviewer or release authority", () => {
  assert.equal(mayRequestIndependentAssessment("CUSTOMER", "user-1", "user-1"), true);
  assert.equal(mayRequestIndependentAssessment("CUSTOMER", "user-1", "user-2"), false);
  assert.equal(mayRequestIndependentAssessment("CUSTOMER", "user-1", null), false);
  assert.equal(mayRequestIndependentAssessment("REVIEWER", "reviewer-1", null), true);
});

test("Kinetic uses the independent verifier evidence-bundle contract, not the variables/solution endpoint", () => {
  assert.equal(INDEPENDENT_VERIFIER_EVIDENCE_PATH, "/verify-evidence");
});
