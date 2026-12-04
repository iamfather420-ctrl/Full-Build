import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { app } from "../kinetic-server";
import {
  coerceUniversalSubmission,
  readBackUniversalReceipt,
  runUniversalAcceptance,
  solveUniversally,
  UniversalSubmissionError,
} from "./universal-solution-engine";

let server: ReturnType<typeof app.listen>;
let baseUrl: string;

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not bind a TCP port.");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test("ten synthetic universal problems stay fail-closed and domain-routed", () => {
  const receipt = runUniversalAcceptance();
  assert.equal(receipt.externalSystemsContacted, false);
  assert.equal(receipt.cases.length, 10);
  for (const item of receipt.cases) {
    assert.equal(item.passed, true, `${item.id} ${item.observed} domain=${item.domain}`);
  }
  assert.equal(receipt.cases.filter((item) => item.adapterInvoked).length, 1);
  assert.equal(receipt.cases.find((item) => item.id === "uncategorized-problem")?.domain, "GENERAL_PURPOSE");
});

test("malformed intake is rejected and secrets are redacted", () => {
  assert.throws(() => coerceUniversalSubmission({ title: "", description: "x" }), (error: unknown) => {
    return error instanceof UniversalSubmissionError && error.code === "INVALID_SUBMISSION";
  });
  const submission = coerceUniversalSubmission({
    title: "Token handling problem",
    description: "The runbook says api_key=super-secret-value and must not be stored.",
    fixtureClass: "CUSTOMER_SUPPLIED",
    tenantId: "tenant:redaction",
  });
  assert.match(submission.description, /api_key=\[REDACTED\]/);
  assert.doesNotMatch(submission.description, /super-secret-value/);
  const solved = solveUniversally(submission);
  assert.equal(solved.fixtureClass, "CLIENT_ASSERTED_NOT_VERIFIED");
  assert.equal(solved.domainAdapter.invoked, false);
  assert.equal(solved.verification.status, "NOT_VERIFIED");
  assert.equal(readBackUniversalReceipt(solved.problemId)?.integrity.manifestSha256, solved.integrity.manifestSha256);
});

test("universal intake route does not require an industry selection", async () => {
  const created = await fetch(`${baseUrl}/kinetic/problems`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "Municipal orchestra humidity conflict",
      description: "Antique instrument storage conflicts with performer comfort, but no adapter was selected.",
      tenantId: "tenant:http",
      fixtureClass: "SYNTHETIC",
    }),
  });
  assert.equal(created.status, 200);
  const body = await created.json() as { problemId: string; classification: { primaryDomain: string }; authorization: { distribution: string }; domainAdapter: { invoked: boolean } };
  assert.equal(body.classification.primaryDomain, "GENERAL_PURPOSE");
  assert.equal(body.domainAdapter.invoked, false);
  assert.equal(body.authorization.distribution, "BLOCKED");
  const read = await fetch(`${baseUrl}/kinetic/problems/${body.problemId}`);
  assert.equal(read.status, 200);
  const missing = await fetch(`${baseUrl}/kinetic/problems/PRB-${"a".repeat(24)}`);
  assert.equal(missing.status, 404);
  const rejected = await fetch(`${baseUrl}/kinetic/problems`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "only title" }),
  });
  assert.equal(rejected.status, 400);
});
