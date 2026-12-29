import assert from "node:assert/strict";
import test from "node:test";
import { fetchPublicSource, validatePublicSourceUrl } from "./source-acquisition";

const policy = { allowedHosts: ["public.example"], userAgent: "SOLVEX-Provenance/1.0", maxBytes: 8 };

test("allows an allowlisted public HTTPS host", async () => {
  const url = await validatePublicSourceUrl("https://public.example/path", policy, async () => [{ address: "93.184.216.34", family: 4 }]);
  assert.equal(url.hostname, "public.example");
});

test("rejects non-HTTPS, credentials, non-allowlisted hosts, and private DNS answers", async () => {
  await assert.rejects(validatePublicSourceUrl("http://public.example", policy, async () => [{ address: "93.184.216.34", family: 4 }]), /SOURCE_URL_NOT_ALLOWED/);
  await assert.rejects(validatePublicSourceUrl("https://user:pass@public.example", policy, async () => [{ address: "93.184.216.34", family: 4 }]), /SOURCE_URL_NOT_ALLOWED/);
  await assert.rejects(validatePublicSourceUrl("https://other.example", policy, async () => [{ address: "93.184.216.34", family: 4 }]), /SOURCE_URL_NOT_ALLOWED/);
  await assert.rejects(validatePublicSourceUrl("https://public.example", policy, async () => [{ address: "127.0.0.1", family: 4 }]), /SOURCE_HOST_RESOLVES_TO_NON_PUBLIC_ADDRESS/);
});

test("revalidates redirect targets before fetching them", async () => {
  let calls = 0;
  const fetcher = async () => {
    calls++;
    return new Response(null, { status: 302, headers: { location: "http://127.0.0.1/private" } });
  };
  await assert.rejects(fetchPublicSource("https://public.example/start", policy, {
    resolve: async () => [{ address: "93.184.216.34", family: 4 }],
    fetcher: fetcher as any,
  }), /SOURCE_URL_NOT_ALLOWED/);
  assert.equal(calls, 1);
});

test("enforces response byte limits and produces a content digest", async () => {
  const oversized = async () => new Response("123456789", { status: 200 });
  await assert.rejects(fetchPublicSource("https://public.example/data", policy, {
    resolve: async () => [{ address: "93.184.216.34", family: 4 }],
    fetcher: oversized as any,
  }), /SOURCE_RESPONSE_TOO_LARGE/);
  const small = async () => new Response("hello", { status: 200, headers: { "content-type": "text/plain" } });
  const result = await fetchPublicSource("https://public.example/data", policy, {
    resolve: async () => [{ address: "93.184.216.34", family: 4 }],
    fetcher: small as any,
  });
  assert.equal(result.body.byteLength, 5);
  assert.equal(result.sha256.length, 64);
});
