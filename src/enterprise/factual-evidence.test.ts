import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import testCase from "node:test";
import { assessFactualEvidence, factualEvidenceEnvelopeSha256 } from "./factual-evidence";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
const now = "2026-12-06T22:00:00.000Z";
const trust = {
  issuers: { "https://evidence-ingest.solvex.example": { "ingest-01": pem } },
  publisher_registry: {
    "auditor-a": { organization_id: "legal-org-a", allowed_hosts: ["audit-a.example"] },
    "auditor-b": { organization_id: "legal-org-b", allowed_hosts: ["audit-b.example"] },
  },
  now: () => Date.parse(now),
  minimumIndependentPublishers: 2,
};

function fixture() {
  const input: any = {
    schema: "solvex.factual-evidence.v1",
    tenant_id: "tenant-a",
    job_id: "job-123",
    source_sha256: "a".repeat(64),
    claims: [{
      claim_id: "claim-loss-001",
      statement: "The supplier integration caused a measurable annual loss.",
      evidence: [
        { evidence_id: "evidence-a", source_class: "INDEPENDENT", publisher: "Auditor A", publisher_id: "auditor-a",
          source_uri: "https://audit-a.example/report/1", content_sha256: "b".repeat(64), retrieved_at: now },
        { evidence_id: "evidence-b", source_class: "INDEPENDENT", publisher: "Auditor B", publisher_id: "auditor-b",
          source_uri: "https://audit-b.example/report/2", content_sha256: "c".repeat(64), retrieved_at: now },
      ],
    }],
  };
  for (const item of input.claims[0].evidence) {
    const receipt = {
      tenant_id: input.tenant_id, job_id: input.job_id, claim_id: input.claims[0].claim_id,
      evidence_id: item.evidence_id, source_uri: item.source_uri, publisher: item.publisher,
      publisher_id: item.publisher_id, content_sha256: item.content_sha256, retrieved_at: item.retrieved_at,
      issuer: "https://evidence-ingest.solvex.example", kid: "ingest-01",
    };
    item.acquisition_receipt = {
      issuer: receipt.issuer, kid: receipt.kid,
      signature_base64: sign(null, Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(receipt).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)))), privateKey).toString("base64"),
    };
  }
  return input;
}

testCase("requires trusted provenance receipts from distinct independent publishers", () => {
  const result = assessFactualEvidence(fixture(), trust, { tenant_id: "tenant-a", job_id: "job-123", source_sha256: "a".repeat(64) });
  assert.equal(result.state, "PROVENANCE_VERIFIED_PENDING_CLAIM_REVIEW");
  assert.equal(result.claims[0].trusted_independent_publishers, 2);
  assert.equal(result.factual_verdict, "UNVERIFIED");
  assert.equal(result.release_authorization, "BLOCKED");
});

testCase("rejects a tampered source receipt", () => {
  const input = fixture();
  input.claims[0].evidence[0].content_sha256 = "d".repeat(64);
  const result = assessFactualEvidence(input, trust, { tenant_id: "tenant-a", job_id: "job-123", source_sha256: "a".repeat(64) });
  assert.equal(result.state, "BLOCKED");
  assert.ok(result.claims[0].blockers.includes("TRUSTED_SOURCE_ACQUISITION_RECEIPT_INVALID"));
});

testCase("does not count customer-supplied documents as independent corroboration", () => {
  const input = fixture();
  input.claims[0].evidence[1].source_class = "CUSTOMER_SUPPLIED";
  const result = assessFactualEvidence(input, trust, { tenant_id: "tenant-a", job_id: "job-123", source_sha256: "a".repeat(64) });
  assert.equal(result.state, "BLOCKED");
  assert.ok(result.claims[0].blockers.includes("CUSTOMER_SUPPLIED_EVIDENCE_IS_NOT_INDEPENDENT"));
});

testCase("rejects duplicate evidence IDs and non-HTTPS sources", () => {
  const input = fixture();
  input.claims[0].evidence[1].evidence_id = input.claims[0].evidence[0].evidence_id;
  assert.equal(assessFactualEvidence(input, trust, { tenant_id: "tenant-a", job_id: "job-123", source_sha256: "a".repeat(64) }).state, "BLOCKED");
  const other = fixture();
  other.claims[0].evidence[0].source_uri = "http://insecure.example/report";
  assert.equal(assessFactualEvidence(other, trust, { tenant_id: "tenant-a", job_id: "job-123", source_sha256: "a".repeat(64) }).state, "BLOCKED");
});

testCase("binds the evidence envelope with a deterministic SHA-256 digest", () => {
  assert.equal(factualEvidenceEnvelopeSha256(fixture()).length, 64);
});

testCase("rejects evidence envelopes not bound to the exact tenant, job, and source artifact", () => {
  const input = fixture();
  assert.equal(assessFactualEvidence(input, trust, { tenant_id: "tenant-b", job_id: "job-123", source_sha256: "a".repeat(64) }).state, "BLOCKED");
  assert.equal(assessFactualEvidence(input, trust, { tenant_id: "tenant-a", job_id: "job-other", source_sha256: "a".repeat(64) }).state, "BLOCKED");
  assert.equal(assessFactualEvidence(input, trust, { tenant_id: "tenant-a", job_id: "job-123", source_sha256: "f".repeat(64) }).state, "BLOCKED");
});

testCase("does not count two publisher IDs belonging to the same legal organization twice", () => {
  const input = fixture();
  const sameOrganizationTrust = {
    ...trust,
    publisher_registry: {
      "auditor-a": { organization_id: "same-legal-org", allowed_hosts: ["audit-a.example"] },
      "auditor-b": { organization_id: "same-legal-org", allowed_hosts: ["audit-b.example"] },
    },
  };
  const result = assessFactualEvidence(input, sameOrganizationTrust, { tenant_id: "tenant-a", job_id: "job-123", source_sha256: "a".repeat(64) });
  assert.equal(result.state, "BLOCKED");
  assert.equal(result.claims[0].trusted_independent_publishers, 1);
});

testCase("rejects an unregistered publisher or host outside its allowlist", () => {
  const input = fixture();
  input.claims[0].evidence[0].publisher_id = "unregistered";
  assert.equal(assessFactualEvidence(input, trust, { tenant_id: "tenant-a", job_id: "job-123", source_sha256: "a".repeat(64) }).state, "BLOCKED");
  const other = fixture();
  other.claims[0].evidence[0].source_uri = "https://spoofed.example/report";
  assert.equal(assessFactualEvidence(other, trust, { tenant_id: "tenant-a", job_id: "job-123", source_sha256: "a".repeat(64) }).state, "BLOCKED");
});
