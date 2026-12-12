import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import {
  enterpriseVerifierSigningStatus,
  issueEnterpriseVerifierIntegrityAttestation,
  type IndependentVerifierAssessment,
} from "./independent-verifier.js";
import { verifyEnterpriseVerifierAttestation } from "./verifier-boundary.js";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const verifierId = "verifier-test-01";
const profile = `ghcr.io/solvex/independent-verifier@sha256:${"d".repeat(64)}`;
const bundle = {
  tenant_id: "tenant-test",
  job_id: "d2719d9a-4a5c-4e8c-8f83-8bfc9efbce11",
  worker_id: "worker-test-01",
  source_sha256: "a".repeat(64),
};
const assessment: IndependentVerifierAssessment = {
  state: "ASSESSMENT_COMPLETE",
  integrity: "VERIFIED",
  factual_verdict: "UNVERIFIED",
  release_authorization: "BLOCKED",
  attestation: "NOT_ISSUED",
  verifier_id: verifierId,
  job_id: bundle.job_id,
  source_sha256: bundle.source_sha256,
  evidence_bundle_sha256: "b".repeat(64),
  blockers: ["FACTUAL_CLAIMS_NOT_INDEPENDENTLY_CORROBORATED"],
  checks: {
    input_shape: "PASSED",
    tenant_job_binding: "PASSED",
    source_artifact_digest: "PASSED",
    evidence_bundle_digest: "PASSED",
    ordered_stage_receipts: "PASSED",
    independent_customer_evidence: "NOT_RUN",
  },
};

const envKeys = [
  "SOLVEX_VERIFIER_SIGNING_PRIVATE_KEY_PEM",
  "SOLVEX_VERIFIER_SIGNING_KEY_ID",
  "SOLVEX_VERIFIER_ISSUER",
  "SOLVEX_VERIFIER_AUDIENCE",
  "SOLVEX_VERIFIER_PROFILE_DIGEST",
  "SOLVEX_VERIFIER_ID",
] as const;

function withSigningEnv<T>(fn: () => Promise<T> | T): Promise<T> | T {
  const previous = new Map(envKeys.map(key => [key, process.env[key]]));
  process.env.SOLVEX_VERIFIER_SIGNING_PRIVATE_KEY_PEM = privatePem;
  process.env.SOLVEX_VERIFIER_SIGNING_KEY_ID = "verifier-test-key";
  process.env.SOLVEX_VERIFIER_ISSUER = "https://verifier.test.solvex";
  process.env.SOLVEX_VERIFIER_AUDIENCE = "solvex-enterprise-evidence-control";
  process.env.SOLVEX_VERIFIER_PROFILE_DIGEST = profile;
  process.env.SOLVEX_VERIFIER_ID = verifierId;
  const restore = () => {
    for (const key of envKeys) {
      const value = previous.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  try {
    const result = fn();
    if (result && typeof (result as Promise<T>).then === "function") {
      return (result as Promise<T>).finally(restore);
    }
    restore();
    return result;
  } catch (error) {
    restore();
    throw error;
  }
}

test("issues a short-lived Ed25519 integrity attestation without changing factual or release status", async () => {
  await withSigningEnv(async () => {
    assert.equal(enterpriseVerifierSigningStatus(), "READY_FOR_CONFIGURED_PROFILE_PIN");
    const token = issueEnterpriseVerifierIntegrityAttestation({
      bundle,
      evidenceBundleSha256: "b".repeat(64),
      verifierId,
      assessment,
    });
    assert.ok(token);
    const verified = await verifyEnterpriseVerifierAttestation(token!, {
      issuer: "https://verifier.test.solvex",
      audience: "solvex-enterprise-evidence-control",
      publicKeys: { "verifier-test-key": publicPem },
      allowedVerifierProfiles: [profile],
      replayStore: { async consume() { return true; } },
    });
    assert.equal(verified.claims.verifier_id, verifierId);
    assert.equal(verified.claims.worker_id, bundle.worker_id);
    assert.equal(verified.claims.source_sha256, bundle.source_sha256);
    assert.equal(verified.claims.evidence_bundle_sha256, "b".repeat(64));
    assert.equal(verified.claims.verdict, "VERIFIED");
    assert.equal(assessment.factual_verdict, "UNVERIFIED");
    assert.equal(assessment.release_authorization, "BLOCKED");
  });
});

test("does not issue an attestation when the profile pin or key custody is missing", () => {
  return withSigningEnv(() => {
    for (const key of envKeys) delete process.env[key];
    assert.equal(enterpriseVerifierSigningStatus(), "DISABLED");
    assert.equal(issueEnterpriseVerifierIntegrityAttestation({
      bundle,
      evidenceBundleSha256: "b".repeat(64),
      verifierId,
      assessment,
    }), null);
  });
});

test("does not sign a blocked or non-integrity assessment", async () => {
  await withSigningEnv(() => {
    assert.equal(issueEnterpriseVerifierIntegrityAttestation({
      bundle,
      evidenceBundleSha256: "b".repeat(64),
      verifierId,
      assessment: { ...assessment, state: "ASSESSMENT_BLOCKED", integrity: "FAILED" },
    }), null);
  });
});
