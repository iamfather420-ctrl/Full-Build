import assert from "node:assert/strict";
import express, { type Express } from "express";
import type { AddressInfo } from "node:net";
import type { NextFunction, Request, Response } from "express";
import type { Server } from "node:http";
import apiPath from "../../api/[...path].js";
import { test } from "node:test";
import { authMiddleware } from "../../artifacts/api-server/src/middlewares/authMiddleware.js";
import { enterpriseRouter } from "./http.js";

const DB_ENV = [
  "DATABASE_URL",
  "SOLVEX_AUTH_DATABASE_URL",
  "NEON_DATABASE_URL",
  "SOLVEX_ENTERPRISE_DATABASE_URL",
  "SOLVEX_ENTERPRISE_WORKER_CONTROL_DATABASE_URL",
  "SOLVEX_KINETIC_URL",
] as const;

function clearDatabaseEnvironment(): Map<string, string | undefined> {
  const previous = new Map(DB_ENV.map((key) => [key, process.env[key]]));
  for (const key of DB_ENV) delete process.env[key];
  return previous;
}

function restoreDatabaseEnvironment(previous: Map<string, string | undefined>): void {
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

async function startServer(app: Express): Promise<Server> {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  return server;
}

function serverBase(server: Server): string {
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${(address as AddressInfo).port}`;
}

async function stopServer(server: Server | undefined): Promise<void> {
  if (server?.listening) {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
}

function enterpriseApp(): Express {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use("/api/enterprise", enterpriseRouter);
  return app;
}

test("enterprise router boots without DB credentials and reports not-ready", async () => {
  const previous = clearDatabaseEnvironment();
  let server: Server | undefined;
  try {
    server = await startServer(enterpriseApp());
    const response = await fetch(`${serverBase(server)}/api/enterprise/readyz`);
    const body = await response.json() as { status?: string; reason?: string };
    assert.equal(response.status, 503);
    assert.equal(body.status, "not_ready");
    assert.equal(body.reason, "credential_missing");
  } finally {
    await stopServer(server);
    restoreDatabaseEnvironment(previous);
  }
});

test("enterprise session middleware fails closed when shared auth storage is unavailable", async () => {
  const previous = clearDatabaseEnvironment();
  let statusCode = 0;
  let responseBody: unknown;
  let nextCalled = false;
  const request = {
    headers: { authorization: `Bearer ${"a".repeat(64)}` },
    cookies: {},
  } as unknown as Request;
  const response = {
    status(code: number) { statusCode = code; return this; },
    json(body: unknown) { responseBody = body; return this; },
    clearCookie() { return this; },
  } as unknown as Response;
  try {
    await authMiddleware(request, response, (() => { nextCalled = true; }) as NextFunction);
    assert.equal(statusCode, 503);
    assert.deepEqual(responseBody, { state: "AUTH_SESSION_STORE_UNAVAILABLE" });
    assert.equal(nextCalled, false);
  } finally {
    restoreDatabaseEnvironment(previous);
  }
});

test("Vercel shared API gateway fails closed without the Render upstream", async () => {
  const previous = clearDatabaseEnvironment();
  let server: Server | undefined;
  try {
    const app = express();
    app.use(express.json({ limit: "1mb" }));
    app.use((req, res) => apiPath(req, res));
    server = await startServer(app);
    const base = serverBase(server);
    const response = await fetch(`${base}/api/enterprise/readyz`);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { state: "KINETIC_UPSTREAM_NOT_CONFIGURED" });

    const unknown = await fetch(`${base}/api/unknown`);
    assert.equal(unknown.status, 404);
    assert.deepEqual(await unknown.json(), { state: "API_ROUTE_NOT_FOUND" });
  } finally {
    await stopServer(server);
    restoreDatabaseEnvironment(previous);
  }
});

test("enterprise router preserves POST routing and fail-closed handler responses", async () => {
  const previous = clearDatabaseEnvironment();
  let server: Server | undefined;
  try {
    server = await startServer(enterpriseApp());
    const base = serverBase(server);

    const initialize = await fetch(`${base}/api/enterprise/nodes/initialize`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(initialize.status, 401);
    assert.deepEqual(await initialize.json(), {
      state: "AUTHORIZATION_REQUIRED",
      nodes_issued: 0,
      payments_enabled: false,
    });

    const enrollment = await fetch(`${base}/api/enterprise/node-enrollment/activate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "not-a-valid-token" }),
    });
    assert.equal(enrollment.status, 400);
    assert.deepEqual(await enrollment.json(), {
      state: "INVALID_ENROLLMENT",
      reason: "A valid tenant-bound enrollment token is required.",
    });
  } finally {
    await stopServer(server);
    restoreDatabaseEnvironment(previous);
  }
});

test("public node enrollment page rejects script-breaking query tokens", async () => {
  const previous = clearDatabaseEnvironment();
  let server: Server | undefined;
  try {
    server = await startServer(enterpriseApp());
    const base = serverBase(server);
    const attack = '</script><script>globalThis.__solvex_xss_probe__=1</script><script>';
    const malicious = await fetch(`${base}/api/enterprise/node-enroll?token=${encodeURIComponent(attack)}`);
    const maliciousHtml = await malicious.text();
    assert.equal(malicious.status, 200);
    assert.equal(maliciousHtml.includes("__solvex_xss_probe__"), false);
    const policy = malicious.headers.get("content-security-policy") ?? "";
    assert.match(policy, /script-src 'nonce-[^']+'/);
    assert.equal(policy.includes("script-src 'unsafe-inline'"), false);
    assert.match(maliciousHtml, /const token="";/);

    const validToken = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa." + "A".repeat(43);
    const valid = await fetch(`${base}/api/enterprise/node-enroll?token=${encodeURIComponent(validToken)}`);
    const validHtml = await valid.text();
    assert.equal(valid.status, 200);
    assert.ok(validHtml.includes(JSON.stringify(validToken)));
  } finally {
    await stopServer(server);
    restoreDatabaseEnvironment(previous);
  }
});
