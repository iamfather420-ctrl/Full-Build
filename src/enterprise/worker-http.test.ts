import assert from "node:assert/strict";
import { createServer } from "node:http";
import express from "express";
import test from "node:test";
import { enterpriseRouter } from "./http";

const JOB = "123e4567-e89b-42d3-a456-426614174000";

async function listen(server: ReturnType<typeof createServer> | ReturnType<ReturnType<typeof express>["listen"]>) {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("test server did not bind");
  return address.port;
}

async function close(server: { close(callback?: (error?: Error) => void): unknown }) {
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

function createAppServer() {
  const app = express();
  app.use(express.json());
  app.use(enterpriseRouter);
  return app.listen(0, "127.0.0.1");
}

test("enterprise HTTP route forwards the signed dispatch and requested job ID to the remote worker", async () => {
  let forwardedAuthorization = "";
  let forwardedBody: unknown;
  const worker = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    forwardedAuthorization = req.headers.authorization ?? "";
    forwardedBody = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    res.statusCode = 200;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({
      state: "SOLUTION_JOB_SCORED",
      publication_authorized: false,
      marketplace_authorized: false,
      payments_enabled: false,
      independent_verification: "NOT_PERFORMED",
    }));
  });
  const workerPort = await listen(worker);
  const appServer = createAppServer();
  const appPort = await new Promise<number>((resolve, reject) => {
    appServer.once("error", reject);
    const address = appServer.address();
    if (address && typeof address !== "string") resolve(address.port);
    else reject(new Error("enterprise app did not bind"));
  });
  const previous = process.env.SOLVEX_ENTERPRISE_WORKER_URL;
  process.env.SOLVEX_ENTERPRISE_WORKER_URL = `http://127.0.0.1:${workerPort}`;
  try {
    const response = await fetch(`http://127.0.0.1:${appPort}/internal/solution-jobs/${JOB}/run`, {
      method: "POST",
      headers: { authorization: "Bearer signed-dispatch-token", "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(response.status, 200);
    assert.equal(forwardedAuthorization, "Bearer signed-dispatch-token");
    assert.deepEqual(forwardedBody, { job_id: JOB });
    assert.equal((await response.json() as Record<string, unknown>).state, "SOLUTION_JOB_SCORED");
  } finally {
    if (previous === undefined) delete process.env.SOLVEX_ENTERPRISE_WORKER_URL;
    else process.env.SOLVEX_ENTERPRISE_WORKER_URL = previous;
    await close(appServer);
    await close(worker);
  }
});

test("enterprise HTTP route rejects caller-supplied tenant authority before remote dispatch", async () => {
  const appServer = createAppServer();
  const appPort = await new Promise<number>((resolve, reject) => {
    appServer.once("error", reject);
    const address = appServer.address();
    if (address && typeof address !== "string") resolve(address.port);
    else reject(new Error("enterprise app did not bind"));
  });
  try {
    const response = await fetch(`http://127.0.0.1:${appPort}/internal/solution-jobs/${JOB}/run`, {
      method: "POST",
      headers: { authorization: "Bearer signed-dispatch-token", "content-type": "application/json" },
      body: JSON.stringify({ tenant_id: "attacker-selected-tenant" }),
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { state: "WORKER_AUTHORITY_REJECTED" });
  } finally {
    await close(appServer);
  }
});
