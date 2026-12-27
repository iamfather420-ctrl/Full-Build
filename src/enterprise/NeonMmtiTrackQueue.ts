import { randomUUID } from "node:crypto";
import { withTenantContext } from "./tenant-context.js";

export type MmtiTrack = "CUSTOMER_EXECUTION" | "RECURSIVE_MEMORY";
export type MmtiJobStatus = "QUEUED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELLED";
export interface MmtiQueueJob {
  id: string; tenantId: string; track: MmtiTrack; jobKey: string;
  payload: Record<string, unknown>; result: Record<string, unknown> | null;
  status: MmtiJobStatus; attemptCount: number; maxAttempts: number;
  leaseOwner: string | null; leaseExpiresAt: string | null;
}
export interface MmtiQueueInput { tenantId: string; track: MmtiTrack; jobKey: string; payload: Record<string, unknown>; maxAttempts?: number; }
export class MmtiQueueUnavailable extends Error { constructor(message: string) { super(message); this.name = "MmtiQueueUnavailable"; } }
type SqlClient = ((strings: TemplateStringsArray, ...values: unknown[]) => PromiseLike<unknown[]>) & { transaction: (queries: PromiseLike<unknown>[]) => Promise<unknown[]> };

function scope(tenantId: string, track: MmtiTrack) {
  if (!tenantId.trim() || tenantId.length > 160) throw new TypeError("MMTI tenant identity is invalid.");
  if (track === "RECURSIVE_MEMORY" && tenantId !== "daisy-system") throw new TypeError("Recursive memory jobs are restricted to the Daisy system partition.");
  if (track === "CUSTOMER_EXECUTION" && tenantId === "daisy-system") throw new TypeError("Customer execution cannot use the Daisy system partition.");
}
function validate(input: MmtiQueueInput) {
  scope(input.tenantId, input.track);
  if (!input.jobKey.trim() || input.jobKey.length > 180) throw new TypeError("MMTI job key must be 1–180 characters.");
  const encoded = JSON.stringify(input.payload);
  if (!encoded || encoded.length > 65536) throw new TypeError("MMTI payload must be a JSON object no larger than 64 KiB.");
  if (input.maxAttempts !== undefined && (!Number.isInteger(input.maxAttempts) || input.maxAttempts < 1 || input.maxAttempts > 20)) throw new TypeError("MMTI maxAttempts must be an integer from 1 through 20.");
}
function map(row: Record<string, unknown>): MmtiQueueJob {
  return {
    id: String(row.id), tenantId: String(row.tenant_id), track: row.track as MmtiTrack,
    jobKey: String(row.job_key), payload: row.payload as Record<string, unknown>,
    result: row.result && typeof row.result === "object" ? row.result as Record<string, unknown> : null,
    status: row.status as MmtiJobStatus, attemptCount: Number(row.attempt_count),
    maxAttempts: Number(row.max_attempts), leaseOwner: row.lease_owner ? String(row.lease_owner) : null,
    leaseExpiresAt: row.lease_expires_at ? new Date(String(row.lease_expires_at)).toISOString() : null,
  };
}
export class NeonMmtiTrackQueue {
  constructor(private readonly sql: SqlClient) {}
  static async fromEnvironment(scopeName: "runtime" | "worker" = "runtime") {
    const variable = scopeName === "worker" ? "SOLVEX_ENTERPRISE_WORKER_DATABASE_URL" : "SOLVEX_ENTERPRISE_DATABASE_URL";
    const url = process.env[variable];
    if (!url) throw new MmtiQueueUnavailable(variable + " is unavailable; MMTI queue is fail-closed.");
    const { neon } = await import("@neondatabase/serverless");
    return new NeonMmtiTrackQueue(neon(url) as unknown as SqlClient);
  }
  async enqueue(input: MmtiQueueInput) {
    validate(input);
    const rows = await withTenantContext(this.sql, this.sql`SELECT set_config('app.tenant_id',${input.tenantId},true)`,
      this.sql`INSERT INTO solvex_enterprise.mmti_track_jobs(id,tenant_id,track,job_key,payload,max_attempts)
        VALUES(${randomUUID()}::uuid,${input.tenantId},${input.track},${input.jobKey},${JSON.stringify(input.payload)}::jsonb,${input.maxAttempts ?? 5})
        ON CONFLICT(tenant_id,track,job_key) DO NOTHING RETURNING *`) as Record<string, unknown>[];
    if (rows.length === 1) return map(rows[0]);
    const existing = await this.get({ tenantId: input.tenantId, track: input.track, jobKey: input.jobKey });
    if (!existing) throw new MmtiQueueUnavailable("MMTI enqueue was not durably acknowledged.");
    return existing;
  }
  async get(input: { tenantId: string; track: MmtiTrack; jobKey: string }) {
    scope(input.tenantId, input.track);
    const rows = await withTenantContext(this.sql, this.sql`SELECT set_config('app.tenant_id',${input.tenantId},true)`,
      this.sql`SELECT * FROM solvex_enterprise.mmti_track_jobs WHERE tenant_id=${input.tenantId} AND track=${input.track} AND job_key=${input.jobKey} LIMIT 1`) as Record<string, unknown>[];
    return rows.length === 1 ? map(rows[0]) : null;
  }
  async claimNext(input: { tenantId: string; track: MmtiTrack; workerId: string; leaseSeconds?: number; jobKey?: string }) {
    scope(input.tenantId, input.track);
    return this.claim({ ...input, runtime: "DOCKER" }, false);
  }
  /** Cross-tenant claim is available only to the worker DB role; its RLS policy is restricted to CUSTOMER_EXECUTION rows. */
  async claimNextCustomer(input: { workerId: string; leaseSeconds?: number; runtime?: "DOCKER" | "QUICKJS_WASM" }) {
    if (!input.workerId.trim() || input.workerId.length > 160) throw new TypeError("MMTI worker identity is invalid.");
    const runtime = input.runtime ?? "DOCKER";
    if (runtime !== "DOCKER" && runtime !== "QUICKJS_WASM") throw new TypeError("MMTI customer runtime selector is invalid.");
    return this.claim({ tenantId: "*", track: "CUSTOMER_EXECUTION", workerId: input.workerId, leaseSeconds: input.leaseSeconds, runtime }, true);
  }
  private async claim(input: { tenantId: string; track: MmtiTrack; workerId: string; leaseSeconds?: number; runtime?: "DOCKER" | "QUICKJS_WASM"; jobKey?: string }, crossTenant: boolean) {
    if (!input.workerId.trim() || input.workerId.length > 160) throw new TypeError("MMTI worker identity is invalid.");
    const lease = input.leaseSeconds ?? 60;
    if (!Number.isInteger(lease) || lease < 10 || lease > 900) throw new TypeError("MMTI lease must be 10–900 seconds.");
    const rows = await withTenantContext(this.sql, this.sql`SELECT set_config('app.tenant_id',${input.tenantId},true)`,
      this.sql`WITH exhausted AS (
          UPDATE solvex_enterprise.mmti_track_jobs SET status='FAILED',lease_owner=NULL,lease_expires_at=NULL,
            finished_at=NOW(),last_error_code='LEASE_EXPIRED_MAX_ATTEMPTS',payload='{}'::jsonb,updated_at=NOW()
          WHERE (${crossTenant} OR tenant_id=${input.tenantId}) AND track=${input.track} AND COALESCE(payload->>'runtime','DOCKER')=${input.runtime ?? 'DOCKER'} AND status='RUNNING' AND lease_expires_at<NOW() AND attempt_count>=max_attempts RETURNING id
        ), candidate AS (
          SELECT id FROM solvex_enterprise.mmti_track_jobs WHERE (${crossTenant} OR tenant_id=${input.tenantId}) AND track=${input.track}
            AND COALESCE(payload->>'runtime','DOCKER')=${input.runtime ?? 'DOCKER'}
            AND (${input.jobKey ?? null}::text IS NULL OR job_key=${input.jobKey ?? ''})
            AND attempt_count<max_attempts AND ((status='QUEUED' AND available_at<=NOW()) OR (status='RUNNING' AND lease_expires_at<NOW()))
          ORDER BY available_at,created_at FOR UPDATE SKIP LOCKED LIMIT 1
        )
        UPDATE solvex_enterprise.mmti_track_jobs j SET status='RUNNING',lease_owner=${input.workerId},
          lease_expires_at=NOW()+(${lease}::text||' seconds')::interval,attempt_count=j.attempt_count+1,updated_at=NOW()
        FROM candidate WHERE j.id=candidate.id RETURNING j.*`) as Record<string, unknown>[];
    return rows.length ? map(rows[0]) : null;
  }
  async heartbeat(input: { tenantId: string; track: MmtiTrack; jobId: string; workerId: string; leaseSeconds?: number }) {
    scope(input.tenantId, input.track);
    const lease = input.leaseSeconds ?? 60;
    if (!Number.isInteger(lease) || lease < 10 || lease > 900) throw new TypeError("MMTI lease must be 10–900 seconds.");
    const rows = await withTenantContext(this.sql, this.sql`SELECT set_config('app.tenant_id',${input.tenantId},true)`,
      this.sql`UPDATE solvex_enterprise.mmti_track_jobs SET lease_expires_at=NOW()+(${lease}::text||' seconds')::interval,updated_at=NOW()
        WHERE id=${input.jobId}::uuid AND tenant_id=${input.tenantId} AND track=${input.track} AND status='RUNNING'
          AND lease_owner=${input.workerId} AND lease_expires_at>NOW() RETURNING id`) as Record<string, unknown>[];
    return rows.length === 1;
  }
  async complete(input: { tenantId: string; track: MmtiTrack; jobId: string; workerId: string }, result: Record<string, unknown> = {}) {
    return this.settle(input, result);
  }
  async fail(input: { tenantId: string; track: MmtiTrack; jobId: string; workerId: string; errorCode: string; retryAfterSeconds?: number }) {
    scope(input.tenantId, input.track);
    if (!/^[A-Z0-9_:-]{1,120}$/.test(input.errorCode)) throw new TypeError("MMTI error code is invalid.");
    const delay = input.retryAfterSeconds ?? 0;
    if (!Number.isInteger(delay) || delay < 0 || delay > 86400) throw new TypeError("MMTI retry delay is invalid.");
    const rows = await withTenantContext(this.sql, this.sql`SELECT set_config('app.tenant_id',${input.tenantId},true)`,
      this.sql`UPDATE solvex_enterprise.mmti_track_jobs SET status=CASE WHEN attempt_count<max_attempts THEN 'QUEUED' ELSE 'FAILED' END,
        available_at=NOW()+(${delay}::text||' seconds')::interval,lease_owner=NULL,lease_expires_at=NULL,last_error_code=${input.errorCode},
        payload=CASE WHEN attempt_count<max_attempts THEN payload ELSE '{}'::jsonb END,
        finished_at=CASE WHEN attempt_count<max_attempts THEN NULL ELSE NOW() END,updated_at=NOW()
        WHERE id=${input.jobId}::uuid AND tenant_id=${input.tenantId} AND track=${input.track} AND status='RUNNING' AND lease_owner=${input.workerId} RETURNING id`) as Record<string, unknown>[];
    return rows.length === 1;
  }
  private async settle(input: { tenantId: string; track: MmtiTrack; jobId: string; workerId: string }, result: Record<string, unknown>) {
    scope(input.tenantId, input.track);
    const encoded = JSON.stringify(result);
    if (!encoded || encoded.length > 65536) throw new TypeError("MMTI result must be a JSON object no larger than 64 KiB.");
    const rows = await withTenantContext(this.sql, this.sql`SELECT set_config('app.tenant_id',${input.tenantId},true)`,
      this.sql`UPDATE solvex_enterprise.mmti_track_jobs SET status='SUCCEEDED',payload='{}'::jsonb,last_error_code=NULL,result=${encoded}::jsonb,
        lease_owner=NULL,lease_expires_at=NULL,finished_at=NOW(),updated_at=NOW()
        WHERE id=${input.jobId}::uuid AND tenant_id=${input.tenantId} AND track=${input.track}
          AND status='RUNNING' AND lease_owner=${input.workerId} RETURNING id`) as Record<string, unknown>[];
    return rows.length === 1;
  }
}
