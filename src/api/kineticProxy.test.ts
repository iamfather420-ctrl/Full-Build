import assert from "node:assert/strict";
import test from "node:test";
import { resolveKineticBaseUrl } from "./kineticProxy.js";

test("accepts only the configured first-party Render Kinetic host", () => {
  const resolved = resolveKineticBaseUrl({
    SOLVEX_KINETIC_URL: "https://solvex-kinetic-120-clone.onrender.com",
  });
  assert.equal(resolved?.origin, "https://solvex-kinetic-120-clone.onrender.com");
});

test("rejects untrusted or malformed upstream URLs", () => {
  for (const value of [
    "",
    "http://solvex-kinetic-120-clone.onrender.com",
    "https://attacker.example",
    "https://user:pass@solvex-kinetic-120-clone.onrender.com",
    "https://solvex-kinetic-120-clone.onrender.com/other",
    "https://solvex-kinetic-120-clone.onrender.com/?override=1",
  ]) {
    assert.equal(resolveKineticBaseUrl({ SOLVEX_KINETIC_URL: value }), null, value);
  }
});


test("rejects caller-controlled forwarded host and preserves routed host", async () => {
  const originalFetch = globalThis.fetch;
  let captured: Request | undefined;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    captured = new Request(input, init);
    return new Response(JSON.stringify({ state: "AUTHORIZATION_REQUIRED" }), {
      status: 401, headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  try {
    const { proxyKineticRequest } = await import("./kineticProxy.js");
    const req = {
      method: "GET", url: "/api/enterprise/session",
      headers: { host: "uarefake.com", "x-forwarded-host": "attacker.example", cookie: "sid=test" },
      ip: "203.0.113.5",
    } as unknown as import("express").Request;
    let status = 0;
    let body = "";
    const headers = new Map<string, string>();
    const res = {
      headersSent: false,
      setHeader: (name: string, value: string) => headers.set(name.toLowerCase(), value),
      status: (value: number) => { status = value; return res; },
      json: (value: unknown) => { body = JSON.stringify(value); return res; },
      end: (value?: Buffer) => { if (value) body = value.toString(); return res; },
    } as unknown as import("express").Response;
    process.env.SOLVEX_KINETIC_URL = "https://solvex-kinetic-120-clone.onrender.com";
    await proxyKineticRequest(req, res);
    assert.equal(status, 401);
    assert.equal(captured?.headers.get("x-forwarded-host"), "uarefake.com");
    assert.equal(captured?.headers.get("cookie"), "sid=test");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
