import assert from "node:assert/strict";
import { createServer } from "node:http";
import express from "express";
import test from "node:test";
import guestPreviewRouter, { buildGuestJobDiagnostics, isGuestRunnerExecutionVerified, parseGuestVisitorResponse, validateGuestTestInput } from "./guest-preview.js";
import { issueGuestTestGrantToken, parseGuestTestGrantToken } from "../../../../src/enterprise/guest-test-grants.js";
import {
  issueGuestWorkspaceToken, parseGuestWorkspaceToken,
} from "../../../../src/enterprise/guest-workspace-sessions.js";

test("accepts only a complete, unexpired Neon guest visitor receipt", () => {
  const visitor = parseGuestVisitorResponse([{
    id: "11111111-1111-4111-8111-111111111111",
    tenant_id: "guest:ccaecc18-fb37-da15-d4ca-d5bd215dd36a",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  }]);
  assert.equal(visitor.id, "11111111-1111-4111-8111-111111111111");
  assert.throws(() => parseGuestVisitorResponse({
    id: "11111111-1111-4111-8111-111111111111",
    tenant_id: "guest:other-tenant",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  }));
  assert.throws(() => parseGuestVisitorResponse({
    id: "11111111-1111-4111-8111-111111111111",
    tenant_id: "guest:ccaecc18-fb37-da15-d4ca-d5bd215dd36a",
    expires_at: new Date(Date.now() - 60_000).toISOString(),
  }));
});

