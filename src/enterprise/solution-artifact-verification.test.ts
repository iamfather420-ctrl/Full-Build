import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  assertEnterpriseSourceArtifactMatches,
  EnterpriseSolutionJobConflict,
} from "./solution-jobs";

const source = Buffer.from("export function solve(input: number) { return input * 2; }");
const digest = createHash("sha256").update(source).digest("hex");

test("independent verifier input requires exact solution bytes matching source and artifact digests", () => {
  assert.equal(assertEnterpriseSourceArtifactMatches(source, {
    sourceSha256: digest,
    artifactSha256: digest,
    sizeBytes: source.length,
  }), digest);
});

test("rejects changed solution bytes even when metadata still describes the original", () => {
  const altered = Buffer.from("export function solve(input: number) { return input * 3; }");
  assert.throws(() => assertEnterpriseSourceArtifactMatches(altered, {
    sourceSha256: digest,
    artifactSha256: digest,
    sizeBytes: source.length,
  }), EnterpriseSolutionJobConflict);
});

test("rejects artifact digest that differs from the job source digest", () => {
  assert.throws(() => assertEnterpriseSourceArtifactMatches(source, {
    sourceSha256: digest,
    artifactSha256: "a".repeat(64),
    sizeBytes: source.length,
  }), EnterpriseSolutionJobConflict);
});

test("rejects truncated or oversized bytes despite a valid digest claim", () => {
  assert.throws(() => assertEnterpriseSourceArtifactMatches(source.subarray(0, 5), {
    sourceSha256: digest,
    artifactSha256: digest,
    sizeBytes: source.length,
  }), EnterpriseSolutionJobConflict);
  assert.throws(() => assertEnterpriseSourceArtifactMatches(source, {
    sourceSha256: digest,
    artifactSha256: digest,
    sizeBytes: source.length + 1,
  }), EnterpriseSolutionJobConflict);
});
