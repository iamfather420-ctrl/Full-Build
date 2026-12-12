import { createPrivateKey, randomBytes, sign as signEd25519 } from "node:crypto";
import type { IndependentVerifierAssessment } from "./independent-verifier.js";

const PROFILE = /^[a-z0-9][a-z0-9./:_-]+@sha256:[a-f0-9]{64}$/i;

export interface SignedVerifierEnvelope {
  signed_attestation_token: string;
  signing_status: "ISSUED";
}

function canonicalClaims(value: Record<string, unknown>): string {
  return JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * Signs only the independent verifier's source/evidence integrity result.
 * This is NOT a factual-truth verdict and never authorizes release.
 */
export function issueEnterpriseVerifierAttestation(input: {
  bundle: Record<string, unknown>;
  assessment: IndependentVerifierAssessment;
  verifierId: string;
  env?: NodeJS.ProcessEnv;
  now?: number;
  nonce?: string;
}): SignedVerifierEnvelope | null {
  const env = input.env ?? process.env;
  const issuer = env.SOLVEX_VERIFIER_ISSUER?.trim() ?? "";
  const audience = env.SOLVEX_VERIFIER_AUDIENCE?.trim() ?? "";
  const kid = env.SOLVEX_VERIFIER_SIGNING_KID?.trim() ?? "";
  const profile = env.SOLVEX_VERIFIER_PROFILE?.trim() ?? "";
  const privatePem = env.SOLVEX_VERIFIER_SIGNING_PRIVATE_KEY_PEM ?? "";
  if (!issuer || !audience || !kid || !PROFILE.test(profile) || !privatePem ||
      input.assessment.state !== "ASSESSMENT_COMPLETE" ||
      input.assessment.integrity !== "VERIFIED" ||
      input.assessment.job_id !== input.bundle.job_id ||
      input.assessment.source_sha256 !== input.bundle.source_sha256 ||
      typeof input.assessment.evidence_bundle_sha256 !== "string" ||
      typeof input.bundle.tenant_id !== "string" ||
      typeof input.bundle.worker_id !== "string" ||
      input.verifierId === input.bundle.worker_id) return null;
  try {
    const key = createPrivateKey(privatePem);
    if (key.asymmetricKeyType !== "ed25519") return null;
    const now = Math.floor((input.now ?? Date.now()) / 1000);
    const claims = {
      v: 1,
      iss: issuer,
      aud: audience,
      sub: input.verifierId,
      scope: "enterprise:evidence:verify",
      tenant_id: input.bundle.tenant_id,
      job_id: input.assessment.job_id,
      worker_id: input.bundle.worker_id,
      verifier_id: input.verifierId,
      verifier_profile: profile,
      source_sha256: input.assessment.source_sha256,
      evidence_bundle_sha256: input.assessment.evidence_bundle_sha256,
      verdict: "VERIFIED",
      nonce: input.nonce ?? randomBytes(32).toString("base64url"),
      iat: now,
      exp: now + 300,
      kid,
    };
    const payload = Buffer.from(canonicalClaims(claims), "utf8");
    const signature = signEd25519(null, payload, key);
    return {
      signed_attestation_token: `${payload.toString("base64url")}.${signature.toString("base64url")}`,
      signing_status: "ISSUED",
    };
  } catch {
    return null;
  }
}

export function verifierSigningConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(
    env.SOLVEX_VERIFIER_ISSUER?.trim() &&
    env.SOLVEX_VERIFIER_AUDIENCE?.trim() &&
    env.SOLVEX_VERIFIER_SIGNING_KID?.trim() &&
    env.SOLVEX_VERIFIER_SIGNING_PRIVATE_KEY_PEM &&
    PROFILE.test(env.SOLVEX_VERIFIER_PROFILE?.trim() ?? ""),
  );
}
