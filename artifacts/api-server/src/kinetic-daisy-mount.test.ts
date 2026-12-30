import assert from "node:assert/strict";
import { test } from "node:test";

process.env.KINETIC_TEST_MODE = "true";
const { app } = await import("./kinetic-server");

test("Kinetic mounts DaisyBackendRouter instead of the Vercel proxy and rejects unauthorized origins", async () => {
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const denied = await fetch(`${baseUrl}/api/daisy/status`, {
      headers: { origin: "https://attacker.example" },
    });
    const deniedBody = await denied.json() as { code: string };
    assert.equal(denied.status, 403);
    assert.equal(deniedBody.code, "ORIGIN_NOT_ALLOWED");

    const unauthenticated = await fetch(`${baseUrl}/api/daisy/status`, {
      headers: { origin: "https://uarefake.space" },
    });
    const unauthenticatedBody = await unauthenticated.json() as { code: string };
    assert.equal(unauthenticated.status, 401);
    assert.equal(unauthenticatedBody.code, "AUTHENTICATED_TENANT_REQUIRED");

    const guide = await fetch(`${baseUrl}/api/daisy/guide`, {
      headers: { origin: "https://uarefake.com" },
    });
    const guideBody = await guide.json() as { scope?: string; tenantData?: unknown };
    assert.equal(guide.status, 200);
    assert.equal(guideBody.scope, "PUBLIC_GUIDE");
    assert.equal(guideBody.tenantData, null);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});
