/**
 * Solution-job lease/fencing (migration 0045). Pure predicates + an
 * in-memory labelled double for tests; DB functions live in
 * solution-jobs.ts. A lease never grants authority: signed dispatch,
 * tenant RLS and stage-receipt predicates remain the guards. Fencing
 * only prevents a stale worker (lease expired/reaped/reassigned) from
 * renewing or being treated as current.
 */
export const JOB_LEASE_TTL_SECONDS = 300;
export const JOB_HEARTBEAT_INTERVAL_MS = 60_000; // well under TTL

export interface JobLeaseState {
  status: string;
  leaseOwner: string | null;
  leaseExpiresAtMs: number | null;
  fencingToken: number;
}

export function leaseIsCurrent(state: JobLeaseState, owner: string, token: number, nowMs: number): boolean {
  return state.status === "RUNNING" && state.leaseOwner === owner &&
    state.fencingToken === token &&
    state.leaseExpiresAtMs !== null && state.leaseExpiresAtMs > nowMs;
}

export function leaseExpired(state: JobLeaseState & {
  lastHeartbeatAtMs?: number | null; startedAtMs?: number | null; createdAtMs: number;
}, nowMs: number): boolean {
  if (state.status !== "RUNNING") return false;
  const expiry = state.leaseExpiresAtMs ??
    ((state.lastHeartbeatAtMs ?? state.startedAtMs) != null
      ? (state.lastHeartbeatAtMs ?? state.startedAtMs)! + 30 * 60_000
      : state.createdAtMs + 60 * 60_000);
  return expiry < nowMs;
}

/** Labelled in-memory double mirroring the SQL predicates. Not DB proof. */
export class InMemoryJobLeaseStore {
  private jobs = new Map<string, JobLeaseState & { createdAtMs: number; lastHeartbeatAtMs: number | null; startedAtMs: number | null }>();
  seed(id: string, s: Partial<JobLeaseState> & { createdAtMs?: number } = {}) {
    this.jobs.set(id, { status: "RUNNING", leaseOwner: null, leaseExpiresAtMs: null,
      fencingToken: 0, createdAtMs: 0, lastHeartbeatAtMs: null, startedAtMs: null, ...s });
  }
  acquire(id: string, owner: string, nowMs: number, ttlSeconds = JOB_LEASE_TTL_SECONDS): number | null {
    const j = this.jobs.get(id); if (!j || j.status !== "RUNNING") return null;
    if (j.leaseOwner && j.leaseOwner !== owner && !leaseExpired(j, nowMs)) return null;
    j.leaseOwner = owner; j.fencingToken += 1;
    j.leaseExpiresAtMs = nowMs + ttlSeconds * 1000; j.lastHeartbeatAtMs = nowMs;
    return j.fencingToken;
  }
  renew(id: string, owner: string, token: number, nowMs: number, ttlSeconds = JOB_LEASE_TTL_SECONDS): boolean {
    const j = this.jobs.get(id); if (!j || !leaseIsCurrent(j, owner, token, nowMs)) return false;
    j.leaseExpiresAtMs = nowMs + ttlSeconds * 1000; j.lastHeartbeatAtMs = nowMs; return true;
  }
  reapExpired(nowMs: number): string[] {
    const reaped: string[] = [];
    for (const [id, j] of this.jobs) if (leaseExpired(j, nowMs)) {
      j.status = "BLOCKED"; j.leaseOwner = null; j.leaseExpiresAtMs = null;
      j.fencingToken += 1; reaped.push(id);
    }
    return reaped;
  }
  get(id: string) { return this.jobs.get(id); }
}

/** Periodic heartbeat; degraded-never-crash, stops on fencing loss. */
export function startJobHeartbeat(opts: {
  renew: () => Promise<boolean>;
  intervalMs?: number;
  onLost?: () => void;
  log?: (msg: string) => void;
}): { stop: () => void; lost: () => boolean } {
  let lost = false, inFlight = false, errors = 0;
  const timer = setInterval(() => {
    if (lost || inFlight) return;
    inFlight = true;
    opts.renew().then(ok => {
      errors = 0;
      if (!ok && !lost) { lost = true; clearInterval(timer); opts.log?.("job_lease_lost"); opts.onLost?.(); }
    }).catch(() => {
      // Bounded retries: repeated renew failure is fencing loss, not health.
      if (++errors >= 3 && !lost) { lost = true; clearInterval(timer); opts.log?.("job_lease_lost"); opts.onLost?.(); }
    }).finally(() => { inFlight = false; });
  }, opts.intervalMs ?? JOB_HEARTBEAT_INTERVAL_MS);
  timer.unref?.();
  return { stop: () => clearInterval(timer), lost: () => lost };
}
