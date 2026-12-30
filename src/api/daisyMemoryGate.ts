import { readFileSync } from "node:fs";
import os from "node:os";

/** Render free plan memory. Owner decision: stay on this plan. */
export const DAISY_FREE_PLAN_MEMORY_BYTES = 512 * 1024 * 1024;

/**
 * Conservative RSS needed to load llama.cpp + SmolLM2-135M Q4_K_M beside the
 * Kinetic Node process. If the process memory ceiling cannot spare this, Daisy
 * must not attempt to load the model.
 */
export const DAISY_LOCAL_MODEL_LOAD_BUDGET_BYTES = 280 * 1024 * 1024;
export const DAISY_SERVER_HEADROOM_BYTES = 96 * 1024 * 1024;

export const DAISY_LOCAL_MODEL_MEMORY_INSUFFICIENT = "DAISY_LOCAL_MODEL_MEMORY_INSUFFICIENT";

export type DaisyMemoryAssessment = {
  fits: boolean;
  code: typeof DAISY_LOCAL_MODEL_MEMORY_INSUFFICIENT | null;
  limitBytes: number;
  availableBytes: number;
  requiredBytes: number;
  source: "env" | "cgroup" | "os";
};

function parsePositiveInt(raw: string | undefined): number | null {
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.floor(value);
}

function readCgroupLimitBytes(): number | null {
  const candidates = [
    "/sys/fs/cgroup/memory.max",
    "/sys/fs/cgroup/memory/memory.limit_in_bytes",
  ];
  for (const file of candidates) {
    try {
      const raw = readFileSync(file, "utf8").trim();
      if (!raw || raw === "max") continue;
      const value = Number(raw);
      // Ignore unbounded or host-sized cgroup values.
      if (Number.isFinite(value) && value > 0 && value < 1 << 50) return Math.floor(value);
    } catch {
      // Continue to the next source.
    }
  }
  return null;
}

export function readDaisyMemoryLimitBytes(env: NodeJS.ProcessEnv = process.env): {
  limitBytes: number;
  source: DaisyMemoryAssessment["source"];
} {
  const forced = parsePositiveInt(env.DAISY_FORCE_MEMORY_LIMIT_BYTES);
  if (forced) return { limitBytes: forced, source: "env" };
  const configured = parsePositiveInt(env.SOLVEX_MEMORY_LIMIT_BYTES);
  if (configured) return { limitBytes: configured, source: "env" };
  const cgroup = readCgroupLimitBytes();
  if (cgroup) return { limitBytes: cgroup, source: "cgroup" };
  return { limitBytes: os.totalmem(), source: "os" };
}

export function assessLocalModelMemoryFit(
  env: NodeJS.ProcessEnv = process.env,
  rssBytes: number = process.memoryUsage().rss,
): DaisyMemoryAssessment {
  const { limitBytes, source } = readDaisyMemoryLimitBytes(env);
  const requiredBytes = DAISY_LOCAL_MODEL_LOAD_BUDGET_BYTES + DAISY_SERVER_HEADROOM_BYTES;
  const availableBytes = Math.max(0, limitBytes - rssBytes);
  // Render free is 512 MB. Kinetic Node plus a lazy Supertonic worker cannot
  // also hold llama.cpp + SmolLM2 without risking OOM, so the model stays unloaded.
  const freePlanCeiling = limitBytes <= DAISY_FREE_PLAN_MEMORY_BYTES;
  const fits = !freePlanCeiling && availableBytes >= requiredBytes && limitBytes >= requiredBytes + rssBytes;
  return {
    fits,
    code: fits ? null : DAISY_LOCAL_MODEL_MEMORY_INSUFFICIENT,
    limitBytes,
    availableBytes,
    requiredBytes,
    source,
  };
}
