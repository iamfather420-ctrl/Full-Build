/**
 * Real PostgreSQL concurrency proof for enterprise solution-job leases.
 * Runs only against the pinned disposable Neon migration branch after 0045.
 */
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { Pool } from "@neondatabase/serverless";

const databaseUrl = process.env.SOLVEX_NEON_ISOLATION_MIGRATION_DATABASE_URL ?? "";
const endpointPin = process.env.SOLVEX_NEON_ISOLATION_MIGRATION_ENDPOINT_ID ?? "";
if (!databaseUrl || !endpointPin) throw new Error("Pinned disposable Neon migration URL and endpoint ID are required.");
if (process.env.SOLVEX_NEON_ISOLATION_TEST_CONFIRM !== "DISPOSABLE_NEON_BRANCH_ONLY") {
  throw new Error("Refusing lease concurrency test without DISPOSABLE_NEON_BRANCH_ONLY.");
}
if (databaseUrl === process.env.NEON_DATABASE_URL || databaseUrl === process.env.DATABASE_URL) {
  throw new Error("Refusing lease concurrency test against the application database URL.");
}
const parsed = new URL(databaseUrl);
const rawLabel = parsed.hostname.split(".")[0] ?? "";
const endpointId = rawLabel.replace(/-pooler$/, "");
if (!parsed.hostname.endsWith(".neon.tech") || endpointId !== endpointPin) {
  throw new Error("Lease concurrency target does not match the pinned disposable Neon endpoint.");
}
const directUrl = databaseUrl.replace("-pooler.", ".");
if (directUrl === databaseUrl && rawLabel.endsWith("-pooler")) {
  throw new Error("Could not normalize the Neon pooler URL to its direct endpoint.");
}

type LeaseRow = { lease_fencing_token: number | string };
type JobState = { status: string; lease_owner: string | null; lease_fencing_token: number | string; lease_expires_at: string | null };
type Client = Awaited<ReturnType<Pool["connect"]>>;
const pool = new Pool({ connectionString: directUrl, max: 6 });
const tenantId = "lease-ci-" + randomUUID();
const workerId = "lease-ci-worker-" + randomUUID();
const problemId = randomUUID();
const reviewId = randomUUID();
const jobId = randomUUID();
const sourceSha256 = createHash("sha256").update(randomUUID()).digest("hex");
const ownerA = "lease-A-" + randomUUID();
const ownerB = "lease-B-" + randomUUID();
const ownerC = "lease-C-" + randomUUID();

async function pause(ms: number): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms));
}
async function inTenantTransaction<T>(client: Client, fn: (client: Client) => Promise<T>): Promise<T> {
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}
async function withClient<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try { return await fn(client); }
  finally { client.release(); }
}
async function acquire(owner: string, holdMs = 0): Promise<number | null> {
  return withClient(client => inTenantTransaction(client, async c => {
    const result = await c.query<LeaseRow>(
      "UPDATE solvex_enterprise.solution_jobs SET lease_owner = $3, lease_expires_at = NOW() + INTERVAL '5 minutes', lease_fencing_token = lease_fencing_token + 1, last_heartbeat_at = NOW() WHERE tenant_id = $1 AND id = $2::uuid AND status = 'RUNNING' AND worker_id = $4 AND (lease_owner IS NULL OR lease_owner = $3 OR lease_expires_at IS NULL OR lease_expires_at < NOW()) RETURNING lease_fencing_token",
      [tenantId, jobId, owner, workerId],
    );
    if (holdMs) await pause(holdMs);
    return result.rows.length ? Number(result.rows[0].lease_fencing_token) : null;
  }));
}
async function expire(owner: string, token: number): Promise<void> {
  await withClient(client => inTenantTransaction(client, async c => {
    const result = await c.query(
      "UPDATE solvex_enterprise.solution_jobs SET lease_expires_at = NOW() - INTERVAL '1 second' WHERE tenant_id = $1 AND id = $2::uuid AND lease_owner = $3 AND lease_fencing_token = $4",
      [tenantId, jobId, owner, token],
    );
    assert.equal(Number(result.rowCount ?? 0), 1, "expected the current lease to expire");
  }));
}
async function reap(holdMs = 0): Promise<boolean> {
  return withClient(client => inTenantTransaction(client, async c => {
    const result = await c.query<{ job_id: string }>(
      "SELECT job_id FROM solvex_enterprise.reap_expired_solution_jobs(500) WHERE tenant_id = $1 AND job_id = $2::uuid",
      [tenantId, jobId],
    );
    if (holdMs) await pause(holdMs);
    return result.rows.some(row => row.job_id === jobId);
  }));
}
async function state(): Promise<JobState> {
  return withClient(client => inTenantTransaction(client, async c => {
    const result = await c.query<JobState>(
      "SELECT status, lease_owner, lease_fencing_token, lease_expires_at FROM solvex_enterprise.solution_jobs WHERE tenant_id = $1 AND id = $2::uuid",
      [tenantId, jobId],
    );
    assert.equal(result.rows.length, 1, "test job must remain present");
    return result.rows[0];
  }));
}
async function staleWrite(owner: string, token: number): Promise<number> {
  return withClient(client => inTenantTransaction(client, async c => {
    const result = await c.query(
      "UPDATE solvex_enterprise.solution_jobs SET last_heartbeat_at = NOW() WHERE tenant_id = $1 AND id = $2::uuid AND status = 'RUNNING' AND lease_owner = $3 AND lease_fencing_token = $4 AND lease_expires_at > NOW()",
      [tenantId, jobId, owner, token],
    );
    return Number(result.rowCount ?? 0);
  }));
}
async function createFixture(): Promise<void> {
  await withClient(client => inTenantTransaction(client, async c => {
    await c.query(
      "INSERT INTO solvex_enterprise.problem_submissions (id, tenant_id, submitted_by, title, description, industry, constraints, status) VALUES ($1::uuid, $2, 'lease-ci', 'Lease race fixture', 'Disposable PostgreSQL lease concurrency fixture.', 'CI', '[]'::jsonb, 'QUEUED')",
      [problemId, tenantId],
    );
    await c.query(
      "INSERT INTO solvex_enterprise.problem_reviews (id, tenant_id, problem_id, reviewed_by, decision, notes) VALUES ($1::uuid, $2, $3::uuid, 'lease-ci', 'ACCEPT_FOR_ANALYSIS', 'Disposable CI fixture.')",
      [reviewId, tenantId, problemId],
    );
    await c.query(
      "INSERT INTO solvex_enterprise.solution_jobs (id, tenant_id, problem_id, authorization_review_id, created_by, status, worker_id, worker_profile, source_sha256, started_at, last_heartbeat_at) VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'lease-ci', 'RUNNING', $5, 'lease-ci-profile', $6, NOW(), NOW())",
      [jobId, tenantId, problemId, reviewId, workerId, sourceSha256],
    );
  }));
}
async function cleanup(): Promise<void> {
  await withClient(client => inTenantTransaction(client, async c => {
    await c.query("DELETE FROM solvex_enterprise.solution_job_stage_evidence WHERE tenant_id = $1 AND solution_job_id = $2::uuid", [tenantId, jobId]);
    await c.query("DELETE FROM solvex_enterprise.solution_jobs WHERE tenant_id = $1 AND id = $2::uuid", [tenantId, jobId]);
    await c.query("DELETE FROM solvex_enterprise.problem_reviews WHERE tenant_id = $1 AND id = $2::uuid", [tenantId, reviewId]);
    await c.query("DELETE FROM solvex_enterprise.problem_submissions WHERE tenant_id = $1 AND id = $2::uuid", [tenantId, problemId]);
  }));
}

