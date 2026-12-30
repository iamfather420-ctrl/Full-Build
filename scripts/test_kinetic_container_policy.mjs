import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const dockerfile = readFileSync(join(repoRoot, "Dockerfile.kinetic"), "utf8");
const dockerignore = readFileSync(join(repoRoot, ".dockerignore"), "utf8");
const requirements = readFileSync(join(repoRoot, "requirements-voice.txt"), "utf8");

test("Dockerfile.kinetic keeps the committed Bun lockfile and installs with --frozen-lockfile", () => {
  assert.doesNotMatch(dockerfile, /rm\s+-f\s+bun\.lock/);
  assert.match(dockerfile, /bun install --frozen-lockfile/);
  assert.doesNotMatch(dockerfile, /bun install(?! --frozen-lockfile)/);
});

test("Dockerfile.kinetic pins supertonic by exact version and hash-verified requirements", () => {
  assert.doesNotMatch(dockerfile, /pip install[^\n]*\bsupertonic\b(?!==)/);
  assert.match(dockerfile, /--require-hashes/);
  assert.match(dockerfile, /requirements-voice\.txt/);
  assert.match(requirements, /^supertonic==1\.3\.1 \\$/m);
  assert.match(requirements, /--hash=sha256:0079c9d4166008b8a6eeae95f20c092148786b7232192dd3dd9f358960c6c077/);
  for (const line of requirements.split("\n")) {
    if (!line.trim() || line.trim().startsWith("#") || line.trim().startsWith("--hash=")) continue;
    assert.match(line, /^[A-Za-z0-9_.-]+==[^=\s]+ \\$/);
  }
});

test("Dockerfile.kinetic pins base images by digest and runs as a non-root user", () => {
  const fromLines = dockerfile.split("\n").filter((line) => line.startsWith("FROM ") || line.startsWith("COPY --from="));
  assert.ok(fromLines.length >= 2);
  for (const line of fromLines) {
    assert.match(line, /@sha256:[a-f0-9]{64}/);
  }
  assert.match(dockerfile, /^USER node$/m);
  assert.doesNotMatch(dockerfile, /^USER root$/m);
  assert.match(dockerfile, /RUN chown node:node \/app/);
  assert.ok(
    dockerfile.indexOf("RUN chown node:node /app") < dockerfile.indexOf("USER node"),
    "the workdir must be owned by node before the image drops privileges",
  );
});

test(".dockerignore excludes git metadata and training corpora from the production image", () => {
  for (const entry of [".git", ".git/", "training/", "training"]) {
    if (entry === ".git" || entry === "training") continue;
    assert.match(dockerignore, new RegExp(`^${entry.replace(".", "\\.")}$`, "m"));
  }
  assert.match(dockerignore, /^\.git\/?$/m);
  assert.match(dockerignore, /^training\/?$/m);
});
