import assert from "node:assert/strict";
import test from "node:test";
import { missingGuestRunnerConfig } from "./guest-runner-operations.js";

test("runner config accepts guest-specific issuer/audience as fallback for enterprise names", () => {
  const missing = missingGuestRunnerConfig({
    SOLVEX_GUEST_SANDBOX_IMAGE: "registry.example/guest@sha256:" + "a".repeat(64),
    SOLVEX_GUEST_RUNNER_DATABASE_URL: "postgres://example",
    SOLVEX_GUEST_RUNNER_ISSUER: "guest-issuer",
    SOLVEX_GUEST_RUNNER_AUDIENCE: "guest-audience",
    SOLVEX_GUEST_RUNNER_PUBLIC_KEYS: "{}",
    SOLVEX_GUEST_SANDBOX_POLICY_SHA256: "b".repeat(64),
    SOLVEX_GUEST_RUNNER_ARTIFACT_S3_ENDPOINT: "https://s3.example",
    SOLVEX_GUEST_RUNNER_ARTIFACT_S3_BUCKET: "bucket",
    SOLVEX_GUEST_RUNNER_ARTIFACT_S3_REGION: "us-east-1",
    SOLVEX_GUEST_RUNNER_ARTIFACT_S3_ACCESS_KEY_ID: "key",
    SOLVEX_GUEST_RUNNER_ARTIFACT_S3_SECRET_ACCESS_KEY: "secret",
    SOLVEX_GUEST_RUNNER_ARTIFACT_STORAGE_PROFILE: "readonly",
    SOLVEX_GUEST_RUNNER_RECEIPT_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\nM\n-----END PRIVATE KEY-----",
    SOLVEX_GUEST_RUNNER_RECEIPT_KEY_ID: "kid-1",
    DOCKER_HOST: "tcp://docker.example:2376",
    DOCKER_TLS_VERIFY: "1",
    DOCKER_CERT_PATH: "/certs",
    SOLVEX_GUEST_DOCKER_ENGINE_ID: "engine-1",
  } as NodeJS.ProcessEnv);
  // docker mTLS still validates cert files on disk; only assert dual-name resolution paths are not missing
  assert.ok(!missing.includes("SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER"));
  assert.ok(!missing.includes("SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE"));
  assert.ok(!missing.includes("SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS"));
  assert.ok(!missing.includes("SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256"));
  assert.ok(!missing.includes("SOLVEX_GUEST_SANDBOX_IMAGE_MUST_BE_DIGEST_PINNED"));
});

test("runner config requires digest-pinned sandbox image when image is set", () => {
  const missing = missingGuestRunnerConfig({
    SOLVEX_GUEST_SANDBOX_IMAGE: "registry.example/guest:latest",
  } as NodeJS.ProcessEnv);
  assert.ok(missing.includes("SOLVEX_GUEST_SANDBOX_IMAGE_MUST_BE_DIGEST_PINNED"));

  const ok = missingGuestRunnerConfig({
    SOLVEX_GUEST_SANDBOX_IMAGE: "registry.example/guest@sha256:" + "c".repeat(64),
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER: "iss",
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE: "aud",
    SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS: "{}",
    SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256: "d".repeat(64),
  } as NodeJS.ProcessEnv);
  assert.ok(!ok.includes("SOLVEX_GUEST_SANDBOX_IMAGE_MUST_BE_DIGEST_PINNED"));
});
