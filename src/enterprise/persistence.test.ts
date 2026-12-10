import assert from "node:assert/strict";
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
