/**
 * Dedicated control-plane maintenance process.
 *
 * Runs the cross-tenant lease reaper and Stage 22 reconciliation with the
 * runtime database credential. This process is intentionally separate from
 * the isolated enterprise worker: runtime credentials must never be added
 * to the worker service.
 */
import { startJobMaintenanceLoop } from "../src/enterprise/worker.js";

if (!process.env.SOLVEX_ENTERPRISE_DATABASE_URL?.trim()) {
  throw new Error("SOLVEX_ENTERPRISE_DATABASE_URL is required for the maintenance process.");
}

const loop = startJobMaintenanceLoop();

console.log("[SOLVEX-ENTERPRISE-MAINTENANCE] started");

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    loop.stop();
    console.log("[SOLVEX-ENTERPRISE-MAINTENANCE] stopped");
    process.exit(0);
  });
}