test("customer guest-test grant tokens are opaque tenant-scoped bearer grants", () => {
  const issued = issueGuestTestGrantToken({
    tenantId: "tenant:customer-a",
    grantId: "11111111-1111-4111-8111-111111111111",
    jobId: "22222222-2222-4222-8222-222222222222",
    candidateId: "33333333-3333-4333-8333-333333333333",
    artifactSha256: "a".repeat(64),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  const parsed = parseGuestTestGrantToken(issued.token);
  assert.equal(parsed.claims.tenantId, "tenant:customer-a");
  assert.equal(parsed.claims.jobId, "22222222-2222-4222-8222-222222222222");
  assert.equal(parsed.tokenHash, issued.tokenHash);
  const tampered = issued.token.slice(0, -1) + (issued.token.endsWith("A") ? "B" : "A");
  assert.notEqual(parseGuestTestGrantToken(tampered).tokenHash, issued.tokenHash);
  assert.throws(() => parseGuestTestGrantToken("not-a-grant"));
});

test("bounds guest test input to a JSON object of at most 64 KiB", () => {
  assert.deepEqual(validateGuestTestInput({ amount: 42 }), { amount: 42 });
  assert.throws(() => validateGuestTestInput(["not", "an", "object"]));
  assert.throws(() => validateGuestTestInput({ payload: "x".repeat(70_000) }));
});


test("guest job diagnostics expose a safe failure summary without internal worker details", () => {
  const diagnostics = buildGuestJobDiagnostics({
    status: "BLOCKED",
    worker_id: "internal-worker-secret",
    stages: [
      ...Array.from({ length: 10 }, (_, index) => ({
        stage_number: index + 1, stage_name: `Stage ${index + 1}`, status: "PASSED",
        customer_evidence: {}, reason: null,
      })),
      {
        stage_number: 11,
        stage_name: "Stage 11: Z3 SMT Formal Theorem Verification",
        status: "BLOCKED",
        reason: "Formal solver execution did not complete; no proof was accepted.",
        customer_evidence: {
          solver_result: "error",
          solver_error_code: "Z3_RUNTIME_UNSUPPORTED",
          solver_error_category: "RUNTIME_COMPATIBILITY",
          solver_retryable: false,
          diagnostic_message: "The formal solver did not complete. No proof was accepted and downstream stages remain blocked.",
        },
      },
      ...Array.from({ length: 10 }, (_, index) => ({
        stage_number: index + 12, stage_name: `Stage ${index + 12}`, status: "NOT_STARTED",
        customer_evidence: {}, reason: null,
      })),
    ],
  });
  assert.equal(diagnostics.state, "EXECUTION_INTERRUPTED");
  assert.equal(diagnostics.passedStages, 10);
  assert.equal(diagnostics.blockedStages, 1);
  assert.equal(diagnostics.notStartedStages, 10);
  assert.equal(diagnostics.firstUnfinishedStage, 11);
  assert.deepEqual(diagnostics.failure, {
    stageNumber: 11,
    stageName: "Stage 11: Z3 SMT Formal Theorem Verification",
    status: "BLOCKED",
    errorCode: "Z3_RUNTIME_UNSUPPORTED",
    errorCategory: "RUNTIME_COMPATIBILITY",
    retryable: false,
    message: "The formal solver did not complete. No proof was accepted and downstream stages remain blocked.",
  });
  assert.equal((diagnostics.recovery as Record<string, unknown>).priorPassedStagesPreserved, true);
  assert.equal((diagnostics.recovery as Record<string, unknown>).automaticRetry, false);
  assert.equal(JSON.stringify(diagnostics).includes("internal-worker-secret"), false);
  assert.equal(JSON.stringify(diagnostics).includes("solver_error"), false);
  assert.equal(diagnostics.businessClaimProven, false);
  assert.equal(diagnostics.releaseAuthorized, false);
});

test("guest diagnostics preserve legacy Stage 11 failures with an explicit unclassified code", () => {
  const diagnostics = buildGuestJobDiagnostics({
    status: "BLOCKED",
    stages: [{
      stage_number: 11, stage_name: "Stage 11: Z3 SMT Formal Theorem Verification",
      status: "BLOCKED", reason: "Z3 did not execute the intake-bounds query.",
      customer_evidence: { solver_result: "error", authentic_execution: false },
    }],
  });
  assert.equal((diagnostics.failure as Record<string, unknown>).errorCode, "Z3_EXECUTION_ERROR_UNCLASSIFIED");
  assert.equal((diagnostics.recovery as Record<string, unknown>).resumeFromStage, 11);
});

test("guest identity proxy is mounted and rejects requests without a signed guest token", async () => {
  const app = express();
  app.use(express.json({ limit: "64kb" }));
  app.use(guestPreviewRouter);
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const response = await fetch(`http://127.0.0.1:${address.port}/kinetic/guest-preview/identity`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(response.status, 401);
    assert.equal((await response.json()).state, "GUEST_IDENTITY_REQUIRED");
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test("approved guest catalog requires the anonymous workspace session", async () => {
  const app = express();
  app.use(express.json({ limit: "64kb" }));
  app.use(guestPreviewRouter);
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const response = await fetch(`http://127.0.0.1:${address.port}/kinetic/guest-preview/workspace-sessions/11111111-1111-4111-8111-111111111111/catalog`);
    assert.equal(response.status, 401);
    assert.equal((await response.json()).state, "ANONYMOUS_WORKSPACE_SESSION_REQUIRED");
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test("guest session and run endpoints remain fail-closed while execution is disabled", async () => {
  const prior = process.env.SOLVEX_GUEST_EXECUTION_ENABLED;
  process.env.SOLVEX_GUEST_EXECUTION_ENABLED = "false";
  const app = express();
  app.use(express.json({ limit: "64kb" }));
  app.use(guestPreviewRouter);
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`;
    const session = await fetch(`${base}/kinetic/guest-preview/sessions`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ productId: "11111111-1111-4111-8111-111111111111" }),
    });
    assert.equal(session.status, 503);
    assert.equal((await session.json()).state, "GUEST_PREVIEW_DISABLED");
    const run = await fetch(`${base}/kinetic/guest-preview/sessions/11111111-1111-4111-8111-111111111111/runs`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ testInput: { x: 1 } }),
    });
    assert.equal(run.status, 503);
    assert.equal((await run.json()).state, "GUEST_PREVIEW_DISABLED");
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    if (prior === undefined) delete process.env.SOLVEX_GUEST_EXECUTION_ENABLED;
    else process.env.SOLVEX_GUEST_EXECUTION_ENABLED = prior;
  }
});

test("requires an execution-verified remote sandbox before guest runs can be queued", () => {
  const ready = {
    status: "execution_verified",
    readiness: "EXECUTION_VERIFIED",
    executionProbe: "PASS",
    missing: [],
  };
  assert.equal(isGuestRunnerExecutionVerified(200, ready), true);
  assert.equal(isGuestRunnerExecutionVerified(503, ready), false);
  assert.equal(isGuestRunnerExecutionVerified(200, { ...ready, executionProbe: "BLOCKED" }), false);
  assert.equal(isGuestRunnerExecutionVerified(200, { ...ready, missing: ["REMOTE_DOCKER_ENGINE_UNAVAILABLE"] }), false);
  assert.equal(isGuestRunnerExecutionVerified(200, { status: "configured_sandbox_image_available", readiness: "NOT_EXECUTION_VERIFIED" }), false);
});

test("anonymous guest workspace token is opaque, short-lived, and database-bound by its hash", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  const tenantId = "guest:22222222-2222-4222-8222-222222222222";
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const issued = issueGuestWorkspaceToken({ v: 1, id, tenantId, expiresAt });
  const parsed = parseGuestWorkspaceToken(issued.token);
  assert.equal(parsed.claims.id, id);
  assert.equal(parsed.claims.tenantId, tenantId);
  assert.equal(parsed.tokenSha256, issued.tokenSha256);
  assert.notEqual(parseGuestWorkspaceToken(issued.token + "x").tokenSha256, issued.tokenSha256);
  assert.throws(() => parseGuestWorkspaceToken("not-a-session"));
  assert.throws(() => issueGuestWorkspaceToken({ v: 1, id, tenantId, expiresAt: new Date(Date.now() - 1000).toISOString() }));
});

test("anonymous workspace session route does not require Neon Auth and fails closed without enterprise persistence", async () => {
  const prior = process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
  delete process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
  const app = express();
  app.use(express.json({ limit: "64kb" }));
  app.use(guestPreviewRouter);
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const response = await fetch(`http://127.0.0.1:${address.port}/kinetic/guest-preview/workspace-sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.equal(body.state, "ANONYMOUS_WORKSPACE_SESSION_UNAVAILABLE");
    assert.equal(body.identityCreated, undefined);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    if (prior === undefined) delete process.env.SOLVEX_ENTERPRISE_DATABASE_URL;
    else process.env.SOLVEX_ENTERPRISE_DATABASE_URL = prior;
  }
});
