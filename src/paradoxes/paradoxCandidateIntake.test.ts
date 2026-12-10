import assert from "node:assert/strict";
import test from "node:test";
import { AUTHORITATIVE_32_DH_CONTRACTS } from "../formal/dhAuthoritativeFormalContracts";
import { dhIdentityCollisions, submitParadoxCandidate } from "./paradoxCandidateIntake";

test("DH-P-017 is an identity collision and is not admitted", () => {
  const before = AUTHORITATIVE_32_DH_CONTRACTS.map(contract => `${contract.case_id}:${contract.name}`);
  const collisions = dhIdentityCollisions();
  assert.equal(collisions.length, 30);
  const collision = collisions.find(item => item.case_id === "DH-P-017");
  assert.ok(collision);
  assert.equal(collision.authoritative_name, "Newcomb Problem");
  assert.equal(collision.public_name, "Banach-Tarski Paradox");
  const result = submitParadoxCandidate({
    caseId: "DH-P-017",
    name: "Transparency versus Privacy",
    statement: "A customer requires both public audit evidence and private operational data.",
  });
  assert.equal(result.status, "IDENTITY_COLLISION");
  assert.equal(result.admitted, false);
  assert.equal(result.corpus_modified, false);
  assert.equal(result.verification, "NOT_RUN");
  assert.deepEqual(AUTHORITATIVE_32_DH_CONTRACTS.map(contract => `${contract.case_id}:${contract.name}`), before);
});

test("a new paradox id is queued as an unverified candidate and is not added to the corpus", () => {
  const before = AUTHORITATIVE_32_DH_CONTRACTS.length;
  const result = submitParadoxCandidate({
    caseId: "DH-P-033",
    name: "Transparency versus Privacy",
    statement: "A customer requires both public audit evidence and private operational data.",
  });
  assert.equal(result.status, "CANDIDATE_NOT_ADMITTED");
  assert.equal(result.admitted, false);
  assert.equal(result.verification, "NOT_RUN");
  assert.equal(result.candidate?.evidence_status, "HYPOTHESIS_ONLY");
  assert.equal(AUTHORITATIVE_32_DH_CONTRACTS.length, before);
  assert.equal(AUTHORITATIVE_32_DH_CONTRACTS.some(contract => contract.case_id === "DH-P-033"), false);
});

test("invalid candidate IDs and underspecified statements are rejected without corpus mutation", () => {
  const before = AUTHORITATIVE_32_DH_CONTRACTS.map(contract => contract.case_id + ":" + contract.name);
  const invalidId = submitParadoxCandidate({ caseId: "DH-P-17", name: "Valid candidate name", statement: "A sufficiently detailed statement that should not be admitted." });
  assert.equal(invalidId.status, "INVALID_ID");
  assert.equal(invalidId.admitted, false);
  assert.equal(invalidId.corpus_modified, false);
  const invalidStatement = submitParadoxCandidate({ caseId: "DH-P-033", name: "x", statement: "too short" });
  assert.equal(invalidStatement.status, "INVALID_STATEMENT");
  assert.equal(invalidStatement.admitted, false);
  assert.equal(invalidStatement.corpus_modified, false);
  assert.deepEqual(AUTHORITATIVE_32_DH_CONTRACTS.map(contract => contract.case_id + ":" + contract.name), before);
});

test("an occupied authoritative id that is not a name collision is still refused", () => {
  const result = submitParadoxCandidate({
    caseId: "DH-P-003",
    name: "Replacement Barber",
    statement: "This statement must not replace the existing Barber contract.",
  });
  assert.equal(result.status, "CORPUS_ID_OCCUPIED");
  assert.equal(result.admitted, false);
  assert.equal(AUTHORITATIVE_32_DH_CONTRACTS.find(contract => contract.case_id === "DH-P-003")?.name, "Barber Paradox");
});
