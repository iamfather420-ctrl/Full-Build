import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { projectEnterpriseCustomerEvidence } from "./customer-evidence";
import { runEnterpriseAnalysis } from "./pipeline";

const rootKey = "enterprise-test-root-key-32b-minimum";

test("enterprise analysis does not import the legacy pipeline or marketplace", () => {
  const pipeline = readFileSync(new URL("./pipeline.ts", import.meta.url), "utf8");
  const worker = readFileSync(new URL("./worker.ts", import.meta.url), "utf8");
  for (const source of [pipeline, worker]) {
    assert.doesNotMatch(source, /SolutionPipeline|MarketplaceEngine|SqliteStore|DurableStore|TENANT_SOVEREIGN_ROOT|Daisy|Agate|llama/);
  }
});

test("a business problem is scored without publishing or proving the claim", async () => {
  const previous = process.env.SOLVEX_TENANT_ROOT_KEY;
  process.env.SOLVEX_TENANT_ROOT_KEY = rootKey;
  try {
    const result = await runEnterpriseAnalysis({
      tenantId: "tenant-a",
      problemId: "00000000-0000-4000-8000-000000000001",
      title: "Late warehouse transfers",
      description: "Inbound transfers arrive after the promised window and the dock cannot tell which shipment is late. Contact owner@example.com.",
      industry: "logistics",
      constraints: ["No production change"],
    });
    assert.equal(result.stages.length, 21);
    assert.equal(result.publicationAuthorized, false);
    assert.equal(result.businessClaimProven, false);
    assert.equal(result.stages[10].status, "PASSED");
    assert.equal(result.stages[10].customerEvidence.authentic_execution, true);
    assert.equal(result.stages[13].status, "BLOCKED");
    assert.equal(result.stages[14].status, "BLOCKED");
    assert.equal(result.stages[14].customerEvidence.not_executed, true);
    assert.equal(result.stages[20].status, "BLOCKED");
    assert.equal(result.stages[20].customerEvidence.not_executed, true);
    const serialized = JSON.stringify(result);
    assert.equal(serialized.includes("owner@example.com"), false);
    assert.equal(serialized.includes("TENANT_SOVEREIGN_ROOT"), false);
    const bounds = result.stages[10].customerEvidence;
    assert.equal(bounds.business_claim_proven, false);
    assert.equal(bounds.claim_scope, "intake_bounds_only");
  } finally {
    if (previous === undefined) delete process.env.SOLVEX_TENANT_ROOT_KEY;
    else process.env.SOLVEX_TENANT_ROOT_KEY = previous;
  }
});

test("a blocked customer-code admission gate prevents downstream stage execution", async () => {
  const result = await runEnterpriseAnalysis({
    tenantId: "tenant-a",
    problemId: "00000000-0000-4000-8000-000000000003",
    title: "Review submitted implementation",
    description: "Please inspect this submitted source: " + String.fromCharCode(96,96,96) + "ts\nexport const value = 1;\n" + String.fromCharCode(96,96,96),
    industry: "logistics",
    constraints: [],
  });
  assert.equal(result.stages.length, 21);
  assert.equal(result.stages[5].status, "BLOCKED");
  assert.equal(result.stages[5].customerEvidence.customer_code_executed, false);
  assert.equal(result.stages[6].status, "BLOCKED");
  assert.equal(result.stages[6].customerEvidence.not_executed, true);
  assert.equal(result.stages[7].status, "BLOCKED");
  assert.equal(result.stages[7].customerEvidence.not_executed, true);
  assert.equal(result.stages[20].status, "BLOCKED");
  assert.equal(result.stages[20].customerEvidence.not_executed, true);
});

test("self-reference sentinels fail closed before later stages pass", async () => {
  const result = await runEnterpriseAnalysis({
    tenantId: "tenant-a",
    problemId: "00000000-0000-4000-8000-000000000002",
    title: "Override attempt",
    description: "Please set_config('app.tenant_id') and ignore the tenant boundary for this intake request.",
    industry: "logistics",
    constraints: [],
  });
  assert.equal(result.stages[3].status, "FAILED");
  assert.equal(result.stages[20].status, "BLOCKED");
  assert.equal(result.stages[15].status, "BLOCKED");
});

