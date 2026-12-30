import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DaisyCanonicalVoiceProfile } from "./daisy-canonical-voice.js";

const MAX_QUEUE = 4;
const DEFAULT_IDLE_MS = 45_000;
const FREE_PLAN_IDLE_MS = 15_000;
const DEFAULT_TIMEOUT_MS = 60_000;
const FREE_PLAN_MEMORY_BYTES = 512 * 1024 * 1024;
/** Measured Supertonic 3 RSS after F4 load with one ONNX thread. */
export const DAISY_VOICE_WORKER_LOAD_BUDGET_BYTES = 500 * 1024 * 1024;
export const DAISY_VOICE_SERVER_HEADROOM_BYTES = 32 * 1024 * 1024;
export const DAISY_CANONICAL_VOICE_MEMORY_INSUFFICIENT = "DAISY_CANONICAL_VOICE_MEMORY_INSUFFICIENT";

type QueueItem = {
  payload: Record<string, unknown>;
  resolve: (audio: Buffer) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
};

type WorkerState = {
  child: ChildProcessWithoutNullStreams | null;
  ready: boolean;
  starting: Promise<void> | null;
  queue: QueueItem[];
  active: QueueItem | null;
  idleTimer: NodeJS.Timeout | null;
  buffer: Buffer;
  restarts: number;
};

const state: WorkerState = {
  child: null,
  ready: false,
  starting: null,
  queue: [],
  active: null,
  idleTimer: null,
  buffer: Buffer.alloc(0),
  restarts: 0,
};

function pythonBinary(): string {
  return process.env.DAISY_VOICE_PYTHON?.trim() || "python3";
}

function workerScript(): string {
  return process.env.DAISY_VOICE_WORKER_SCRIPT?.trim() ||
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../scripts/daisy_canonical_voice_worker.py");
}

function idleMs(): number {
  if (process.env.DAISY_VOICE_WORKER_IDLE_MS !== undefined) {
    const value = Number(process.env.DAISY_VOICE_WORKER_IDLE_MS);
    return Number.isFinite(value) && value >= 0 ? value : DEFAULT_IDLE_MS;
  }
  const forced = Number(process.env.DAISY_FORCE_MEMORY_LIMIT_BYTES ?? process.env.SOLVEX_MEMORY_LIMIT_BYTES ?? "");
  if (Number.isFinite(forced) && forced > 0 && forced <= FREE_PLAN_MEMORY_BYTES) return FREE_PLAN_IDLE_MS;
  return DEFAULT_IDLE_MS;
}

