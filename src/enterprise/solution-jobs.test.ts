import assert from "node:assert/strict";
import test from "node:test";
import {
  ENTERPRISE_PIPELINE_STAGES,
  isEnterpriseSolutionReviewer,
  validateEnterpriseReview,
  validateEnterpriseSolutionReview,
  validateEnterpriseStageReceipt,
} from "./solution-jobs";

test("enterprise solution pipeline has exactly 21 ordered stage definitions", () => {
  assert.equal(ENTERPRISE_PIPELINE_STAGES.length, 21);
  assert.match(ENTERPRISE_PIPELINE_STAGES[0], /Ingestion/);
  assert.match(ENTERPRISE_PIPELINE_STAGES[20], /Enterprise Evidence Package Seal/);
  assert.doesNotMatch(ENTERPRISE_PIPELINE_STAGES[20], /Marketplace|Publish|Deploy/i);
});

test("only owner and admin roles can authorize enterprise solution analysis", () => {
  assert.equal(isEnterpriseSolutionReviewer("OWNER"), true);
  assert.equal(isEnterpriseSolutionReviewer("admin"), true);
  assert.equal(isEnterpriseSolutionReviewer("VERIFIER"), false);
  assert.equal(isEnterpriseSolutionReviewer("CUSTOMER"), false);
});

test("review decisions are explicit and bounded", () => {
  assert.deepEqual(validateEnterpriseReview({ decision: "ACCEPT_FOR_ANALYSIS", notes: "Reviewed by owner." }), {
    decision: "ACCEPT_FOR_ANALYSIS", notes: "Reviewed by owner."
  });
  assert.throws(() => validateEnterpriseReview({ decision: "AUTO_APPROVE" }), /Decision/);
  assert.throws(() => validateEnterpriseReview({ decision: "CLOSE", notes: "x".repeat(2001) }), /notes/);
});

test("stage receipts require real status, source hash, bounded timing, and customer-safe evidence object", () => {
  const receipt = validateEnterpriseStageReceipt({
    stageNumber: 6, status: "BLOCKED", durationMs: 15, sourceSha256: "a".repeat(64),
    customerEvidence: { sandbox_started: false }, reason: "Digest-pinned worker is not provisioned."
  });
  assert.equal(receipt.stageNumber, 6);
  assert.equal(receipt.status, "BLOCKED");
  assert.equal(receipt.sourceSha256, "a".repeat(64));
  assert.throws(() => validateEnterpriseStageReceipt({
    stageNumber: 22, status: "PASSED", durationMs: 1, sourceSha256: "a".repeat(64), customerEvidence: {}
  }), /stageNumber/);
  assert.throws(() => validateEnterpriseStageReceipt({
    stageNumber: 1, status: "PASSED", durationMs: -1, sourceSha256: "a".repeat(64), customerEvidence: {}
  }), /durationMs/);
  assert.throws(() => validateEnterpriseStageReceipt({
    stageNumber: 1, status: "PASSED", durationMs: 1, sourceSha256: "bad", customerEvidence: {}
  }), /sourceSha256/);
  assert.throws(() => validateEnterpriseStageReceipt({
    stageNumber: 1, status: "PASSED", durationMs: 1, sourceSha256: "a".repeat(64), customerEvidence: "not-object"
  }), /customerEvidence/);
  assert.throws(() => validateEnterpriseStageReceipt({
    stageNumber: 1, status: "PASSED", durationMs: 1, sourceSha256: "a".repeat(64),
    customerEvidence: { access_token: "do-not-store" }
  }), /restricted field/);
  assert.throws(() => validateEnterpriseStageReceipt({
    stageNumber: 1, status: "PASSED", durationMs: 1, sourceSha256: "a".repeat(64),
    customerEvidence: { note: "Bearer abc123" }
  }), /unredacted credential/);
  assert.throws(() => validateEnterpriseStageReceipt({
    stageNumber: 1, status: "PASSED", durationMs: 1, sourceSha256: "a".repeat(64),
    customerEvidence: { contact: "person@example.com" }
  }), /unredacted credential/);
});

test("final solution review is explicit and bounded", () => {
  assert.deepEqual(validateEnterpriseSolutionReview({
    decision: "ACCEPT_FOR_CUSTOMER_REVIEW",
    notes: "All evidence reviewed; presentation only."
  }), {
    decision: "ACCEPT_FOR_CUSTOMER_REVIEW",
    notes: "All evidence reviewed; presentation only."
  });
  assert.deepEqual(validateEnterpriseSolutionReview({ decision: "REJECT" }), {
    decision: "REJECT", notes: ""
  });
  assert.throws(() => validateEnterpriseSolutionReview({ decision: "PUBLISH" }), /Decision/);
  assert.throws(() => validateEnterpriseSolutionReview({
    decision: "REJECT", notes: "x".repeat(2001)
  }), /notes/);
});