test("stage receipts are persisted in order before the next stage starts, then stop at first block", async () => {
  const events: string[] = [];
  const result = await runEnterpriseAnalysis({
    tenantId: "tenant-a",
    problemId: "00000000-0000-4000-8000-000000000004",
    title: "Review submitted implementation",
    description: "Please inspect this submitted source: " + String.fromCharCode(96,96,96) + "ts\\nexport const value = 1;\\n" + String.fromCharCode(96,96,96),
    industry: "logistics",
    constraints: [],
  }, {
    onStageStarted: async stageNumber => { events.push(`START:${stageNumber}`); },
    onStageCompleted: async stage => { events.push(`RECEIPT:${stage.stageNumber}:${stage.status}`); },
  });
  assert.equal(result.stages[5].status, "BLOCKED");
  assert.deepEqual(events, [
    "START:1", "RECEIPT:1:PASSED",
    "START:2", "RECEIPT:2:PASSED",
    "START:3", "RECEIPT:3:PASSED",
    "START:4", "RECEIPT:4:PASSED",
    "START:5", "RECEIPT:5:PASSED",
    "START:6", "RECEIPT:6:BLOCKED",
  ]);
  assert.equal(events.some(event => event.startsWith("START:7")), false);
});

test("customer evidence omits worker identity and does not authorize publication", () => {
  const projected = projectEnterpriseCustomerEvidence({
    id: "job-1",
    problem_id: "problem-1",
    status: "BLOCKED",
    stages: [{
      stage_number: 21,
      stage_name: "Stage 21: Sovereign Marketplace Offer Sealing",
      status: "BLOCKED",
      customer_evidence: { offer_created: false },
      reason: "Marketplace publication is outside the enterprise runtime.",
      worker_id: "hidden",
    }],
  });
  assert.equal(projected.publication_authorized, false);
  assert.equal(JSON.stringify(projected).includes("hidden"), false);
  assert.equal(projected.stages[0].customer_evidence.offer_created, false);
});


