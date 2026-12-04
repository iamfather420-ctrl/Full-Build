/**
 * Reversible, single-instance SOLVEX admin demonstration switch.
 *
 * The switch is intentionally process-local and starts BLOCKED on every boot.
 * The current Render Kinetic service is configured for one instance. If it is
 * ever scaled horizontally, replace this store with a shared transactional
 * store before enabling the feature.
 */
export type AdminDemoState = {
  state: "BLOCKED" | "ENABLED";
  enabledBy: string | null;
  enabledAt: string | null;
  expiresAt: string | null;
  price: 0;
};

let enabledBy: string | null = null;
let enabledAtMs: number | null = null;
let expiresAtMs: number | null = null;

function expireIfNeeded(now: number): void {
  if (expiresAtMs !== null && now >= expiresAtMs) {
    enabledBy = null;
    enabledAtMs = null;
    expiresAtMs = null;
  }
}

export function getAdminDemoState(now = Date.now()): AdminDemoState {
  expireIfNeeded(now);
  return {
    state: expiresAtMs !== null ? "ENABLED" : "BLOCKED",
    enabledBy,
    enabledAt: enabledAtMs === null ? null : new Date(enabledAtMs).toISOString(),
    expiresAt: expiresAtMs === null ? null : new Date(expiresAtMs).toISOString(),
    price: 0,
  };
}

export function enableAdminDemoMode(input: {
  actorEmail: string;
  durationSeconds: number;
  now?: number;
}): AdminDemoState {
  const now = input.now ?? Date.now();
  if (!input.actorEmail.trim()) throw new Error("ADMIN_IDENTITY_REQUIRED");
  if (!Number.isInteger(input.durationSeconds) || input.durationSeconds < 60 || input.durationSeconds > 3600) {
    throw new Error("DURATION_MUST_BE_60_TO_3600_SECONDS");
  }
  enabledBy = input.actorEmail.trim().toLowerCase();
  enabledAtMs = now;
  expiresAtMs = now + input.durationSeconds * 1000;
  return getAdminDemoState(now);
}

export function disableAdminDemoMode(now = Date.now()): AdminDemoState {
  enabledBy = null;
  enabledAtMs = null;
  expiresAtMs = null;
  return getAdminDemoState(now);
}

export function isAdminDemoModeEnabled(now = Date.now()): boolean {
  return getAdminDemoState(now).state === "ENABLED";
}
