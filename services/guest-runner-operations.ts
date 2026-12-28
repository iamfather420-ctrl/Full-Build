import { randomUUID, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { validateGuestDockerMtls, type GuestDockerEnvironment } from "./guest-runner-docker-config.js";

export const GUEST_LIFECYCLE_STATES = [
  "QUEUED",
  "AUTHENTICATING",
  "PROVISIONING",
  "RUNNING",
  "VERIFYING",
  "COMPLETED",
  "FAILED",
  "TIMED_OUT",
  "CANCELLED",
] as const;
export type GuestLifecycleState = typeof GUEST_LIFECYCLE_STATES[number];
export type GuestDbStatus = "queued" | "running" | "succeeded" | "failed" | "blocked" | "expired";
export type LifecycleEvent = { state: GuestLifecycleState; at: string; detail?: string };

const DB_STATUS: Record<GuestLifecycleState, GuestDbStatus> = {
  QUEUED: "queued",
  AUTHENTICATING: "running",
  PROVISIONING: "running",
  RUNNING: "running",
  VERIFYING: "running",
  COMPLETED: "succeeded",
  FAILED: "failed",
  TIMED_OUT: "failed",
  CANCELLED: "blocked",
};

/** Maps the operator-facing lifecycle onto the existing guest_test_runs check constraint. */
export function dbStatusForLifecycle(state: GuestLifecycleState): GuestDbStatus {
  return DB_STATUS[state];
}

export function appendLifecycle(
  events: readonly LifecycleEvent[],
  state: GuestLifecycleState,
  at: string,
  detail?: string,
): LifecycleEvent[] {
  if (!GUEST_LIFECYCLE_STATES.includes(state)) throw new Error("GUEST_LIFECYCLE_STATE_INVALID");
  if (!Number.isFinite(Date.parse(at))) throw new Error("GUEST_LIFECYCLE_TIMESTAMP_INVALID");
  const event: LifecycleEvent = detail ? { state, at, detail } : { state, at };
  return [...events, event];
}

export function claimDecision(rowsClaimed: number): "claimed" | "duplicate_or_invalid" {
  return rowsClaimed === 1 ? "claimed" : "duplicate_or_invalid";
}

export function guestRunnerWorkerId(env: GuestDockerEnvironment = process.env): string {
  const configured = env.SOLVEX_GUEST_RUNNER_WORKER_ID?.trim() ?? "";
  if (/^[A-Za-z0-9._:-]{1,128}$/.test(configured)) return configured;
  return `guest-runner-${randomUUID()}`;
}

export function missingGuestRunnerConfig(env: GuestDockerEnvironment = process.env): string[] {
  const missing: string[] = [];
  for (const name of [
    "SOLVEX_GUEST_SANDBOX_IMAGE",
    "SOLVEX_GUEST_RUNNER_DATABASE_URL",
  ]) {
    if (!env[name]?.trim()) missing.push(name);
  }
  const sandboxImage = env.SOLVEX_GUEST_SANDBOX_IMAGE?.trim() ?? "";
  if (sandboxImage && !/^\S+@sha256:[a-f0-9]{64}$/i.test(sandboxImage)) {
    missing.push("SOLVEX_GUEST_SANDBOX_IMAGE_MUST_BE_DIGEST_PINNED");
  }
  if (!(env.SOLVEX_GUEST_RUNNER_ISSUER?.trim() || env.SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER?.trim())) {
    missing.push("SOLVEX_ENTERPRISE_WORKER_DISPATCH_ISSUER");
  }
  if (!(env.SOLVEX_GUEST_RUNNER_AUDIENCE?.trim() || env.SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE?.trim())) {
    missing.push("SOLVEX_ENTERPRISE_WORKER_DISPATCH_AUDIENCE");
  }
  if (!(env.SOLVEX_GUEST_RUNNER_PUBLIC_KEYS?.trim() || env.SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS?.trim())) {
    missing.push("SOLVEX_ENTERPRISE_WORKER_DISPATCH_PUBLIC_KEYS");
  }
  if (!(env.SOLVEX_GUEST_SANDBOX_POLICY_SHA256?.trim() || env.SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256?.trim())) {
    missing.push("SOLVEX_ENTERPRISE_SANDBOX_POLICY_SHA256");
  }
  const storage = [
    "SOLVEX_GUEST_RUNNER_ARTIFACT_S3_ENDPOINT",
    "SOLVEX_GUEST_RUNNER_ARTIFACT_S3_BUCKET",
    "SOLVEX_GUEST_RUNNER_ARTIFACT_S3_REGION",
    "SOLVEX_GUEST_RUNNER_ARTIFACT_S3_ACCESS_KEY_ID",
    "SOLVEX_GUEST_RUNNER_ARTIFACT_S3_SECRET_ACCESS_KEY",
    "SOLVEX_GUEST_RUNNER_ARTIFACT_STORAGE_PROFILE",
  ];
  if (storage.some((name) => !env[name]?.trim())) missing.push("READ_ONLY_ARTIFACT_STORAGE_CREDENTIALS");
  if (!validateGuestDockerMtls(env).ok) missing.push("DOCKER_MTLS_OR_DEDICATED_ENGINE_ID_INVALID");
  const signingKey = env.SOLVEX_GUEST_RUNNER_RECEIPT_PRIVATE_KEY ?? "";
  const signingKeyId = env.SOLVEX_GUEST_RUNNER_RECEIPT_KEY_ID?.trim() ?? "";
  if (!signingKey.includes("BEGIN PRIVATE KEY") || !/^[A-Za-z0-9._:-]{1,128}$/.test(signingKeyId)) {
    missing.push("RECEIPT_SIGNING_KEY_REQUIRED");
  }
  return missing;
}

export function inspectCertificatePem(pem: string, now = Date.now()): { notAfter: string; expired: boolean; daysRemaining: number } {
  const match = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/);
  if (!match) throw new Error("CERTIFICATE_UNREADABLE");
  const certificate = new X509Certificate(match[0]);
  const notAfter = new Date(certificate.validTo);
  if (Number.isNaN(notAfter.getTime())) throw new Error("CERTIFICATE_UNREADABLE");
  const daysRemaining = Math.floor((notAfter.getTime() - now) / 86_400_000);
  return { notAfter: notAfter.toISOString(), expired: notAfter.getTime() <= now, daysRemaining };
}

