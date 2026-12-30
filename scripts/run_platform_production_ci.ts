import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { platformTargetsForRunner, type PlatformRunner } from "../src/enterprise/platform-production-catalog.js";
import { runPlatformProductionLifecycle } from "../src/enterprise/platform-production-lifecycle.js";

function runnerFromEnv(): PlatformRunner {
  const raw = (process.env.SOLVEX_PLATFORM_RUNNER ?? "").trim();
  if (raw === "windows" || raw === "macos" || raw === "ubuntu") return raw;
  if (process.platform === "win32") return "windows";
  if (process.platform === "darwin") return "macos";
  return "ubuntu";
}

const runner = runnerFromEnv();
const runId = process.env.GITHUB_RUN_ID ?? "";
const outDir = process.env.SOLVEX_PLATFORM_EVIDENCE_DIR ?? "artifacts/platform-production";
await mkdir(outDir, { recursive: true });

const records = [];
let failed = 0;
for (const target of platformTargetsForRunner(runner)) {
  const started = Date.now();
  const result = await runPlatformProductionLifecycle({
    tenantId: "ci-tenant",
    jobId: "123e4567-e89b-42d3-a456-426614174000",
    sourceSha256: "a".repeat(64),
    kind: target.kind,
    target: target.target,
    format: target.format,
    displayName: target.label,
    version: "1.0.0",
    verification: { status: "VERIFIED", contract: "PROBLEM_SOLUTION_VARIABLES" },
    solution: { solutionId: `CI-${target.id}`, recommendation: `Produce a real ${target.label} artifact.` },
    variables: { title: target.label, description: `CI demonstration build for ${target.id}` },
  });
  if (result.status !== "COMPLETED") {
    failed += 1;
    records.push({
      targetId: target.id,
      status: "NOT_DEMONSTRATED",
      gap: result.reason,
      durationMs: Date.now() - started,
    });
    console.error(`${target.id} NOT_DEMONSTRATED ${result.reason}`);
    continue;
  }
  const demonstrated = result.verification.verdict === "PASSED" && Boolean(runId);
  if (!demonstrated) failed += 1;
  const artifactPath = join(outDir, result.artifactName);
  await writeFile(artifactPath, result.bytes);
  records.push({
    targetId: target.id,
    status: demonstrated ? "DEMONSTRATED" : "NOT_DEMONSTRATED",
    artifactName: result.artifactName,
    artifactSha256: result.artifactSha256,
    runId: runId || undefined,
    testRunId: runId || undefined,
    verificationVerdict: result.verification.verdict,
    publishable: result.publishable,
    checks: result.verification.checks,
    findings: result.verification.findings,
    gap: demonstrated ? undefined : (runId ? `Independent verification verdict ${result.verification.verdict}` : "GITHUB_RUN_ID missing; local run is not CI demonstration evidence"),
    durationMs: Date.now() - started,
  });
  console.log(`${target.id} ${result.verification.verdict} ${result.artifactSha256}`);
}

const report = {
  schema: "SOLVEX_PLATFORM_PRODUCTION_CI_EVIDENCE_V1",
  runner,
  runId: runId || null,
  records,
};
await writeFile(join(outDir, `evidence-${runner}.json`), JSON.stringify(report, null, 2));
if (failed) {
  console.error(`Platform production CI finished with ${failed} undemonstrated or failed target(s).`);
  process.exit(1);
}