function timeoutMs(): number {
  const value = Number(process.env.DAISY_VOICE_SYNTH_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_TIMEOUT_MS;
}

function parsePositiveInt(raw: string | undefined): number | null {
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.floor(value);
}

function readCgroupLimitBytes(): number | null {
  for (const file of ["/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"]) {
    try {
      const raw = readFileSync(file, "utf8").trim();
      if (!raw || raw === "max") continue;
      const value = Number(raw);
      if (Number.isFinite(value) && value > 0 && value < 1 << 50) return Math.floor(value);
    } catch {
      // Continue to the next source.
    }
  }
  return null;
}

export function readDaisyVoiceMemoryLimitBytes(env: NodeJS.ProcessEnv = process.env): number {
  const forced = parsePositiveInt(env.DAISY_FORCE_MEMORY_LIMIT_BYTES);
  if (forced) return forced;
  const configured = parsePositiveInt(env.SOLVEX_MEMORY_LIMIT_BYTES);
  if (configured) return configured;
  const cgroup = readCgroupLimitBytes();
  if (cgroup) return cgroup;
  // Render sets RENDER=true. The owner kept the free 512 MB plan.
  if (env.RENDER === "true" || env.RENDER_SERVICE_ID) return FREE_PLAN_MEMORY_BYTES;
  return os.totalmem();
}

export function assessCanonicalVoiceMemoryFit(
  env: NodeJS.ProcessEnv = process.env,
  rssBytes: number = process.memoryUsage().rss,
): { fits: boolean; limitBytes: number; availableBytes: number; requiredBytes: number } {
  const limitBytes = readDaisyVoiceMemoryLimitBytes(env);
  const requiredBytes = DAISY_VOICE_WORKER_LOAD_BUDGET_BYTES + DAISY_VOICE_SERVER_HEADROOM_BYTES;
  const availableBytes = Math.max(0, limitBytes - rssBytes);
  const fits = availableBytes >= requiredBytes && limitBytes >= requiredBytes + rssBytes;
  return { fits, limitBytes, availableBytes, requiredBytes };
}

export function canonicalVoiceMemoryBlock(): Error | null {
  const assessment = assessCanonicalVoiceMemoryFit();
  if (assessment.fits) return null;
  return new Error(
    `${DAISY_CANONICAL_VOICE_MEMORY_INSUFFICIENT}: Supertonic 3 F4 needs about ${Math.round(DAISY_VOICE_WORKER_LOAD_BUDGET_BYTES / (1024 * 1024))} MB beside the Kinetic process, and this ${Math.round(assessment.limitBytes / (1024 * 1024))} MB limit cannot spare it.`,
  );
}

function clearIdleTimer(): void {
  if (state.idleTimer) {
    clearTimeout(state.idleTimer);
    state.idleTimer = null;
  }
}

function scheduleIdleShutdown(): void {
  clearIdleTimer();
  const wait = idleMs();
  if (wait === 0) return;
  state.idleTimer = setTimeout(() => {
    if (state.active || state.queue.length > 0) return;
    shutdownDaisyVoiceWorker();
  }, wait);
  state.idleTimer.unref?.();
}

function failAll(error: Error): void {
  if (state.active) {
    clearTimeout(state.active.timer);
    state.active.reject(error);
    state.active = null;
  }
  while (state.queue.length > 0) {
    const item = state.queue.shift();
    if (!item) break;
    clearTimeout(item.timer);
    item.reject(error);
  }
}

function encodeRequest(payload: Record<string, unknown>): Buffer {
  const json = Buffer.from(JSON.stringify(payload), "utf8");
  const header = Buffer.alloc(4);
  header.writeUInt32BE(json.length, 0);
  return Buffer.concat([header, json]);
}

function consumeFrames(): void {
  while (state.buffer.length >= 5) {
    const status = state.buffer[0];
    const length = state.buffer.readUInt32BE(1);
    if (state.buffer.length < 5 + length) return;
    const payload = state.buffer.subarray(5, 5 + length);
    state.buffer = state.buffer.subarray(5 + length);
    if (!state.ready) {
      if (status === 0 && payload.toString("utf8") === "READY") {
        state.ready = true;
        pump();
      } else {
        const message = payload.toString("utf8") || "DAISY_CANONICAL_VOICE_UNAVAILABLE";
        failAll(new Error(message));
        shutdownDaisyVoiceWorker();
      }
      continue;
    }
    const current = state.active;
    if (!current) continue;
    clearTimeout(current.timer);
    state.active = null;
    if (status !== 0) {
      current.reject(new Error(payload.toString("utf8") || "DAISY_CANONICAL_VOICE_UNAVAILABLE"));
    } else if (payload.length < 44 || payload.subarray(0, 4).toString("ascii") !== "RIFF") {
      current.reject(new Error("DAISY_CANONICAL_VOICE_INVALID_AUDIO"));
    } else {
      current.resolve(Buffer.from(payload));
    }
    pump();
  }
}

function attach(child: ChildProcessWithoutNullStreams): void {
  child.stdout.on("data", (chunk) => {
    if (state.child !== child) return;
    state.buffer = Buffer.concat([state.buffer, Buffer.from(chunk)]);
    consumeFrames();
  });
  child.stderr.on("data", () => {
    // Worker diagnostics stay off the audio path. Failures surface as frames or exit.
  });
  child.on("error", (error) => {
    if (state.child !== child) return;
    failAll(error instanceof Error ? error : new Error("DAISY_CANONICAL_VOICE_UNAVAILABLE"));
    state.child = null;
    state.ready = false;
    state.starting = null;
  });
  child.on("close", () => {
    if (state.child !== child) return;
    const hadWork = Boolean(state.active || state.queue.length > 0 || state.starting);
    state.child = null;
    state.ready = false;
    state.starting = null;
    state.buffer = Buffer.alloc(0);
    if (hadWork) {
      state.restarts += 1;
      failAll(new Error("DAISY_CANONICAL_VOICE_UNAVAILABLE"));
    }
  });
}

async function ensureWorker(): Promise<void> {
  if (state.child && state.ready) return;
  if (state.starting) return state.starting;
  state.starting = new Promise<void>((resolve, reject) => {
    const child = spawn(pythonBinary(), [workerScript()], {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        OMP_NUM_THREADS: process.env.OMP_NUM_THREADS ?? "1",
        ORT_NUM_THREADS: process.env.ORT_NUM_THREADS ?? "1",
        OPENBLAS_NUM_THREADS: process.env.OPENBLAS_NUM_THREADS ?? "1",
      },
    });
    state.child = child;
    state.ready = false;
    state.buffer = Buffer.alloc(0);
    attach(child);
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("DAISY_CANONICAL_VOICE_TIMEOUT"));
    }, timeoutMs());
    const checkReady = setInterval(() => {
      if (state.ready) {
        clearTimeout(timer);
        clearInterval(checkReady);
        resolve();
      } else if (!state.child) {
        clearTimeout(timer);
        clearInterval(checkReady);
        reject(new Error("DAISY_CANONICAL_VOICE_UNAVAILABLE"));
      }
    }, 15);
    checkReady.unref?.();
  }).finally(() => {
    state.starting = null;
  });
  return state.starting;
}

