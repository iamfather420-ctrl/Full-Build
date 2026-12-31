import assert from "node:assert/strict";
import test from "node:test";
import { assertVerifiedSolutionBundleManifest } from "./verified-solution-bundle.js";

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
