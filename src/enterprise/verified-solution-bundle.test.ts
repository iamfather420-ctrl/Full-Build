import assert from "node:assert/strict";
import test from "node:test";
import { generateKeyPairSync, sign } from "node:crypto";
import { assertVerifiedSolutionBundleManifest, getVerifiedSolutionBundleSigningPayload, verifyVerifiedSolutionBundleManifest } from "./verified-solution-bundle.js";

const valid = {
  schema_version: "1.0.0",
  listing_id: "pdx-sol-0073",
  version: "1.0.0",
  created_at: "2026-12-31T14:33:00Z",
  title: "Descriptive Solution Name",
  category: "Automation",
  problem_domain: { summary: "Solves a defined workflow problem.", input_formats: ["JSON"], output_formats: ["REST API"], architectural_approach: ["Validated inputs", "Deterministic processing"], algorithms: [], memory_bytes: null, external_dependencies: [] },
  technical_specs: { primary_language: null, frameworks: [], target_formats: ["source-tarball"], dependencies: [], supported_platforms: [], estimated_compute: null },
  verification: { status: "PENDING", artifact_sha256: null, execution: "NOT_EXECUTED", runtime_ms: null, test_suite: null, coverage_percent: null, resource_usage: null, proof_bundle_sha256: null, evidence_uri: null, signature: null },
  commercial: { license_options: ["SINGLE_SEAT", "SOURCE_BUYOUT"], pricing_model: "CONTACT", price_usd: null },
  delivery: { bundle_format: "SOLVEX_VERIFIED_SOLUTION_BUNDLE_V1", artifact_uri: null, files: [] },
};

test("accepts an explicit pending bundle without inventing proof or commercial values", () => {
  assert.doesNotThrow(() => assertVerifiedSolutionBundleManifest(valid));
});

test("rejects unknown properties", () => {
  assert.throws(() => assertVerifiedSolutionBundleManifest({ ...valid, invented_metric: 99 }), /MANIFEST_KEYS_INVALID/);
});

test("rejects VERIFIED_PASS without signed proof, immutable artifact and execution", () => {
  assert.throws(() => assertVerifiedSolutionBundleManifest({
    ...valid,
    verification: { ...valid.verification, status: "VERIFIED_PASS", execution: "PASS" },
  }), /VERIFIED_PASS_REQUIRES_EXECUTION_ARTIFACT_PROOF_AND_SIGNATURE/);
});

test("rejects unsafe bundle paths and malformed hashes", () => {
  assert.throws(() => assertVerifiedSolutionBundleManifest({
    ...valid,
    delivery: { ...valid.delivery, files: [{ path: "../source.js", sha256: "bad", media_type: "text/javascript" }] },
  }), /MANIFEST_FILE_ENTRY_INVALID/);
});

test("rejects unsupported verification states", () => {
  assert.throws(() => assertVerifiedSolutionBundleManifest({
    ...valid,
    verification: { ...valid.verification, status: "APPROVED_BY_AI" },
  }), /MANIFEST_VERIFICATION_INVALID/);
});

function signedVerifiedManifest() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const unsigned = {
    ...valid,
    verification: {
      ...valid.verification,
      status: "VERIFIED_PASS" as const,
      artifact_sha256: "a".repeat(64),
      execution: "PASS" as const,
      proof_bundle_sha256: "b".repeat(64),
      signature: { algorithm: "Ed25519" as const, key_id: "test-root", value: Buffer.alloc(64).toString("base64url") },
    },
  };
  const signature = sign(null, Buffer.from(getVerifiedSolutionBundleSigningPayload(unsigned), "utf8"), privateKey).toString("base64url");
  return {
    manifest: {
      ...unsigned,
      verification: { ...unsigned.verification, signature: { ...unsigned.verification.signature, value: signature } },
    },
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
  };
}

test("VERIFIED_PASS requires a valid Ed25519 signature from a trusted key", () => {
  const { manifest, publicKeyPem } = signedVerifiedManifest();
  assert.doesNotThrow(() => verifyVerifiedSolutionBundleManifest(manifest, { "test-root": publicKeyPem }));
  assert.throws(() => assertVerifiedSolutionBundleManifest(manifest), /VERIFIED_PASS_REQUIRES_TRUSTED_SIGNATURE_VERIFICATION/);
  assert.throws(() => verifyVerifiedSolutionBundleManifest(manifest, {}), /BUNDLE_SIGNING_KEY_NOT_TRUSTED/);
  const tampered = { ...manifest, title: "Tampered title" };
  assert.throws(() => verifyVerifiedSolutionBundleManifest(tampered, { "test-root": publicKeyPem }), /BUNDLE_SIGNATURE_VERIFICATION_FAILED/);
});

