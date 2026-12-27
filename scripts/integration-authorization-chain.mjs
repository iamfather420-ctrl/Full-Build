#!/usr/bin/env node
/**
 * SOLVEX production authorization and guest-runner regression suite.
 *
 * This entrypoint delegates to the repository's real tests. It does not invent
 * pipeline stages, authorization objects, signatures, tenant namespaces, or
 * replay stores. Each selected test imports and exercises production modules.
 *
 * This is CI/local regression coverage only. It is NOT proof of a deployed
 * guest runner, a live remote Docker engine, or production execution.
 */
import { spawnSync } from "node:child_process";

const suites = [
  "src/enterprise/marketplace-catalog.test.ts",
  "src/enterprise/solution-jobs.test.ts",
  "src/enterprise/worker-boundary.test.ts",
  "src/enterprise/worker-dispatch-issuer.test.ts",
  "src/enterprise/guest-runner-dispatch.test.ts",
  "src/enterprise/guest-receipt-signature.test.ts",
  "src/enterprise/worker.test.ts",
  "services/guest-runner-operations.test.ts",
  "services/guest-runner-receipt.test.ts",
];

console.log("SOLVEX production authorization and guest-runner regression suite");
console.log("Executing production-module test files (no synthetic authorization model).\n");

const result = spawnSync(
  process.execPath,
  ["--import", "tsx", "--test", "--test-concurrency=1", ...suites],
  { stdio: "inherit" },
);

if (result.error) {
  console.error("Unable to launch production regression tests:", result.error.message);
  process.exit(2);
}
if (result.status !== 0) {
  console.error(`Production regression tests failed or could not complete (exit=${result.status ?? "unknown"}).`);
  process.exit(result.status ?? 2);
}

console.log("\nPASS: selected production-module regression suites completed.");
console.log("Boundary: passing tests do not establish a deployed or execution-ready production guest runner.");
