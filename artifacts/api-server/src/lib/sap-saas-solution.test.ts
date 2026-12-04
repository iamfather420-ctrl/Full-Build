import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSapSaasIntegrationSolution } from "./sap-saas-solution.js";

test("builds a SAP On-Prem to SaaS JIT integration solution with explicit boundaries", () => {
  const result = buildSapSaasIntegrationSolution({
    title: "SAP On-Prem to vendor SaaS bidirectional integration",
    description: "Enterprise client blocking a $150,000/year contract due to a six-week integration bottleneck. Required: bidirectional schema mapping and payload validation.",
    category: "B2B Enterprise SaaS",
  });
  assert.ok(result);
  assert.equal(result.solutionKind, "B2B_SAP_ON_PREM_SAAS_BIDIRECTIONAL_CONNECTOR");
  assert.equal(result.financialAssessment.proposedCommercialModel.firstYearTotalUsd, 45000);
  assert.equal(result.financialAssessment.arithmetic.firstYearPriceVsInternalBuildEstimateDifferenceUsd, 5000);
  assert.equal(result.verificationStatus, "TECHNICAL_SANDBOX_IMPLEMENTED; CUSTOMER_SCHEMAS_AND_LIVE_CONNECTIVITY_NOT_VERIFIED");
  assert.equal(result.releaseAuthorization, "BLOCKED_PENDING_CUSTOMER_APPROVAL_AND_PRODUCTION_SECURITY_REVIEW");
  assert.ok(result.acceptanceTests.length >= 8);
});
test("does not apply the SAP playbook to unrelated problem domains", () => {
  assert.equal(buildSapSaasIntegrationSolution({ title: "Enterprise late-invoice cash-flow pressure", description: "B2B suppliers report customers paying after invoice due dates.", category: "b2b-cash-flow" }), null);
});
test("does not treat an SAP Business Objects mention as the on-prem SaaS connector", () => {
  assert.equal(buildSapSaasIntegrationSolution({
    title: "New Mexico GSD risk-management system integration",
    description: "Implementation and configuration of an RMIS, plus integration with SHARE, CMS, IBM FileNet P8, SAP Business Objects, and Microsoft Active Directory.",
    category: "public-sector-system-integration",
  }), null);
});
