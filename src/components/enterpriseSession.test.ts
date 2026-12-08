import assert from "node:assert/strict";
import test from "node:test";
import { classifyEnterpriseSession, isVerifiedEnterpriseSession } from "./enterpriseSession.js";

const verified = {
  state: "AUTHENTICATED_TENANT_BOUNDARY_ACTIVE",
  user_id: "user-1",
  tenant_id: "tenant-1",
  role: "OWNER",
};

test("only a 200 response with server-verified identity and tenant is signed in", () => {
  assert.equal(classifyEnterpriseSession(200, verified), "signed-in");
  assert.equal(isVerifiedEnterpriseSession(verified), true);
  assert.equal(classifyEnterpriseSession(200, { ...verified, tenant_id: "" }), "error");
  assert.equal(classifyEnterpriseSession(200, { user_id: "forged", tenant_id: "forged", role: "OWNER" }), "error");
});

test("401 remains signed out even if its body contains forged authenticated fields", () => {
  assert.equal(classifyEnterpriseSession(401, verified), "signed-out");
});

test("404, 5xx, and other unexpected responses fail closed", () => {
  for (const status of [200, 302, 403, 404, 500, 502]) {
    if (status === 200) continue;
    assert.equal(classifyEnterpriseSession(status, verified), "error", String(status));
  }
});
