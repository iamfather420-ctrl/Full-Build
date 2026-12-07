import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { dispatchEnterpriseSolutionJobRemote, EnterpriseRemoteWorkerDispatchError, probeEnterpriseWorkerReadiness, workerAuthorityBodyRejected, workerRequestJobIdMatches } from "./worker.js";

const JOB = "123e4567-e89b-42d3-a456-426614174000";

async function withWorker(handler: (request: Request) => Promise<{ status: number; body: unknown }> | { status: number; body: unknown }, run: () => Promise<void>) {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const request = new Request(`http://127.0.0.1${req.url}`, {
      method: req.method,
      headers: Object.entries(req.headers).reduce((headers, [name, value]) => {
        if (typeof value === "string") headers.set(name, value);
        else if (Array.isArray(value)) headers.set(name, value.join(", "));
        return headers;
      }, new Headers()),
      body: chunks.length ? Buffer.concat(chunks).toString("utf8") : undefined,
    });
    const result = await handler(request);
    res.statusCode = result.status;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(result.body));
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("test worker did not bind");
  const previous = process.env.SOLVEX_ENTERPRISE_WORKER_URL;
  process.env.SOLVEX_ENTERPRISE_WORKER_URL = `http://127.0.0.1:${address.port}`;
  try { await run(); }
  finally {
    if (previous === undefined) delete process.env.SOLVEX_ENTERPRISE_WORKER_URL;
    else process.env.SOLVEX_ENTERPRISE_WORKER_URL = previous;
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test("application forwards the signed token to the isolated worker without consuming it locally", async () => {
  await withWorker(async request => {
    assert.equal(request.method, "POST");
    assert.equal(new URL(request.url).pathname, "/execute");
    assert.equal(request.headers.get("authorization"), "Bearer signed-one-time-token");
    assert.deepEqual(await request.json(), { job_id: JOB });
    return {
      status: 200,
      body: {
        state: "SOLUTION_JOB_SCORED",
        publication_authorized: false,
        marketplace_authorized: false,
        payments_enabled: false,
        independent_verification: "NOT_PERFORMED",
      },
    };
  }, async () => {
    const result = await dispatchEnterpriseSolutionJobRemote("signed-one-time-token", JOB);
    assert.equal(result.state, "SOLUTION_JOB_SCORED");
  });
});

test("application preserves remote worker authentication rejection", async () => {
  await withWorker(() => ({ status: 401, body: { state: "WORKER_AUTHENTICATION_REQUIRED" } }), async () => {
    await assert.rejects(
      dispatchEnterpriseSolutionJobRemote("invalid-token", JOB),
      error => error instanceof EnterpriseRemoteWorkerDispatchError &&
        error.status === 401 && error.state === "WORKER_AUTHENTICATION_REQUIRED",
    );
  });
});

test("application rejects non-loopback plaintext worker URLs", async () => {
  const previous = process.env.SOLVEX_ENTERPRISE_WORKER_URL;
  process.env.SOLVEX_ENTERPRISE_WORKER_URL = "http://worker.internal";
  try {
    await assert.rejects(dispatchEnterpriseSolutionJobRemote("token", JOB));
  } finally {
    if (previous === undefined) delete process.env.SOLVEX_ENTERPRISE_WORKER_URL;
    else process.env.SOLVEX_ENTERPRISE_WORKER_URL = previous;
  }
});

test("application rejects malformed job IDs before making a remote request", async () => {
  const previous = process.env.SOLVEX_ENTERPRISE_WORKER_URL;
  process.env.SOLVEX_ENTERPRISE_WORKER_URL = "https://worker.example.invalid";
  try {
    await assert.rejects(dispatchEnterpriseSolutionJobRemote("token", "not-a-uuid"));
  } finally {
    if (previous === undefined) delete process.env.SOLVEX_ENTERPRISE_WORKER_URL;
    else process.env.SOLVEX_ENTERPRISE_WORKER_URL = previous;
  }
});

test("worker accepts only a request job ID matching the signed dispatch target", () => {
  assert.equal(workerRequestJobIdMatches({ job_id: JOB }, JOB), true);
  assert.equal(workerRequestJobIdMatches({ job_id: JOB.toUpperCase() }, JOB), true);
  assert.equal(workerRequestJobIdMatches({ job_id: "123e4567-e89b-42d3-a456-426614174001" }, JOB), false);
  assert.equal(workerRequestJobIdMatches({}, JOB), false);
  assert.equal(workerRequestJobIdMatches(null, JOB), false);
  assert.equal(workerAuthorityBodyRejected({ tenant_id: "tenant-forged", job_id: JOB }), true);
});

test("worker readiness requires its own configured health contract", async () => {
  await withWorker(async request => {
    assert.equal(request.method, "GET");
    assert.equal(new URL(request.url).pathname, "/healthz");
    return {
      status: 200,
      body: { status: "configured", readiness: "NOT_LIVE_VERIFIED", worker_id: "test-worker", missing: [] },
    };
  }, async () => {
    const result = await probeEnterpriseWorkerReadiness();
    assert.equal(result.status, "CONFIGURED");
    assert.equal(result.readiness, "NOT_LIVE_VERIFIED");
    assert.equal(result.worker_id, "test-worker");
  });
});

test("worker readiness fails closed when trust configuration is missing", async () => {
  await withWorker(async request => {
    assert.equal(new URL(request.url).pathname, "/healthz");
    return {
      status: 503,
      body: { status: "blocked", reason: "WORKER_TRUST_CONFIG_MISSING", missing: ["SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS"] },
    };
  }, async () => {
    const result = await probeEnterpriseWorkerReadiness();
    assert.equal(result.status, "BLOCKED");
    assert.equal(result.state, "WORKER_TRUST_CONFIG_MISSING");
    assert.deepEqual(result.missing, ["SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS"]);
  });
});