test("rejects malformed and forged Ed25519 signatures", () => {
  const { manifest, publicKeyPem } = signedVerifiedManifest();
  const malformed = {
    ...manifest,
    verification: { ...manifest.verification, signature: { ...manifest.verification.signature!, value: "not-base64url" } },
  };
  assert.throws(() => verifyVerifiedSolutionBundleManifest(malformed, { "test-root": publicKeyPem }), /BUNDLE_SIGNATURE_ENCODING_INVALID/);
  const forged = {
    ...manifest,
    verification: { ...manifest.verification, signature: { ...manifest.verification.signature!, value: Buffer.alloc(64, 7).toString("base64url") } },
  };
  assert.throws(() => verifyVerifiedSolutionBundleManifest(forged, { "test-root": publicKeyPem }), /BUNDLE_SIGNATURE_VERIFICATION_FAILED/);
});

test("rejects Windows, absolute, dot-segment, encoded traversal and reserved device paths", () => {
  for (const path of [
    "..\\\\source.js", "folder" + String.fromCharCode(92) + "file.js", "C:/temp/source.js", "\\\\\\\\server\\\\share\\\\file",
    "/absolute/file", "./source.js", "folder/../source.js", "folder//source.js",
    "folder/%2e%2e/source.js", "CON", "folder/NUL.txt", "folder/name. ", "folder/name."
  ]) {
    assert.throws(() => assertVerifiedSolutionBundleManifest({
      ...valid,
      delivery: { ...valid.delivery, files: [{ path, sha256: "a".repeat(64), media_type: "text/javascript" }] },
    }), /MANIFEST_FILE_ENTRY_INVALID/, path);
  }
});

test("only HTTPS is accepted for evidence and artifact URIs", () => {
  assert.throws(() => assertVerifiedSolutionBundleManifest({
    ...valid,
    verification: { ...valid.verification, evidence_uri: "file:///etc/passwd" },
  }), /MANIFEST_VERIFICATION_INVALID/);
  assert.throws(() => assertVerifiedSolutionBundleManifest({
    ...valid,
    delivery: { ...valid.delivery, artifact_uri: "javascript:alert(1)" },
  }), /MANIFEST_DELIVERY_INVALID/);
});

test("rejects inherited manifest fields instead of treating prototype properties as signed data", () => {
  const inheritedRoot = Object.create(valid);
  assert.throws(() => assertVerifiedSolutionBundleManifest(inheritedRoot), /MANIFEST_MUST_BE_OBJECT/);

  const inheritedVerification = Object.create(valid.verification);
  assert.throws(() => assertVerifiedSolutionBundleManifest({
    ...valid,
    verification: inheritedVerification,
  }), /MANIFEST_VERIFICATION_MUST_BE_OBJECT/);
});

test("rejects duplicate and file-directory-colliding archive paths portably", () => {
  const file = (path: string) => ({ path, sha256: "a".repeat(64), media_type: "text/plain" });
  assert.throws(() => assertVerifiedSolutionBundleManifest({
    ...valid,
    delivery: { ...valid.delivery, files: [file("Readme.txt"), file("readme.TXT")] },
  }), /MANIFEST_FILE_PATH_COLLISION/);
  assert.throws(() => assertVerifiedSolutionBundleManifest({
    ...valid,
    delivery: { ...valid.delivery, files: [file("assets"), file("assets/logo.svg")] },
  }), /MANIFEST_FILE_PATH_COLLISION/);
  assert.throws(() => assertVerifiedSolutionBundleManifest({
    ...valid,
    delivery: { ...valid.delivery, files: [file("café.txt"), file("cafe\u0301.txt")] },
  }), /MANIFEST_FILE_PATH_COLLISION/);
});

test("rejects hidden required fields and symbol-keyed manifest data", () => {
  const hiddenVersion = { ...valid };
  Object.defineProperty(hiddenVersion, "schema_version", {
    value: valid.schema_version,
    enumerable: false,
    configurable: true,
  });
  assert.throws(() => assertVerifiedSolutionBundleManifest(hiddenVersion), /MANIFEST_KEYS_INVALID/);

  const symbolKeyed = { ...valid } as Record<PropertyKey, unknown>;
  Object.defineProperty(symbolKeyed, Symbol("unserialized"), { value: "hidden" });
  assert.throws(() => assertVerifiedSolutionBundleManifest(symbolKeyed), /MANIFEST_KEYS_INVALID/);
});
