import assert from "node:assert/strict";
import test from "node:test";
import { browserFacingLocation, trustedPublicOrigin } from "./publicOrigin.js";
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

test("browser redirects never keep the Render hostname", () => {
  assert.equal(
    browserFacingLocation("https://solvex-kinetic-120-clone.onrender.com/workspace"),
    "/workspace",
  );
  assert.equal(
    browserFacingLocation("https://solvex-kinetic-120-clone.onrender.com/api/callback?code=not-a-real-code"),
    "/api/callback?code=not-a-real-code",
  );
  assert.equal(browserFacingLocation("/solve"), "/solve");
  assert.equal(browserFacingLocation("https://uarefake.com/workspace"), "/workspace");
  const neon = "https://ep-mute-block-axvy7jjd.neonauth.c-4.us-east-2.aws.neon.tech/neondb/auth/oauth2/authorize?client_id=public";
  assert.equal(browserFacingLocation(neon), neon);
  assert.equal(browserFacingLocation("https://attacker.example/workspace"), null);
  assert.equal(browserFacingLocation("//solvex-kinetic-120-clone.onrender.com/workspace"), null);
  assert.equal(browserFacingLocation("http://uarefake.com/workspace"), null);
});

test("public OIDC origin ignores the Render host", () => {
  assert.equal(trustedPublicOrigin({
    host: "solvex-kinetic-120-clone.onrender.com",
    "x-forwarded-host": "solvex-kinetic-120-clone.onrender.com",
  }), "https://uarefake.com");
  assert.equal(trustedPublicOrigin({
    host: "solvex-kinetic-120-clone.onrender.com",
    "x-forwarded-host": "uarefake.com",
  }), "https://uarefake.com");
  assert.equal(trustedPublicOrigin({
    host: "uarefake.com",
    "x-forwarded-host": "attacker.example",
  }), "https://uarefake.com");
});

test("an upstream Render redirect is rewritten before it reaches the browser", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(null, {
    status: 302,
    headers: {
      location: "https://solvex-kinetic-120-clone.onrender.com/workspace",
      "set-cookie": "sid=abc; HttpOnly; Secure; SameSite=Lax; Path=/",
    },
  })) as typeof fetch;
  try {
    const { proxyKineticRequest } = await import("./kineticProxy.js");
    const req = {
      method: "GET",
      url: "/api/callback?code=not-a-real-code",
      headers: { host: "uarefake.com" },
    } as unknown as import("express").Request;
    let status = 0;
    const headers = new Map<string, string | string[]>();
    const res = {
      headersSent: false,
      setHeader: (name: string, value: string | string[]) => headers.set(name.toLowerCase(), value),
      status: (value: number) => { status = value; return res; },
      json: () => res,
      end: () => res,
    } as unknown as import("express").Response;
    process.env.SOLVEX_KINETIC_URL = "https://solvex-kinetic-120-clone.onrender.com";
    await proxyKineticRequest(req, res);
    assert.equal(status, 302);
    assert.equal(headers.get("location"), "/workspace");
    assert.equal(String(headers.get("set-cookie")).includes("sid=abc"), true);
    assert.equal(String(headers.get("location")).includes("onrender.com"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

