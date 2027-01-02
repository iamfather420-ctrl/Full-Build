/**
 * Transactional, ledger-aware migration runner (0041..0046 re-run safety).
 * - Each migration runs in BEGIN/COMMIT; failure rolls back that migration.
 * - Ledger-recorded migration with matching file SHA-256 is skipped.
 * - Ledger SHA mismatch fails closed before any write.
 * - Requires SOLVEX_MIGRATION_DATABASE_URL (owner/runner credential) and
 *   SOLVEX_MIGRATION_CONFIRM=APPLY_ENTERPRISE_MIGRATIONS. --list is dry-run.
 * Never point at production without separate explicit authorization.
 */
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function planMigrationRun(
  files: readonly { name: string; sha256: string }[],
  ledger: readonly { migration_name: string; sha256: string | null }[],
): { apply: string[]; skip: string[] } {
  const known = new Set(files.map(f => f.name));
  for (const r of ledger) {
    if (!known.has(r.migration_name)) {
      throw new Error(`Ledger contains unknown migration ${r.migration_name}; fail closed.`);
    }
  }
  const byName = new Map(ledger.map(r => [r.migration_name, r.sha256]));
  const apply: string[] = [], skip: string[] = [];
  for (const f of [...files].sort((a, b) => a.name.localeCompare(b.name))) {
    const recorded = byName.get(f.name);
    if (byName.has(f.name) && !recorded) {
      throw new Error(`Ledger SHA missing for ${f.name}; run backfill/verify first. Fail closed.`);
    }
    if (recorded && recorded !== f.sha256) {
      throw new Error(`Ledger SHA mismatch for ${f.name}: applied migration differs from repo file. Fail closed.`);
    }
    (recorded ? skip : apply).push(f.name);
  }
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name)).map(f => f.name);
  if (skip.join() !== sorted.slice(0, skip.length).join()) {
    throw new Error("Ledger plan is not a prefix; partial replay could strip grants. Fail closed.");
  }
  return { apply, skip };
}

export function assertTransactional(rawSql: string, name: string): void {
  const sql = rawSql.replace(/--[^\n]*/g, "");
  if (/CREATE\s+(UNIQUE\s+)?INDEX\s+CONCURRENTLY/i.test(sql) ||
      /ALTER\s+TYPE[^;]*ADD\s+VALUE/i.test(sql)) {
    throw new Error(`${name} contains a statement that cannot run in a transaction; handle explicitly.`);
  }
}

async function main(): Promise<void> {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "packages/db/migrations");
  const names = (await readdir(dir)).filter(n => /^\d{4}_.*\.sql$/.test(n) && n >= '0041').sort();
  const files = await Promise.all(names.map(async name => {
    const bytes = await readFile(path.join(dir, name));
    assertTransactional(bytes.toString("utf8"), name);
    return { name, sha256: createHash("sha256").update(bytes).digest("hex"), sql: bytes.toString("utf8") };
  }));
  if (process.argv.includes("--list")) {
    for (const f of files) console.log(f.name, f.sha256);
    return;
  }
  const url = process.env.SOLVEX_MIGRATION_DATABASE_URL;
  if (!url) throw new Error("SOLVEX_MIGRATION_DATABASE_URL unavailable; fail closed.");
  if (process.env.SOLVEX_MIGRATION_CONFIRM !== "APPLY_ENTERPRISE_MIGRATIONS") {
    throw new Error("Set SOLVEX_MIGRATION_CONFIRM=APPLY_ENTERPRISE_MIGRATIONS to apply.");
  }
  // Pool (WebSocket) gives real BEGIN/COMMIT and multi-statement simple
  // query semantics; the HTTP sql.transaction() batch does not document
  // multi-statement migration files. Fail closed on any ledger error
  // except a genuinely absent ledger table (pre-0042), which is then
  // bootstrapped with 0042's exact shape before 0041 is recorded.
  const { Pool } = await import("@neondatabase/serverless");
  const pool = new Pool({ connectionString: url });
  const client = await pool.connect();
  try {
    let ledger: Array<{ migration_name: string; sha256: string | null }>;
    try {
      const r = await client.query(
        "SELECT migration_name, sha256 FROM solvex_enterprise.migration_ledger");
      ledger = r.rows;
    } catch (e) {
      if ((e as { code?: string }).code !== "42P01") throw e;
      await client.query("BEGIN");
      try {
        await client.query(`CREATE SCHEMA IF NOT EXISTS solvex_enterprise`);
        await client.query(`CREATE TABLE IF NOT EXISTS solvex_enterprise.migration_ledger (
          migration_name TEXT PRIMARY KEY,
          sha256 TEXT CHECK (sha256 IS NULL OR sha256 ~ '^[a-f0-9]{64}$'),
          applied_at TIMESTAMPTZ, applied_by TEXT,
          evidence TEXT NOT NULL DEFAULT 'UNVERIFIED_BACKFILL_REQUIRED'
            CHECK (evidence IN ('APPLIED_OBSERVED','UNVERIFIED_BACKFILL_REQUIRED','APPLIED_BY_RUNNER')),
          recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
        await client.query("ALTER TABLE solvex_enterprise.migration_ledger ENABLE ROW LEVEL SECURITY");
        await client.query("ALTER TABLE solvex_enterprise.migration_ledger FORCE ROW LEVEL SECURITY");
        await client.query("COMMIT");
      } catch (err) { await client.query("ROLLBACK"); throw err; }
      ledger = [];
    }
    // Full plan (incl. SHA mismatch / unknown ledger rows) validated
    // before any migration write.
    const plan = planMigrationRun(files, ledger);
    for (const name of plan.skip) console.log("skip (ledger SHA match)", name);
    for (const name of plan.apply) {
      const f = files.find(x => x.name === name)!;
      await client.query("BEGIN");
      try {
        await client.query(f.sql);
        await client.query(
          `INSERT INTO solvex_enterprise.migration_ledger (migration_name, sha256, evidence)
           VALUES ($1, $2, 'APPLIED_BY_RUNNER')
           ON CONFLICT (migration_name) DO UPDATE
             SET sha256 = EXCLUDED.sha256, evidence = 'APPLIED_BY_RUNNER'`,
          [name, f.sha256]);
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${name} failed and was rolled back; not recorded applied.`, { cause: err });
      }
      console.log("applied", name, f.sha256);
    }
  } finally {
    client.release();
    await pool.end();
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
