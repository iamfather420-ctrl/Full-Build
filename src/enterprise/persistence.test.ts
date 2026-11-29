import assert from "node:assert/strict";
import test from "node:test";
import { parseEnterpriseProblemStatus, validateEnterpriseProblem } from "./persistence";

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
