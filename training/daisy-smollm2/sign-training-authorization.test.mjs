import assert from "node:assert/strict";
import test from "node:test";
import { canonicalBytes } from "./verify-authorization.mjs";
import {
  DATASET_SHA256,
  DOCUMENT_ID,
  LOC_GATE,
  REPO_ROOT,
  TENANT,
  assertOutputAllowed,
  assertPrivateKeyOutsideRepo,
  authorizationRecord,
  datasetSha256,
} from "./sign-training-authorization.mjs";

test("the dataset file matches the pinned authorization hash", () => {
  assert.equal(datasetSha256(), DATASET_SHA256);
});

test("the unsigned record uses the verifier schema and drops nothing required", () => {
  const record = authorizationRecord({
    keyId: "example-owner",
    approver: "Repository Owner",
    authorizationId: "example-not-issued",
    issuedAt: "2026-12-15T14:00:00.000Z",
    expiresAt: "2026-12-16T14:00:00.000Z",
    sourceSha256: DATASET_SHA256,
  });
  assert.equal(record.schema, "daisy-training-authorization/v1");
  assert.equal(record.documentId, DOCUMENT_ID);
  assert.equal(record.sourceSha256, DATASET_SHA256);
  assert.equal(record.tenant, TENANT);
  assert.equal(record.scope, "optimizer-update");
  assert.equal(record.operation, "daisy-model-training");
  assert.equal(record.algorithm, "Ed25519");
  assert.equal("signature" in record, false);
  const canonical = JSON.parse(canonicalBytes(record).toString("utf8"));
  assert.deepEqual(Object.keys(canonical), Object.keys(canonical).sort());
  assert.equal(canonical.documentId, DOCUMENT_ID);
  assert.equal(canonical.sourceSha256, DATASET_SHA256);
});

test("private keys inside the repo and the LOC gate are refused", () => {
  assert.throws(() => assertPrivateKeyOutsideRepo(`${REPO_ROOT}/training/daisy-smollm2/trust-root/secret.pkcs8.pem`), /outside the repository/);
  assert.throws(() => assertOutputAllowed(LOC_GATE), /Library of Congress/);
  assert.throws(() => assertOutputAllowed("training/daisy-smollm2/trust-root/daisy-open-language-gate.json"), /trust root/);
});
