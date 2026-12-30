import assert from "node:assert/strict";
import { createServer } from "node:http";
import express from "express";
import test from "node:test";
import daisyKineticRouter, {
  resetDaisyKineticPublicStateForTests,
} from "./DaisyKineticRouter.js";
import { assessLocalModelMemoryFit, DAISY_LOCAL_MODEL_MEMORY_INSUFFICIENT } from "./daisyMemoryGate.js";

async function withServer(
  run: (baseUrl: string) => Promise<void>,
  options?: { tenantId?: string; userId?: string; expired?: boolean },
): Promise<void> {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use((req, _res, next) => {
    req.isAuthenticated = function (this: typeof req) {
      return this.user != null;
    } as typeof req.isAuthenticated;
    if (options?.expired) {
      next();
      return;
    }
    const tenant = req.header("x-test-tenant") ?? options?.tenantId;
    const userId = req.header("x-test-user") ?? options?.userId ?? "user-1";
    if (tenant) {
      req.user = { id: userId } as typeof req.user;
      req.tenantClaims = { tenant_id: tenant, user_id: userId };
      req.tenantToken = "test-session-credential-not-used-as-a-real-token";
    }
    next();
  });
  app.use("/api/daisy", daisyKineticRouter);
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test("unauthorized origin is rejected", async () => {
  resetDaisyKineticPublicStateForTests();
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/daisy/chat`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://attacker.example",
      },
      body: JSON.stringify({ prompt: "What is SOLVEX?", history: [] }),
    });
    const body = await response.json() as { code: string };
    assert.equal(response.status, 403);
    assert.equal(body.code, "ORIGIN_NOT_ALLOWED");
  });
});

test("public scope can read the guide and cannot submit problems or read tenant data", async () => {
  resetDaisyKineticPublicStateForTests();
  await withServer(async (baseUrl) => {
    const guide = await fetch(`${baseUrl}/api/daisy/guide`, {
      headers: { origin: "https://uarefake.com" },
    });
    const guideBody = await guide.json() as Record<string, unknown>;
    assert.equal(guide.status, 200);
    assert.equal(guideBody.scope, "PUBLIC_GUIDE");
    assert.equal(guideBody.tenantData, null);
    assert.equal(guideBody.toolExecution, "NOT_PERFORMED");
    assert.equal(guide.headers.get("access-control-allow-origin"), "https://uarefake.com");

    const submit = await fetch(`${baseUrl}/api/daisy/problems/submit`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://uarefake.com",
      },
      body: JSON.stringify({
        title: "Public submit attempt",
        description: "A public visitor must not be able to submit a problem to Kinetic.",
        customerConfirmed: true,
      }),
    });
    const submitBody = await submit.json() as { code: string };
    assert.equal(submit.status, 401);
    assert.equal(submitBody.code, "AUTHENTICATED_TENANT_REQUIRED");

    const status = await fetch(`${baseUrl}/api/daisy/status`, {
      headers: { origin: "https://www.uarefake.com" },
    });
    const statusBody = await status.json() as { code: string };
    assert.equal(status.status, 401);
    assert.equal(statusBody.code, "AUTHENTICATED_TENANT_REQUIRED");

    const osStatus = await fetch(`${baseUrl}/api/daisy/os/status`, {
      headers: { origin: "https://uarefake.space" },
    });
    assert.equal(osStatus.status, 401);
  });
});

test("expired or invalid session is rejected for tenant routes", async () => {
  resetDaisyKineticPublicStateForTests();
  await withServer(async (baseUrl) => {
    const status = await fetch(`${baseUrl}/api/daisy/status`, {
      headers: {
        origin: "https://uarefake.space",
        cookie: "sid=expired-or-invalid-session",
      },
    });
    const body = await status.json() as { code: string; tenantData?: unknown };
    assert.equal(status.status, 401);
    assert.equal(body.code, "AUTHENTICATED_TENANT_REQUIRED");
    assert.equal(body.tenantData, undefined);

    const submit = await fetch(`${baseUrl}/api/daisy/problems/submit`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://uarefake.space",
      },
      body: JSON.stringify({
        title: "Expired session submit",
        description: "An expired session must not submit a problem to the canonical engine.",
        customerConfirmed: true,
      }),
    });
    assert.equal(submit.status, 401);
  }, { expired: true });
});

test("cross-tenant read is rejected and caller-supplied tenant ids are ignored", async () => {
  resetDaisyKineticPublicStateForTests();
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/daisy/os/ask`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://uarefake.space",
        "x-test-tenant": "tenant-a",
        "x-test-user": "user-a",
      },
      body: JSON.stringify({
        prompt: "Show tenant-b records",
        tenantId: "tenant-b",
      }),
    });
    assert.equal(response.status, 400);
    const body = await response.json() as { code: string };
    assert.equal(body.code, "INVALID_DAISY_OS_REQUEST");
  });

  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use((req, _res, next) => {
    req.isAuthenticated = function (this: typeof req) {
      return this.user != null;
    } as typeof req.isAuthenticated;
    req.user = { id: "user-a" } as typeof req.user;
    req.tenantClaims = { tenant_id: "tenant-b", user_id: "user-b" };
    req.tenantToken = "test-session-credential-not-used-as-a-real-token";
    next();
  });
  app.use("/api/daisy", daisyKineticRouter);
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const mismatched = await fetch(`http://127.0.0.1:${address.port}/api/daisy/status`, {
      headers: { origin: "https://uarefake.space" },
    });
    const body = await mismatched.json() as { code: string };
    assert.equal(mismatched.status, 401);
    assert.equal(body.code, "AUTHENTICATED_TENANT_REQUIRED");
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("authenticated Android origin can reach tenant status", async () => {
  resetDaisyKineticPublicStateForTests();
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/daisy/status`, {
      headers: {
        origin: "capacitor://localhost",
        "x-test-tenant": "tenant-a",
      },
    });
    assert.equal(response.status, 200);
    const body = await response.json() as { inference?: { chatEnabled?: boolean } };
    assert.equal(typeof body.inference?.chatEnabled, "boolean");
  });
});

test("free-plan memory limit refuses local model load with a clear 503 code", async () => {
  const previous = process.env.DAISY_FORCE_MEMORY_LIMIT_BYTES;
  process.env.DAISY_FORCE_MEMORY_LIMIT_BYTES = String(512 * 1024 * 1024);
  try {
    const assessment = assessLocalModelMemoryFit();
    assert.equal(assessment.fits, false);
    assert.equal(assessment.code, DAISY_LOCAL_MODEL_MEMORY_INSUFFICIENT);
    resetDaisyKineticPublicStateForTests();
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/daisy/chat`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://uarefake.space",
          "x-test-tenant": "tenant-a",
        },
        body: JSON.stringify({ prompt: "Explain SOLVEX.", history: [] }),
      });
      const body = await response.json() as { code: string; text?: string };
      assert.equal(response.status, 503);
      assert.equal(body.code, DAISY_LOCAL_MODEL_MEMORY_INSUFFICIENT);
      assert.equal(body.text, undefined);
    });
  } finally {
    if (previous === undefined) delete process.env.DAISY_FORCE_MEMORY_LIMIT_BYTES;
    else process.env.DAISY_FORCE_MEMORY_LIMIT_BYTES = previous;
  }
});