let lockClient: Client | null = null;
try {
  lockClient = await pool.connect();
  // Same session lock as verify_enterprise_migrations.sql: serialize this
  // real race test against schema migrations and other disposable CI runs.
  await lockClient.query("SELECT pg_advisory_lock(74102026, 1)");
  await createFixture();
  const [tokenA, tokenB] = await Promise.all([acquire(ownerA, 120), acquire(ownerB, 120)]);
  assert.equal(Number(tokenA !== null) + Number(tokenB !== null), 1, "exactly one simultaneous acquisition must win");
  const winnerOwner = tokenA !== null ? ownerA : ownerB;
  const winnerToken = tokenA ?? tokenB!;
  assert.equal(winnerToken, 1, "first lease token must be 1");

  await expire(winnerOwner, winnerToken);
  const takeoverOwner = ownerB === winnerOwner ? ownerC : ownerB;
  const takeoverToken = await acquire(takeoverOwner);
  assert.equal(takeoverToken, 2, "takeover must increment the fencing token");
  assert.equal(await staleWrite(winnerOwner, winnerToken), 0, "stale owner write must affect zero rows");

  await expire(takeoverOwner, takeoverToken!);
  const [raceAcquire, raceReaped] = await Promise.all([acquire(ownerC, 120), reap(120)]);
  const afterRace = await state();
  const acquisitionWon = afterRace.status === "RUNNING" && afterRace.lease_owner === ownerC &&
    Number(afterRace.lease_fencing_token) === 3 && raceAcquire === 3;
  const reaperWon = afterRace.status === "BLOCKED" && afterRace.lease_owner === null &&
    Number(afterRace.lease_fencing_token) === 3;
  assert.equal(Number(acquisitionWon) + Number(reaperWon), 1,
    "race must resolve to exactly one fenced acquisition or one reaper transition");
  if (reaperWon) assert.equal(raceAcquire, null, "acquisition must lose when reaper locks first");
  if (acquisitionWon) {
    assert.equal(await staleWrite(takeoverOwner, takeoverToken!), 0, "previous owner cannot write after race takeover");
    assert.equal(await reap(), false, "reaper must not reclaim a live renewed lease");
    await expire(ownerC, raceAcquire!);
    await reap(); // Another maintenance instance may win this final sweep first.
    const finalState = await state();
    assert.equal(finalState.status, "BLOCKED");
    assert.equal(finalState.lease_owner, null);
    assert.equal(Number(finalState.lease_fencing_token), 4);
    assert.equal(await staleWrite(ownerC, raceAcquire!), 0, "reaped owner cannot write");
  } else {
    assert.equal(raceReaped || afterRace.status === "BLOCKED", true);
    assert.equal(await staleWrite(takeoverOwner, takeoverToken!), 0, "reaped owner cannot write");
  }
  console.log("PASS: real PostgreSQL simultaneous acquisition, takeover, stale-write rejection, acquisition/reaper race, and reaper fencing.");
} finally {
  try { await cleanup(); }
  finally {
    if (lockClient) {
      try { await lockClient.query("SELECT pg_advisory_unlock(74102026, 1)"); }
      finally { lockClient.release(); }
    }
    await pool.end();
  }
}
