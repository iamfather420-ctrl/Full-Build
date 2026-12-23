import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { afterEach, test } from "node:test";
import {
  createS3EnterpriseArtifactStore,
  EnterpriseArtifactStoreUnavailable,
} from "./artifact-store";
import { persistEnterpriseJobArtifact } from "./artifact-persistence";
import { serializeEnterpriseWorkerDispatchClaims, verifyEnterpriseWorkerDispatch, type EnterpriseWorkerDispatchClaims } from "./worker-boundary";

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

test("problem-object reads reject cross-tenant, cross-problem, and traversal keys before network access", async () => {
  configure();
  let fetchCount = 0;
  globalThis.fetch = (async () => { fetchCount += 1; return new Response(null, { status: 404 }); }) as typeof fetch;
  const store = createS3EnterpriseArtifactStore();
  const tenantId = "tenant-a";
  const problemId = "123e4567-e89b-42d3-a456-426614174000";
  const attachmentId = "223e4567-e89b-42d3-a456-426614174000";
  const tenantPrefix = `tenant-${createHash("sha256").update(tenantId).digest("hex").slice(0, 32)}`;
  const objectKey = `${tenantPrefix}/problems/${problemId}/supporting-documents/${attachmentId}/original`;
  const input = { tenantId, problemId, attachmentId, kind: "original" as const, objectKey, expectedSha256: "a".repeat(64) };
  await assert.rejects(() => store.getProblemObject({ ...input, tenantId: "tenant-b" }), /key or digest is invalid/);
  await assert.rejects(() => store.getProblemObject({ ...input, problemId: "323e4567-e89b-42d3-a456-426614174000" }), /key or digest is invalid/);
  await assert.rejects(() => store.getProblemObject({ ...input, objectKey: `${objectKey}/../other` }), /key or digest is invalid/);
  assert.equal(fetchCount, 0);
});


async function verifiedDispatchForArtifact(source: Buffer) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const now = 1_800_000_000_000;
  const claims: EnterpriseWorkerDispatchClaims = {
    v: 1,
    iss: "https://dispatch.solvex.example",
    aud: "solvex-enterprise-worker",
    sub: "worker-artifact-test",
    scope: "enterprise:job:execute",
    tenant_id: "tenant-artifact-test",
    job_id: "123e4567-e89b-42d3-a456-426614174000",
    worker_id: "worker-artifact-test",
    worker_profile: `ghcr.io/solvex/enterprise-worker@sha256:${"a".repeat(64)}`,
    execution_profile: "TENANT_ISOLATED_NO_SIDE_EFFECTS_V1",
    sandbox_policy_sha256: "c".repeat(64),
    source_sha256: createHash("sha256").update(source).digest("hex"),
    nonce: "n".repeat(48),
    iat: Math.floor(now / 1000),
    exp: Math.floor(now / 1000) + 120,
    kid: "dispatch-test-key",
  };
  const payload = Buffer.from(serializeEnterpriseWorkerDispatchClaims(claims));
  const token = `${payload.toString("base64url")}.${sign(null, payload, privateKey).toString("base64url")}`;
  return verifyEnterpriseWorkerDispatch(token, {
    issuer: claims.iss,
    audience: claims.aud,
    publicKeys: {
      "dispatch-test-key": publicKey.export({ type: "spki", format: "pem" }).toString(),
    },
    allowedWorkerProfiles: [claims.worker_profile],
    sandboxPolicySha256: claims.sandbox_policy_sha256,
    now: () => now,
    replayStore: { async consume() { return true; } },
  });
}

test("enterprise artifact persistence binds stored bytes and metadata to the signed tenant/job/worker/source", async () => {
  const source = Buffer.from("signed enterprise source artifact");
  const dispatch = await verifiedDispatchForArtifact(source);
  const expectedPrefix = `tenant-${createHash("sha256").update("tenant-artifact-test").digest("hex").slice(0, 32)}/jobs/123e4567-e89b-42d3-a456-426614174000/artifacts/`;
  let putCount = 0;
  let committed: { tenantId: string; workerId: string; sourceSha256: string; objectKey: string } | undefined;
  const stored = {
    objectKey: `${expectedPrefix}immutable-object`,
    storageProfile: "private-test-v1",
    artifactSha256: createHash("sha256").update(source).digest("hex"),
    contentType: "application/json" as const,
    sizeBytes: source.length,
  };
  const result = await persistEnterpriseJobArtifact({
    dispatch,
    content: source,
    contentType: "application/json",
    store: {
      async put(input) {
        putCount += 1;
        assert.equal(input.tenantId, "tenant-artifact-test");
        assert.equal(input.jobId, "123e4567-e89b-42d3-a456-426614174000");
        assert.deepEqual(Buffer.from(input.content), source);
        return stored;
      },
    },
    async persistMetadata(metadata) {
      committed = metadata;
      return true;
    },
  });
  assert.equal(putCount, 1);
  assert.deepEqual(result, stored);
  assert.equal(committed?.tenantId, "tenant-artifact-test");
  assert.equal(committed?.workerId, "worker-artifact-test");
  assert.equal(committed?.sourceSha256, stored.artifactSha256);
  assert.equal(committed?.objectKey, stored.objectKey);
});

test("enterprise artifact persistence refuses digest mismatch before upload and fails if metadata commit is absent", async () => {
  const source = Buffer.from("original signed source");
  const dispatch = await verifiedDispatchForArtifact(source);
  let putCount = 0;
  await assert.rejects(() => persistEnterpriseJobArtifact({
    dispatch,
    content: Buffer.from("different source"),
    contentType: "text/plain",
    store: {
      async put() {
        putCount += 1;
        throw new Error("must not upload");
      },
    },
    async persistMetadata() { return true; },
  }), /does not match the signed worker dispatch/);
  assert.equal(putCount, 0);

  await assert.rejects(() => persistEnterpriseJobArtifact({
    dispatch,
    content: source,
    contentType: "text/plain",
    store: {
      async put() {
        return {
          objectKey: `tenant-${createHash("sha256").update("tenant-artifact-test").digest("hex").slice(0, 32)}/jobs/123e4567-e89b-42d3-a456-426614174000/artifacts/object`,
          storageProfile: "private-test-v1",
          artifactSha256: createHash("sha256").update(source).digest("hex"),
          contentType: "text/plain",
          sizeBytes: source.length,
        };
      },
    },
    async persistMetadata() { return false; },
  }), /metadata was not committed/);
});