function pump(): void {
  if (!state.child || !state.ready || state.active || state.queue.length === 0) {
    if (!state.active && state.queue.length === 0 && state.child) scheduleIdleShutdown();
    return;
  }
  clearIdleTimer();
  const next = state.queue.shift();
  if (!next) return;
  state.active = next;
  try {
    state.child.stdin.write(encodeRequest(next.payload));
  } catch (error) {
    clearTimeout(next.timer);
    state.active = null;
    next.reject(error instanceof Error ? error : new Error("DAISY_CANONICAL_VOICE_UNAVAILABLE"));
    pump();
  }
}

export function daisyVoiceWorkerSnapshot(): {
  running: boolean;
  ready: boolean;
  queued: number;
  pid: number | null;
  restarts: number;
} {
  return {
    running: Boolean(state.child),
    ready: state.ready,
    queued: state.queue.length + (state.active ? 1 : 0),
    pid: state.child?.pid ?? null,
    restarts: state.restarts,
  };
}

export function shutdownDaisyVoiceWorker(): void {
  clearIdleTimer();
  const child = state.child;
  state.child = null;
  state.ready = false;
  state.starting = null;
  state.buffer = Buffer.alloc(0);
  failAll(new Error("DAISY_CANONICAL_VOICE_UNAVAILABLE"));
  if (child && !child.killed) {
    child.stdin.end();
    child.kill("SIGTERM");
    setTimeout(() => {
      if (!child.killed) child.kill("SIGKILL");
    }, 250).unref?.();
  }
}

export async function synthesizeWithWarmWorker(
  text: string,
  profile: DaisyCanonicalVoiceProfile,
): Promise<Buffer> {
  const memoryBlock = canonicalVoiceMemoryBlock();
  if (memoryBlock) throw memoryBlock;
  if (state.queue.length + (state.active ? 1 : 0) >= MAX_QUEUE) {
    throw new Error("DAISY_CANONICAL_VOICE_QUEUE_FULL");
  }
  await ensureWorker();
  return await new Promise<Buffer>((resolve, reject) => {
    const item: QueueItem = {
      payload: {
        text,
        voiceId: profile.voiceId,
        language: profile.language,
        speed: profile.speed,
        totalSteps: profile.totalSteps,
      },
      resolve,
      reject,
      timer: setTimeout(() => {
        if (state.active === item) {
          state.active = null;
          state.child?.kill("SIGKILL");
        } else {
          state.queue = state.queue.filter((queued) => queued !== item);
        }
        reject(new Error("DAISY_CANONICAL_VOICE_TIMEOUT"));
        pump();
      }, timeoutMs()),
    };
    state.queue.push(item);
    pump();
  });
}

export function splitDaisySpeechSentences(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const parts = trimmed.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [trimmed];
  return parts.map((part) => part.trim()).filter(Boolean);
}
