/**
 * Stage 6 Docker sandbox smoke test — owner runs after provisioning the
 * Oracle Docker host + Render worker env/secret files:
 *   bunx tsx scripts/docker_sandbox_smoke.ts
 * Prints one JSON verdict. Exit 0 only on a real sandbox receipt
 * (sandbox_started=true, cgroup fields populated). Any gap prints the
 * exact blocker code and exits 1. No secret values are printed.
 */
import { createHash } from "node:crypto";
import { initializeDockerSandbox } from "../src/enterprise/docker-sandbox-config.js";
import { runStage6SandboxDetailed } from "../src/enterprise/stage6-sandbox.js";

const source = "export const solvexSmokeValidator = (record: { ok: boolean }) => record.ok === true;\n";
const sha = createHash("sha256").update(source, "utf8").digest("hex");

const config = initializeDockerSandbox();
if (!config.ready) {
  console.log(JSON.stringify({ status: "BLOCKED", blocker_code: config.blocker, missing: config.missing }));
  process.exit(1);
}
const outcome = await runStage6SandboxDetailed({
  jitArtifactSource: source, jitArtifactSha256: sha, canonicalSourceSha256: sha,
});
if (!outcome.evidence) {
  console.log(JSON.stringify({ status: "BLOCKED", blocker_code: outcome.blocker ?? "SANDBOX_EXECUTION_FAILED" }));
  process.exit(1);
}
console.log(JSON.stringify({
  status: "PASSED", sandbox_started: true,
  image_digest: outcome.evidence.imageDigest,
  input_sha256: outcome.evidence.inputSha256,
  cgroup_memory_peak_bytes: outcome.evidence.cgroupMemoryPeakBytes,
  cgroup_oom_events: outcome.evidence.cgroupOomEvents,
}));
