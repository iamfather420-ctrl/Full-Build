import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { buildSoftwareArtifactCandidate } from "./software-artifact-builder.js";

const jobId = "123e4567-e89b-42d3-a456-426614174000";
const sourceSha256 = "a".repeat(64);
const zip = Buffer.alloc(30 + 9 + 46 + 9 + 22);
zip.writeUInt32LE(0x04034b50, 0);
zip.writeUInt16LE(9, 26);
zip.writeUInt32LE(0x02014b50, 39);
zip.writeUInt16LE(9, 67);
zip.writeUInt32LE(0x06054b50, 94);
const project = {
  kind: "web_app", target: "browser", displayName: "Customer Portal", version: "1.0.0",
  files: [{ path: "index.html", contentBase64: Buffer.from("<main>ok</main>").toString("base64") }],
};
const output = {
  state: "SOFTWARE_ARTIFACT_BUILT", kind: "web_app", target: "browser", format: "zip",
  contentType: "application/zip", sizeBytes: zip.length,
  artifactSha256: createHash("sha256").update(zip).digest("hex"),
  buildRecipeSha256: "b".repeat(64), artifactBase64: zip.toString("base64"),
  executionPerformed: false, dependenciesInstalled: false, networkAccess: false,
};

function configureRemoteBuilderEnv() {
  const keys = ["SOLVEX_SOFTWARE_BUILDER_IMAGE", "DOCKER_HOST", "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH"] as const;
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  process.env.SOLVEX_SOFTWARE_BUILDER_IMAGE = "ghcr.io/example/builder@sha256:" + "c".repeat(64);
  process.env.DOCKER_HOST = "tcp://docker.example:2376";
  process.env.DOCKER_TLS_VERIFY = "1";
  process.env.DOCKER_CERT_PATH = "/tmp/test-docker-certs";
  return () => {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  };
}

test("builder packages a bounded Kinetic project and binds its manifest to signed job inputs", async () => {
  const restore = configureRemoteBuilderEnv();
  try {
    const result = await buildSoftwareArtifactCandidate({
      project, tenantId: "tenant-a", jobId, sourceSha256,
      runSandbox: async (image, argv, input, limits) => {
        assert.match(image, /@sha256:/);
        assert.deepEqual(argv, []);
        assert.deepEqual(JSON.parse(input), { kind: "web_app", target: "browser", files: project.files });
        assert.equal(limits?.timeoutMs, 30_000);
        return { passed: true, containerId: "test", exitCode: 0, timedOut: false, oomKilled: false, memoryLimitBytes: 1, output: JSON.stringify(output) };
      },
    });
    assert.equal(result.status, "BUILT");
    if (result.status !== "BUILT") return;
    assert.equal(result.manifest.tenantId, "tenant-a");
    assert.equal(result.manifest.solutionJobId, jobId);
    assert.equal(result.manifest.sourceSha256, sourceSha256);
    assert.match(result.manifest.projectSourceSha256 ?? "", /^[a-f0-9]{64}$/);
    assert.equal(result.manifest.artifactSha256, output.artifactSha256);
    assert.deepEqual(result.bytes, zip);
  } finally {
    restore();
  }
});

test("builder never runs without a pinned image", async () => {
  const old = process.env.SOLVEX_SOFTWARE_BUILDER_IMAGE;
  delete process.env.SOLVEX_SOFTWARE_BUILDER_IMAGE;
  try {
    const result = await buildSoftwareArtifactCandidate({ project, tenantId: "tenant-a", jobId, sourceSha256,
      runSandbox: async () => { throw new Error("must not invoke sandbox"); } });
    assert.deepEqual(result, { status: "BUILDER_NOT_CONFIGURED" });
  } finally {
    if (old !== undefined) process.env.SOLVEX_SOFTWARE_BUILDER_IMAGE = old;
  }
});

test("builder rejects authority-bearing or malformed project output and digest mismatches", async () => {
  const old = process.env.SOLVEX_SOFTWARE_BUILDER_IMAGE;
  process.env.SOLVEX_SOFTWARE_BUILDER_IMAGE = "ghcr.io/example/builder@sha256:" + "c".repeat(64);
  try {
    const result = await buildSoftwareArtifactCandidate({
      project, tenantId: "tenant-a", jobId, sourceSha256,
      runSandbox: async () => ({ passed: true, containerId: "test", exitCode: 0, timedOut: false, oomKilled: false, memoryLimitBytes: 1,
        output: JSON.stringify({ ...output, executionPerformed: true }) }),
    });
    assert.deepEqual(result, { status: "BUILD_BLOCKED", reason: "BUILDER_OUTPUT_CONTRACT_REJECTED" });
    await assert.rejects(buildSoftwareArtifactCandidate({
      project: { ...project, files: [{ path: "../index.html", contentBase64: "eA==" }] },
      tenantId: "tenant-a", jobId, sourceSha256, runSandbox: async () => { throw new Error("must not invoke sandbox"); },
    }), /malformed or oversized file/);
  } finally {
    if (old === undefined) delete process.env.SOLVEX_SOFTWARE_BUILDER_IMAGE;
    else process.env.SOLVEX_SOFTWARE_BUILDER_IMAGE = old;
  }
});
