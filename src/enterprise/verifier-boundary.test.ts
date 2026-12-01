import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import {
  assertVerifiedEnterpriseVerifierAttestation,
  EnterpriseVerifierAttestationRejected,
  serializeEnterpriseVerifierClaims,
  verifyEnterpriseVerifierAttestation,
  type EnterpriseVerifierAttestationClaims,
} from "./verifier-boundary";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
const now = 1_800_000_000_000;
const base: EnterpriseVerifierAttestationClaims = {
  v: 1,
  iss: "https://independent-verifier.solvex.example",
  aud: "solvex-enterprise-evidence-control",
  sub: "verifier-01",
  scope: "enterprise:evidence:verify",
  tenant_id: "tenant-a",
  job_id: "d2719d9a-4a5c-4e8c-8f83-8bfc9efbce11",
  worker_id: "worker-01",
  verifier_id: "verifier-01",
  verifier_profile: `ghcr.io/solvex/independent-verifier@sha256:${"d".repeat(64)}`,
  source_sha256: "a".repeat(64),
  evidence_bundle_sha256: "b".repeat(64),
  verdict: "VERIFIED",
  nonce: "v".repeat(48),
  iat: Math.floor(now / 1000),
  exp: Math.floor(now / 1000) + 120,
  kid: "verifier-key-01",
};

function tokenFor(claims: EnterpriseVerifierAttestationClaims): string {
  const payload = Buffer.from(serializeEnterpriseVerifierClaims(claims));
  return `${payload.toString("base64url")}.${sign(null, payload, privateKey).toString("base64url")}`;
}

function trust(used = new Set<string>()) {
  return {
    issuer: "https://independent-verifier.solvex.example",
    audience: "solvex-enterprise-evidence-control",
    publicKeys: { "verifier-key-01": publicPem },
    allowedVerifierProfiles: [base.verifier_profile],
    now: () => now,
    replayStore: {
      async consume(input: { nonceSha256: string }) {
        if (used.has(input.nonceSha256)) return false;
        used.add(input.nonceSha256);
        return true;
      },
    },
  };
}

test("accepts a separate signed verifier attestation once", async () => {
  const used = new Set<string>();
  const verified = await verifyEnterpriseVerifierAttestation(tokenFor(base), trust(used));
  assert.equal(assertVerifiedEnterpriseVerifierAttestation(verified).claims.verifier_id, "verifier-01");
  assert.equal(verified.claims.worker_id, "worker-01");
  assert.equal(verified.claims.verdict, "VERIFIED");
  assert.equal(verified.signatureBase64.length > 0, true);
  assert.equal(verified.payloadSha256.length, 64);
  await assert.rejects(
    () => verifyEnterpriseVerifierAttestation(tokenFor(base), trust(used)),
    EnterpriseVerifierAttestationRejected,
  );
});

test("rejects worker self-verification and invalid subject binding", async () => {
  await assert.rejects(
    () => verifyEnterpriseVerifierAttestation(tokenFor({ ...base, verifier_id: "worker-01", sub: "worker-01" }), trust()),
    /distinct from the worker/,
  );
  await assert.rejects(
    () => verifyEnterpriseVerifierAttestation(tokenFor({ ...base, sub: "other-verifier" }), trust()),
    /subject/,
  );
});

test("rejects altered signature, wrong audience, and unapproved verifier image", async () => {
  const good = tokenFor(base);
  const [payload, signature] = good.split(".");
  const altered = Buffer.from(serializeEnterpriseVerifierClaims({ ...base, evidence_bundle_sha256: "c".repeat(64) }));
  await assert.rejects(
    () => verifyEnterpriseVerifierAttestation(`${altered.toString("base64url")}.${signature}`, trust()),
    /signature/,
  );
  await assert.rejects(
    () => verifyEnterpriseVerifierAttestation(tokenFor({ ...base, aud: "wrong-audience" }), trust()),
    /issuer or audience/,
  );
  await assert.rejects(
    () => verifyEnterpriseVerifierAttestation(tokenFor({ ...base, verifier_profile: `ghcr.io/other/verifier@sha256:${"e".repeat(64)}` }), trust()),
    /allowlist/,
  );
  await assert.rejects(
    () => verifyEnterpriseVerifierAttestation(`${payload}.${"A".repeat(86)}`, trust()),
    /signature/,
  );
});

test("rejects expired and overlong attestations", async () => {
  await assert.rejects(
    () => verifyEnterpriseVerifierAttestation(tokenFor({ ...base, exp: base.iat }), trust()),
    /expired/,
  );
  await assert.rejects(
    () => verifyEnterpriseVerifierAttestation(tokenFor({ ...base, exp: base.iat + 301 }), trust()),
    /maximum lifetime/,
  );
});

test("fails closed when verifier replay storage is unavailable", async () => {
  const unavailable = { ...trust(), replayStore: { async consume() { throw new Error("unavailable"); } } };
  await assert.rejects(
    () => verifyEnterpriseVerifierAttestation(tokenFor(base), unavailable),
    /replay store is unavailable/,
  );
});

test("rejects caller-constructed verifier objects without the private brand", () => {
  assert.throws(
    () => assertVerifiedEnterpriseVerifierAttestation({ claims: base }),
    /separately signed/,
  );
});
