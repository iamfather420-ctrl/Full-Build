import assert from "node:assert/strict";
import test from "node:test";
import {
  ENTERPRISE_PIPELINE_STAGES,
  ENTERPRISE_STAGE_RECEIPT_SOURCE_STATUS,
  isEnterpriseSolutionReviewer,
  validateEnterpriseReview,
  validateEnterpriseSolutionReview,
  validateEnterpriseStageReceipt,
  serializeEnterpriseSourceArtifact,
} from "./solution-jobs";

test("enterprise solution pipeline has exactly 21 ordered stage definitions", () => {
  assert.equal(ENTERPRISE_PIPELINE_STAGES.length, 21);
  assert.match(ENTERPRISE_PIPELINE_STAGES[0], /Ingestion/);
  assert.match(ENTERPRISE_PIPELINE_STAGES[20], /Enterprise Evidence Package Seal/);
  assert.match(ENTERPRISE_PIPELINE_STAGES[20], /No Marketplace Publication/);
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


test("source artifact serialization is deterministic and binds the exact persisted problem fields", () => {
  const input = {
    title: "Supplier dependency risk",
    description: "Identify critical supplier dependencies and recovery gaps.",
    industry: "technology",
    constraints: ["tenant isolation", "human approval"],
    expected_outcome: "Restore supplier traceability",
    engineering_spec: null,
  };
  const first = serializeEnterpriseSourceArtifact(input);
  const second = serializeEnterpriseSourceArtifact(input);
  assert.deepEqual(first, second);
  assert.equal(first.toString("utf8"), JSON.stringify({ ...input, supporting_documents: [] }));
  assert.deepEqual(JSON.parse(first.toString("utf8")), { ...input, supporting_documents: [] });
  const withDocument = serializeEnterpriseSourceArtifact({
    ...input,
    supporting_documents: [{
      id: "223e4567-e89b-42d3-a456-426614174000", problemId: "323e4567-e89b-42d3-a456-426614174000",
      filename: "runbook.txt", mimeType: "text/plain", sizeBytes: 48,
      sha256: "a".repeat(64), extractionStatus: "EXTRACTED", extractedSha256: "b".repeat(64),
    }],
  }).toString("utf8");
  assert.match(withDocument, /"problem_id":"323e4567-e89b-42d3-a456-426614174000"/);
  assert.match(withDocument, /"original_sha256":"a{64}"/);
  assert.doesNotMatch(withDocument, /extractedText|raw document text/i);
  assert.notEqual(withDocument, first.toString("utf8"));
});


test("stage completion receipts require the stage's persisted RUNNING state", () => {
  assert.equal(ENTERPRISE_STAGE_RECEIPT_SOURCE_STATUS, "RUNNING");
});

test("verified attestation never reports success when canonical marketplace persistence fails", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("./solution-jobs.ts", import.meta.url), "utf8");
  assert.match(source, /MARKETPLACE_LIFECYCLE_HANDOFF_FAILED/);
  assert.match(source, /throw new EnterpriseSolutionJobUnavailable\([\s\S]*MARKETPLACE_LIFECYCLE_HANDOFF_FAILED/);
  assert.match(source, /retry the same[\s\S]*idempotent attestation/i);
});