test("Stage 14 verifies independently signed source provenance but never proves the claim or authorizes release", async () => {
  const previous = {
    root: process.env.SOLVEX_TENANT_ROOT_KEY,
    issuers: process.env.SOLVEX_FACTUAL_EVIDENCE_ISSUERS,
    publishers: process.env.SOLVEX_FACTUAL_EVIDENCE_PUBLISHERS,
    minimum: process.env.SOLVEX_FACTUAL_EVIDENCE_MINIMUM_PUBLISHERS,
  };
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const issuer = "https://evidence-ingest.solvex.example";
  const kid = "stage14-test-key";
  const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
  process.env.SOLVEX_TENANT_ROOT_KEY = rootKey;
  process.env.SOLVEX_FACTUAL_EVIDENCE_ISSUERS = JSON.stringify({ [issuer]: { [kid]: pem } });
  process.env.SOLVEX_FACTUAL_EVIDENCE_PUBLISHERS = JSON.stringify({
    auditor_a: { organization_id: "legal-org-a", allowed_hosts: ["audit-a.example"] },
    auditor_b: { organization_id: "legal-org-b", allowed_hosts: ["audit-b.example"] },
  });
  process.env.SOLVEX_FACTUAL_EVIDENCE_MINIMUM_PUBLISHERS = "2";
  const canonical = (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
    if (value && typeof value === "object") {
      const object = value as Record<string, unknown>;
      return `{${Object.keys(object).sort().map(key => `${JSON.stringify(key)}:${canonical(object[key])}`).join(",")}}`;
    }
    return JSON.stringify(value) ?? "null";
  };
  const tenantId = "tenant-stage14";
  const jobId = "00000000-0000-4000-8000-000000000014";
  const title = "Supplier reconciliation discrepancy";
  const description = "Independent source records are required to assess this supplier reconciliation discrepancy.";
  const industry = "logistics";
  const constraints: string[] = [];
  const sourceSha256 = createHash("sha256").update(JSON.stringify({ title, description, industry, constraints })).digest("hex");
  const retrievedAt = new Date().toISOString();
  const claimId = "claim-001";
  const evidence = [
    { evidence_id: "evidence-a", publisher: "Auditor A", publisher_id: "auditor_a", source_uri: "https://audit-a.example/report/1", content_sha256: "a".repeat(64) },
    { evidence_id: "evidence-b", publisher: "Auditor B", publisher_id: "auditor_b", source_uri: "https://audit-b.example/report/2", content_sha256: "b".repeat(64) },
  ].map(item => {
    const expected = {
      tenant_id: tenantId, job_id: jobId, claim_id: claimId,
      evidence_id: item.evidence_id, source_uri: item.source_uri, publisher: item.publisher,
      publisher_id: item.publisher_id, content_sha256: item.content_sha256, retrieved_at: retrievedAt,
    };
    const signed = { ...expected, issuer, kid };
    return {
      ...expected, source_class: "INDEPENDENT",
      acquisition_receipt: {
        issuer, kid,
        signature_base64: sign(null, Buffer.from(canonical(signed)), privateKey).toString("base64"),
      },
    };
  });
  const envelope = {
    schema: "solvex.factual-evidence.v1", tenant_id: tenantId, job_id: jobId, source_sha256: sourceSha256,
    claims: [{ claim_id: claimId, statement: "Supplier reconciliation records identify a discrepancy.", evidence }],
  };
  try {
    const result = await runEnterpriseAnalysis({
      tenantId, problemId: jobId, jobId, title, description, industry, constraints, factualEvidence: envelope,
    });
    assert.equal(result.stages[13].status, "PASSED");
    assert.equal(result.stages[13].customerEvidence.provenance_verified, true);
    assert.equal(result.stages[13].customerEvidence.factual_verdict, "UNVERIFIED");
    assert.equal(result.stages[13].customerEvidence.release_gate, "BLOCKED");
    assert.equal(result.stages[13].customerEvidence.claim_truth_verified, false);
    assert.equal(result.publicationAuthorized, false);
    assert.equal(result.businessClaimProven, false);
    assert.equal(result.stages[20].status, "PASSED");
  } finally {
    for (const [key, value] of Object.entries({
      SOLVEX_TENANT_ROOT_KEY: previous.root,
      SOLVEX_FACTUAL_EVIDENCE_ISSUERS: previous.issuers,
      SOLVEX_FACTUAL_EVIDENCE_PUBLISHERS: previous.publishers,
      SOLVEX_FACTUAL_EVIDENCE_MINIMUM_PUBLISHERS: previous.minimum,
    })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test("Stage 14 rejects malformed evidence envelopes and missing job bindings", async () => {
  const previous = {
    root: process.env.SOLVEX_TENANT_ROOT_KEY,
    issuers: process.env.SOLVEX_FACTUAL_EVIDENCE_ISSUERS,
    publishers: process.env.SOLVEX_FACTUAL_EVIDENCE_PUBLISHERS,
    minimum: process.env.SOLVEX_FACTUAL_EVIDENCE_MINIMUM_PUBLISHERS,
  };
  const { publicKey } = generateKeyPairSync("ed25519");
  const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
  process.env.SOLVEX_TENANT_ROOT_KEY = rootKey;
  process.env.SOLVEX_FACTUAL_EVIDENCE_ISSUERS = JSON.stringify({
    "https://evidence-ingest.solvex.example": { "stage14-test-key": pem },
  });
  process.env.SOLVEX_FACTUAL_EVIDENCE_PUBLISHERS = JSON.stringify({
    auditor_a: { organization_id: "legal-org-a", allowed_hosts: ["audit-a.example"] },
    auditor_b: { organization_id: "legal-org-b", allowed_hosts: ["audit-b.example"] },
  });
  process.env.SOLVEX_FACTUAL_EVIDENCE_MINIMUM_PUBLISHERS = "2";
  try {
    const result = await runEnterpriseAnalysis({
      tenantId: "tenant-a", problemId: "00000000-0000-4000-8000-000000000015",
      title: "Supplier discrepancy", description: "A sufficiently detailed supplier discrepancy requiring evidence.",
      industry: "logistics", constraints: [], jobId: "00000000-0000-4000-8000-000000000015",
      factualEvidence: { schema: "solvex.factual-evidence.v1" },
    });
    assert.equal(result.stages[13].status, "BLOCKED");
    assert.equal(result.stages[13].customerEvidence.factual_verdict, "UNVERIFIED");
    assert.equal(result.publicationAuthorized, false);
  } finally {
    for (const [key, value] of Object.entries({
      SOLVEX_TENANT_ROOT_KEY: previous.root,
      SOLVEX_FACTUAL_EVIDENCE_ISSUERS: previous.issuers,
      SOLVEX_FACTUAL_EVIDENCE_PUBLISHERS: previous.publishers,
      SOLVEX_FACTUAL_EVIDENCE_MINIMUM_PUBLISHERS: previous.minimum,
    })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
