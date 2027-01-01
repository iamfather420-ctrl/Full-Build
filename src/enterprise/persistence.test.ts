import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { parseEnterpriseProblemStatus, probeEnterpriseDatabase, validateEnterpriseProblem } from "./persistence";
import { withTenantContext } from "./tenant-context";

test("accepts a bounded business problem submission", () => {
  assert.deepEqual(validateEnterpriseProblem({
    title: "Reduce invoice processing time",
    description: "Our team manually reconciles invoices across three systems.",
    industry: "Professional services",
    constraints: ["Must retain existing accounting system"],
  }), {
    title: "Reduce invoice processing time",
    description: "Our team manually reconciles invoices across three systems.",
    industry: "Professional services",
    constraints: ["Must retain existing accounting system"],
    attachments: [],
    engineeringSpec: null,
  });
});

test("rejects missing or malformed submission objects", () => {
  assert.throws(() => validateEnterpriseProblem(null), TypeError);
  assert.throws(() => validateEnterpriseProblem([]), TypeError);
  assert.throws(() => validateEnterpriseProblem({ title: "x" }), TypeError);
});

test("rejects oversized content and malformed constraints", () => {
  assert.throws(() => validateEnterpriseProblem({
    title: "x".repeat(161),
    description: "d".repeat(20),
    industry: "Manufacturing",
  }), /Title/);
  assert.throws(() => validateEnterpriseProblem({
    title: "Valid title",
    description: "d".repeat(20),
    industry: "Manufacturing",
    constraints: ["x".repeat(301)],
  }), /Constraints/);
  assert.throws(() => validateEnterpriseProblem({
    title: "Valid title",
    description: "d".repeat(20),
    industry: "Manufacturing",
    constraints: Array.from({ length: 41 }, () => "constraint"),
  }), /Constraints/);
});


test("preserves every persisted enterprise problem status and rejects unknown states", () => {
  for (const status of ["RECEIVED", "QUEUED", "IN_REVIEW", "BLOCKED", "CLOSED"] as const) {
    assert.equal(parseEnterpriseProblemStatus(status), status);
  }
  assert.throws(() => parseEnterpriseProblemStatus("SUCCESS"), /unknown persisted status/);
  assert.throws(() => parseEnterpriseProblemStatus(null), /unknown persisted status/);
});

test("enterprise readiness stays not ready when the enterprise database credential is missing", async () => {
  const previous = process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
  delete process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
  try {
    const probe = await probeEnterpriseDatabase();
    assert.equal(probe.ready, false);
    assert.equal(probe.reason, "credential_missing");
  } finally {
    if (previous === undefined) delete process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
    else process.env.SOLVEX_ENTERPRISE_DATABASE_URL = previous;
  }
});


test("executes tenant context before the RLS-scoped statement in one transaction", async () => {
  const contextQuery = Promise.resolve([{ tenant: "tenant-a" }]);
  const operationQuery = Promise.resolve([{ id: "problem-a" }]);
  const calls: PromiseLike<unknown>[][] = [];
  const fakeSql = {
    transaction: async (queries: PromiseLike<unknown>[]) => {
      calls.push(queries);
      return [[{ tenant: "tenant-a" }], [{ id: "problem-a" }]];
    },
  };
  const result = await withTenantContext(fakeSql, contextQuery, operationQuery);
  assert.deepEqual(result, [{ id: "problem-a" }]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], contextQuery);
  assert.equal(calls[0][1], operationQuery);
});


test("fails closed when the tenant transaction does not return both statement results", async () => {
  const fakeSql = {
    transaction: async () => [[{ tenant: "tenant-a" }]],
  };
  await assert.rejects(
    () => withTenantContext(
      fakeSql,
      Promise.resolve([{ tenant: "tenant-a" }]),
      Promise.resolve([{ id: "problem-a" }]),
    ),
    /did not return both statements/,
  );
});


