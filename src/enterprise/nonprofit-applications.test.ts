import assert from "node:assert/strict";
import test from "node:test";
import {
  activeNonprofitEntitlementForTenant,
  chargeForTenant,
  resetNonprofitStore,
  reviewNonprofitApplication,
  revokeNonprofitEntitlement,
  submitNonprofitApplication,
  validateNonprofitApplication,
} from "./nonprofit-applications.js";

const valid = {
  organizationLegalName: "Example Relief",
  country: "US",
  registrationId: "12-3456789",
  website: "https://example.org",
  contactName: "Alex Rivera",
  contactEmail: "alex@example.org",
  missionSummary: "Provide free clinic scheduling support to underserved communities.",
  intendedUse: "Use SOLVEX to generate internal scheduling tools for clinic staff.",
};

test.beforeEach(() => resetNonprofitStore());

test("validates a complete nonprofit application and rejects a short mission", () => {
  assert.equal(validateNonprofitApplication(valid).country, "US");
  assert.throws(() => validateNonprofitApplication({ ...valid, missionSummary: "too short" }), /INVALID_MISSION_SUMMARY/);
});

test("submit, approve, reject, revoke, and zero-price waiver stay charge-only", () => {
  const submitted = submitNonprofitApplication({
    fields: validateNonprofitApplication(valid),
    rateLimitKey: "test-1",
  });
  assert.equal(submitted.status, "SUBMITTED");
  const approved = reviewNonprofitApplication({
    applicationId: submitted.applicationId,
    decision: "APPROVE",
    reason: "Registration documents match the submitted organization.",
    reviewerId: "owner-1",
    reviewerRole: "OWNER",
    tenantId: "tenant-nonprofit",
  });
  assert.equal(approved.application.status, "APPROVED");
  assert.ok(approved.entitlement);
  const charge = chargeForTenant("tenant-nonprofit", 5900);
  assert.equal(charge.listedPriceCents, 5900);
  assert.equal(charge.chargeCents, 0);
  assert.equal(charge.rationale, `approved nonprofit entitlement ${approved.entitlement!.id}`);
  assert.equal(chargeForTenant("tenant-other", 5900).chargeCents, 5900);

  const rejectedSubmit = submitNonprofitApplication({
    fields: validateNonprofitApplication({ ...valid, contactEmail: "other@example.org" }),
    rateLimitKey: "test-2",
  });
  const rejected = reviewNonprofitApplication({
    applicationId: rejectedSubmit.applicationId,
    decision: "REJECT",
    reason: "Registration identifier could not be confirmed.",
    reviewerId: "admin-1",
    reviewerRole: "ADMIN",
    tenantId: "tenant-nonprofit",
  });
  assert.equal(rejected.application.status, "REJECTED");
  assert.equal(rejected.entitlement, null);

  revokeNonprofitEntitlement({
    entitlementId: approved.entitlement!.id,
    reason: "Renewal documents were not provided.",
    reviewerId: "owner-1",
    reviewerRole: "OWNER",
  });
  assert.equal(activeNonprofitEntitlementForTenant("tenant-nonprofit"), null);
  assert.equal(chargeForTenant("tenant-nonprofit", 5900).chargeCents, 5900);
});

test("approval is never automatic and members cannot approve", () => {
  const submitted = submitNonprofitApplication({
    fields: validateNonprofitApplication(valid),
    rateLimitKey: "test-3",
  });
  assert.throws(() => reviewNonprofitApplication({
    applicationId: submitted.applicationId,
    decision: "APPROVE",
    reason: "Looks fine.",
    reviewerId: "member-1",
    reviewerRole: "MEMBER",
    tenantId: "tenant-nonprofit",
  }), /OWNER_OR_ADMIN_REQUIRED/);
});
