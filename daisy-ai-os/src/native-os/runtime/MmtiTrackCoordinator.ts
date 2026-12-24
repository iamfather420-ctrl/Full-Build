/**
 * MMTI dual-track admission coordinator.
 *
 * This coordinates two isolated workload domains on one dedicated Docker Engine.
 * It does not expose the Docker API to Daisy's application shell. Customer execution
 * is dispatched only by the existing signed guest-runner; recursive-memory work
 * remains in Daisy's private storage domain.
 */
export type MmtiTrack = "CUSTOMER_EXECUTION" | "RECURSIVE_MEMORY";
export type MmtiScope =
  | { track: "CUSTOMER_EXECUTION"; tenantId: string; jobId: string }
  | { track: "RECURSIVE_MEMORY"; tenantId: "daisy-system"; jobId: string };

export interface MmtiTrackPolicy {
  maxConcurrent: number;
  maxQueued: number;
  maxCpuPercent: number;
  maxMemoryMb: number;
}

export interface MmtiCoordinatorPolicy {
  customer: MmtiTrackPolicy;
  memory: MmtiTrackPolicy;
}

export interface MmtiTrackSnapshot {
  track: MmtiTrack;
  queued: number;
  running: number;
  policy: MmtiTrackPolicy;
}

const DEFAULT_POLICY: MmtiCoordinatorPolicy = {
  customer: { maxConcurrent: 4, maxQueued: 64, maxCpuPercent: 70, maxMemoryMb: 4096 },
  memory: { maxConcurrent: 2, maxQueued: 32, maxCpuPercent: 25, maxMemoryMb: 2048 },
};

export class MmtiTrackCoordinator {
  private readonly queues: Record<MmtiTrack, MmtiScope[]> = {
    CUSTOMER_EXECUTION: [],
    RECURSIVE_MEMORY: [],
  };
  private readonly running = new Map<string, MmtiScope>();
  private turn: MmtiTrack = "CUSTOMER_EXECUTION";

  constructor(private readonly policy: MmtiCoordinatorPolicy = DEFAULT_POLICY) {
    for (const track of ["CUSTOMER_EXECUTION", "RECURSIVE_MEMORY"] as const) {
      const p = this.policyFor(track);
      if (!Number.isInteger(p.maxConcurrent) || p.maxConcurrent < 1 ||
          !Number.isInteger(p.maxQueued) || p.maxQueued < 0 ||
          !Number.isFinite(p.maxCpuPercent) || p.maxCpuPercent <= 0 || p.maxCpuPercent > 100 ||
          !Number.isInteger(p.maxMemoryMb) || p.maxMemoryMb < 128) {
        throw new Error("MMTI_TRACK_POLICY_INVALID:" + track);
      }
    }
  }

  enqueue(scope: MmtiScope): { accepted: boolean; reason?: string } {
    if (!scope.jobId.trim()) return { accepted: false, reason: "JOB_ID_REQUIRED" };
    if (scope.track === "CUSTOMER_EXECUTION" && !scope.tenantId.trim()) {
      return { accepted: false, reason: "CUSTOMER_TENANT_REQUIRED" };
    }
    if (scope.track === "RECURSIVE_MEMORY" && scope.tenantId !== "daisy-system") {
      return { accepted: false, reason: "MEMORY_TRACK_IS_DAISY_SYSTEM_ONLY" };
    }
    if (this.running.has(scope.jobId) ||
        Object.values(this.queues).some((queue) => queue.some((job) => job.jobId === scope.jobId))) {
      return { accepted: false, reason: "DUPLICATE_JOB_ID" };
    }
    const queue = this.queues[scope.track];
    if (queue.length >= this.policyFor(scope.track).maxQueued) {
      return { accepted: false, reason: "TRACK_QUEUE_CAPACITY_REACHED" };
    }
    queue.push({ ...scope });
    return { accepted: true };
  }

  claimNext(): MmtiScope | null {
    const order: MmtiTrack[] = [this.turn, this.other(this.turn)];
    for (const track of order) {
      const queue = this.queues[track];
      if (queue.length === 0 || this.runningCount(track) >= this.policyFor(track).maxConcurrent) continue;
      const job = queue.shift()!;
      this.running.set(job.jobId, job);
      this.turn = this.other(track);
      return { ...job };
    }
    return null;
  }

  settle(jobId: string): boolean {
    return this.running.delete(jobId);
  }

  snapshot(): MmtiTrackSnapshot[] {
    return (["CUSTOMER_EXECUTION", "RECURSIVE_MEMORY"] as const).map((track) => ({
      track,
      queued: this.queues[track].length,
      running: this.runningCount(track),
      policy: { ...this.policyFor(track) },
    }));
  }

  private runningCount(track: MmtiTrack): number {
    let count = 0;
    for (const job of this.running.values()) if (job.track === track) count++;
    return count;
  }

  private policyFor(track: MmtiTrack): MmtiTrackPolicy {
    return track === "CUSTOMER_EXECUTION" ? this.policy.customer : this.policy.memory;
  }

  private other(track: MmtiTrack): MmtiTrack {
    return track === "CUSTOMER_EXECUTION" ? "RECURSIVE_MEMORY" : "CUSTOMER_EXECUTION";
  }
}