export function inspectDockerCertificates(certPath: string, now = Date.now()) {
  const certificates = ["ca.pem", "cert.pem"].map((name) => ({
    name,
    ...inspectCertificatePem(readFileSync(join(certPath, name), "utf8"), now),
  }));
  const expired = certificates.some((certificate) => certificate.expired);
  const expiring = certificates.some((certificate) => !certificate.expired && certificate.daysRemaining < 14);
  return {
    certificates,
    expired,
    expiring,
    alert: expired ? "CERTIFICATE_EXPIRED" : expiring ? "CERTIFICATE_EXPIRING" : null,
  };
}

export type WorkerHeartbeatSnapshot = {
  workerId: string;
  startedAt: string;
  lastBeatAt: string;
  beatCount: number;
  inFlight: number;
  ready: boolean;
};

export function createWorkerHeartbeat(workerId: string, now: () => Date = () => new Date()) {
  const startedAt = now().toISOString();
  let lastBeatAt = startedAt;
  let beatCount = 0;
  let inFlight = 0;
  let ready = false;
  return {
    beat() {
      lastBeatAt = now().toISOString();
      beatCount += 1;
    },
    setInFlight(value: number) { inFlight = value; },
    setReady(value: boolean) { ready = value; },
    snapshot() {
      return { workerId, startedAt, lastBeatAt, beatCount, inFlight, ready };
    },
  };
}

export function createInFlightGate() {
  let count = 0;
  let stopping = false;
  let release: (() => void) | null = null;
  return {
    get count() { return count; },
    get stopping() { return stopping; },
    enter(): boolean {
      if (stopping) return false;
      count += 1;
      return true;
    },
    leave() {
      count = Math.max(0, count - 1);
      if (count === 0 && release) {
        const done = release;
        release = null;
        done();
      }
    },
    async stopAndWait(timeoutMs: number): Promise<boolean> {
      stopping = true;
      if (count === 0) return true;
      return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), timeoutMs);
        release = () => {
          clearTimeout(timer);
          resolve(true);
        };
      });
    },
  };
}

export function livenessBody(heartbeat: WorkerHeartbeatSnapshot) {
  return {
    service: "solvex-guest-test-runner",
    status: "alive",
    readiness: "LIVENESS_ONLY",
    executionVerified: false,
    alwaysOn: false,
    availability: "PROCESS_UP_DOES_NOT_MEAN_READY_OR_ALWAYS_ON",
    heartbeat,
    marketplaceRelease: "BLOCKED",
  };
}

export function executionVerifiedBody(input: {
  ready: boolean;
  missing: string[];
  executionProbe: "PASS" | "BLOCKED";
  certificateAlert: string | null;
  workerId: string;
}) {
  return {
    service: "solvex-guest-test-runner",
    status: input.ready ? "execution_verified" : "blocked",
    readiness: input.ready ? "EXECUTION_VERIFIED" : "NOT_EXECUTION_VERIFIED",
    executionProbe: input.executionProbe,
    missing: input.missing,
    certificateAlert: input.certificateAlert,
    workerId: input.workerId,
    alwaysOn: false,
    availability: "NOT_CONTINUOUS_UNTIL_PAID_PRIVATE_SERVICE_AND_DEDICATED_DOCKER_HOST",
    catalogDependency: "NOT_REQUIRED_FOR_RUNNER_BOOT",
    marketplaceRelease: "BLOCKED",
  };
}
