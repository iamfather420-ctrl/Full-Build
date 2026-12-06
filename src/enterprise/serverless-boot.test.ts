import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import type { NextFunction, Request, Response } from "express";
import { createServer, type Server } from "node:http";
import enterprisePath from "../../api/enterprise/[...path].js";
import { test } from "node:test";
import { authMiddleware } from "../../artifacts/api-server/src/middlewares/authMiddleware.js";

const DB_ENV = [
  "DATABASE_URL",
  "NEON_DATABASE_URL",
  "SOLVEX_ENTERPRISE_DATABASE_URL",
  "SOLVEX_ENTERPRISE_WORKER_CONTROL_DATABASE_URL",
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

test("enterprise serverless app boots without DB credentials and reports not-ready", async () => {
  const previous = clearDatabaseEnvironment();
  let server: Server | undefined;
  try {
    const { enterpriseApp } = await import("../../api/enterprise/_app.js");
    server = enterpriseApp.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server!.once("listening", resolve);
      server!.once("error", reject);
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const response = await fetch(`http://127.0.0.1:${(address as AddressInfo).port}/api/enterprise/readyz`);
    const body = await response.json() as { status?: string; reason?: string };
    assert.equal(response.status, 503);
    assert.equal(body.status, "not_ready");
    assert.equal(body.reason, "credential_missing");
  } finally {
    if (server?.listening) {
      await new Promise<void>((resolve, reject) => {
        server!.close((error) => error ? reject(error) : resolve());
      });
    }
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


test("Vercel enterprise catch-all preserves POST routing and fail-closed handler responses", async () => {
  const previous = clearDatabaseEnvironment();
  let server: Server | undefined;
  try {
    server = createServer((req, res) => enterprisePath(req as Request, res as Response));
    server.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server!.once("listening", resolve);
      server!.once("error", reject);
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${(address as AddressInfo).port}`;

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
    if (server?.listening) {
      await new Promise<void>((resolve, reject) => {
        server!.close((error) => error ? reject(error) : resolve());
      });
    }
    restoreDatabaseEnvironment(previous);
  }
});


test("public node enrollment page rejects script-breaking query tokens", async () => {
  const previous = clearDatabaseEnvironment();
  let server: Server | undefined;
  try {
    server = createServer((req, res) => enterprisePath(req as Request, res as Response));
    server.listen(0, "127.0.0.1");
    await new Promise<void>((resolve, reject) => {
      server!.once("listening", resolve);
      server!.once("error", reject);
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${(address as AddressInfo).port}`;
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
    if (server?.listening) {
      await new Promise<void>((resolve, reject) => {
        server!.close((error) => error ? reject(error) : resolve());
      });
    }
    restoreDatabaseEnvironment(previous);
  }
});
