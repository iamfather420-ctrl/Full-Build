import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { afterEach, test } from "node:test";
import {
  createS3EnterpriseArtifactStore,
  EnterpriseArtifactStoreUnavailable,
} from "./artifact-store";

const names = [
  "SOLVEX_ENTERPRISE_ARTIFACT_S3_ENDPOINT",
  "SOLVEX_ENTERPRISE_ARTIFACT_S3_BUCKET",
  "SOLVEX_ENTERPRISE_ARTIFACT_S3_REGION",
  "SOLVEX_ENTERPRISE_ARTIFACT_S3_ACCESS_KEY_ID",
  "SOLVEX_ENTERPRISE_ARTIFACT_S3_SECRET_ACCESS_KEY",
  "SOLVEX_ENTERPRISE_ARTIFACT_STORAGE_PROFILE",
] as const;
const previous = new Map(names.map(name => [name, process.env[name]]));
const originalFetch = globalThis.fetch;

afterEach(() => {
  for (const name of names) {
    const value = previous.get(name);
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  globalThis.fetch = originalFetch;
});

function configure() {
  process.env.SOLVEX_ENTERPRISE_ARTIFACT_S3_ENDPOINT = "https://objects.example.test";
  process.env.SOLVEX_ENTERPRISE_ARTIFACT_S3_BUCKET = "solvex-enterprise-private";
  process.env.SOLVEX_ENTERPRISE_ARTIFACT_S3_REGION = "us-east-2";
  process.env.SOLVEX_ENTERPRISE_ARTIFACT_S3_ACCESS_KEY_ID = "test-access";
  process.env.SOLVEX_ENTERPRISE_ARTIFACT_S3_SECRET_ACCESS_KEY = "test-secret";
  process.env.SOLVEX_ENTERPRISE_ARTIFACT_STORAGE_PROFILE = "test-private-v1";
}

test("artifact storage fails closed when no bucket credentials are configured", () => {
  for (const name of names) delete process.env[name];
  assert.throws(() => createS3EnterpriseArtifactStore(), EnterpriseArtifactStoreUnavailable);
});

test("artifact upload and download are tenant-prefixed and SHA-256 checked", async () => {
  configure();
  const object = Buffer.from("enterprise source artifact");
  let stored: Buffer | undefined;
  let requestedUrl = "";
  let putAuthorization = "";
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    requestedUrl = String(input);
    if (init?.method === "PUT") {
      putAuthorization = String((init.headers as Record<string, string>).Authorization);
      stored = Buffer.from(init.body as Uint8Array);
      return new Response(null, { status: 200 });
    }
    return new Response(stored, { status: 200 });
  }) as typeof fetch;

  const store = createS3EnterpriseArtifactStore();
  const result = await store.put({
    tenantId: "tenant-a",
    jobId: "123e4567-e89b-42d3-a456-426614174000",
    content: object,
    contentType: "text/plain",
  });
  assert.equal(result.artifactSha256, createHash("sha256").update(object).digest("hex"));
  assert.match(result.objectKey, /^tenant-[a-f0-9]{32}\/jobs\/123e4567-e89b-42d3-a456-426614174000\/artifacts\//);
  assert.match(requestedUrl, /^https:\/\/objects\.example\.test\/solvex-enterprise-private\//);
  assert.match(putAuthorization, /^AWS4-HMAC-SHA256 Credential=test-access\//);

  const recovered = await store.get({
    tenantId: "tenant-a",
    objectKey: result.objectKey,
    expectedSha256: result.artifactSha256,
  });
  assert.deepEqual(recovered, object);
  await assert.rejects(() => store.get({
    tenantId: "tenant-b",
    objectKey: result.objectKey,
    expectedSha256: result.artifactSha256,
  }), /authenticated tenant namespace/);
  await assert.rejects(() => store.get({
    tenantId: "tenant-a",
    objectKey: result.objectKey,
    expectedSha256: "0".repeat(64),
  }), /integrity check failed/);
});