test("validates and digests a private customer text attachment", () => {
  const bytes = Buffer.from("device diagnostic: screen flickers", "utf8");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const result = validateEnterpriseProblem({
    title: "Investigate device fault",
    description: "A customer device intermittently loses its display output.",
    industry: "Technology",
    attachments: [{ fileName: "../diagnostic.txt", contentType: "", contentBase64: bytes.toString("base64"), sha256 }],
  });
  assert.equal(result.attachments.length, 1);
  assert.equal(result.attachments[0].fileName, ".._diagnostic.txt");
  assert.equal(result.attachments[0].contentType, "text/plain");
  assert.equal(result.attachments[0].sizeBytes, bytes.length);
  assert.equal(result.attachments[0].sha256, sha256);
});

test("rejects spoofed attachment types, digest mismatches, and excessive attachments", () => {
  const bytes = Buffer.from("ordinary text", "utf8");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const base = {
    title: "Investigate device fault",
    description: "A customer device intermittently loses its display output.",
    industry: "Technology",
  };
  assert.throws(() => validateEnterpriseProblem({
    ...base, attachments: [{ fileName: "image.png", contentType: "image/png", contentBase64: bytes.toString("base64"), sha256 }],
  }), /content does not match/);
  assert.throws(() => validateEnterpriseProblem({
    ...base, attachments: [{ fileName: "diagnostic.txt", contentType: "text/plain", contentBase64: bytes.toString("base64"), sha256: "0".repeat(64) }],
  }), /digest mismatch/);
  assert.throws(() => validateEnterpriseProblem({
    ...base, attachments: Array.from({ length: 4 }, () => ({ fileName: "x.txt", contentType: "text/plain", contentBase64: bytes.toString("base64"), sha256 })),
  }), /at most 3/);
});

test("accepts exactly 17 non-empty engineering specification sections and preserves them", () => {
  const engineering_spec = {
    businessProblemTitle: "Partner Center recovery",
    industry: "Enterprise IT",
    completeProblemDescription: "Partner operations fail when verification and account workflows are interrupted.",
    operatingEnvironment: "Microsoft partner tenants and authorized administrators.",
    requiredSystemCapabilities: "Discover, diagnose, coordinate remediation, and verify outcomes.",
    requiredInputsDataSources: "Authorized Partner Center records and partner evidence.",
    processingDecisionLogic: "Classify the failure, map requirements, and track corrective actions.",
    integrationInterfaceRequirements: "Use documented Partner Center APIs and approved manual workflows.",
    securityPrivacyAuthorization: "Tenant isolation, least privilege, and explicit authorization.",
    functionalRequirements: "Provide account diagnostics, evidence tracking, and case management.",
    nonfunctionalRequirements: "Secure, auditable, resilient, and maintainable.",
    constraintsProhibitedBehaviors: "Never bypass Microsoft controls or invent evidence.",
    failureHandlingRecovery: "Preserve state and fail closed on unavailable dependencies.",
    requiredOutputsDeliverables: "Working application, integrations, tests, and documentation.",
    verificationAcceptanceCriteria: "Test all supported workflows with evidence-backed pass/fail results.",
    productionDeploymentRequirements: "Reproducible deployment, monitoring, backups, and rollback.",
    finalEndResult: "A working and independently verified partner recovery system.",
  };
  const result = validateEnterpriseProblem({
    title: "Partner Center recovery",
    description: engineering_spec.completeProblemDescription,
    industry: "Enterprise IT",
    constraints: ["Never bypass Microsoft controls or invent evidence."],
    engineering_spec,
  });
  assert.deepEqual(result.engineeringSpec, engineering_spec);
});

test("rejects incomplete 17-section engineering specifications", () => {
  const engineering_spec = Object.fromEntries([
    "businessProblemTitle", "industry", "completeProblemDescription", "operatingEnvironment",
    "requiredSystemCapabilities", "requiredInputsDataSources", "processingDecisionLogic",
    "integrationInterfaceRequirements", "securityPrivacyAuthorization", "functionalRequirements",
    "nonfunctionalRequirements", "constraintsProhibitedBehaviors", "failureHandlingRecovery",
    "requiredOutputsDeliverables", "verificationAcceptanceCriteria", "productionDeploymentRequirements",
  ].map(key => [key, "present"]));
  assert.throws(() => validateEnterpriseProblem({
    title: "Partner Center recovery",
    description: "A sufficiently detailed business problem statement.",
    industry: "Enterprise IT",
    engineering_spec,
  }), /finalEndResult/);
});
