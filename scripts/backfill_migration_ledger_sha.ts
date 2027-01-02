/**
 * Backfill solvex_enterprise.migration_ledger.sha256 for migrations
 * 0041..0046 from the repository files.
 *
 * Production state (2027-01-01): 0041/0042 were applied by a runner that
 * recorded APPLIED_BY_RUNNER rows with sha256 NULL. This script computes
 * the SHA-256 of each migration file in packages/db/migrations and writes
 * it to the ledger. Fail-closed:
 * - a ledger row whose existing sha256 differs from the file hash aborts
 *   the whole run before any write (applied migration != repo file);
 * - a missing migration file aborts;
 * - no database URL aborts. The ledger is default-deny RLS with runtime/
 *   worker privileges revoked (0042), so SOLVEX_MIGRATION_DATABASE_URL must
 *   be the migration owner/runner credential, never a tenant runtime one.
 *
 * Usage:
 *   SOLVEX_MIGRATION_DATABASE_URL=... bunx tsx scripts/backfill_migration_ledger_sha.ts [--dry-run]
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const LEDGER_BACKFILL_MIGRATIONS = [
  "0041_stage22_products.sql",
  "0042_stage6_corrections_owner_bypass_migration_ledger.sql",
  "0043_stage22_wiring_ledger_sha.sql",
  "0044_solution_job_heartbeat.sql",
  "0045_solution_job_lease.sql",
  "0046_migration_rerun_safety.sql",
] as const;

export interface LedgerRow {
  migration_name: string;
  sha256: string | null;
  evidence?: string;
}

export type LedgerBackfillAction =
  | { kind: "UPDATE_SHA"; migrationName: string; sha256: string }
  | { kind: "INSERT_ROW"; migrationName: string; sha256: string }
  | { kind: "ALREADY_RECORDED"; migrationName: string; sha256: string };

export class LedgerBackfillMismatch extends Error {
  constructor(message: string) { super(message); this.name = "LedgerBackfillMismatch"; }
}

export function sha256Hex(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Pure planning step. Throws LedgerBackfillMismatch if any existing ledger
 * hash disagrees with the repository file; callers must not write anything
 * in that case.
 */
export function planLedgerBackfill(
  rows: readonly LedgerRow[],
  fileHashes: ReadonlyMap<string, string>,
): LedgerBackfillAction[] {
  const byName = new Map(rows.map(row => [row.migration_name, row]));
  const actions: LedgerBackfillAction[] = [];
  for (const [migrationName, sha256] of fileHashes) {
    if (!/^[a-f0-9]{64}$/.test(sha256)) {
      throw new LedgerBackfillMismatch(`Computed hash for ${migrationName} is not SHA-256 hex.`);
    }
    const row = byName.get(migrationName);
    if (!row) {
      actions.push({ kind: "INSERT_ROW", migrationName, sha256 });
    } else if (row.sha256 === null || row.sha256 === undefined || row.sha256 === "") {
      actions.push({ kind: "UPDATE_SHA", migrationName, sha256 });
    } else if (row.sha256.toLowerCase() === sha256) {
      actions.push({ kind: "ALREADY_RECORDED", migrationName, sha256 });
    } else {
      throw new LedgerBackfillMismatch(
        `Ledger sha256 for ${migrationName} (${row.sha256}) does not match repository file (${sha256}); refusing to overwrite.`,
      );
    }
  }
  return actions;
}

export type LedgerSql = (
  strings: TemplateStringsArray, ...values: unknown[]
) => Promise<Array<Record<string, unknown>>>;

/** Apply a plan. INSERTs are labelled UNVERIFIED_BACKFILL_REQUIRED. */
export async function applyLedgerBackfill(
  sql: LedgerSql, actions: readonly LedgerBackfillAction[],
): Promise<void> {
  for (const action of actions) {
    if (action.kind === "UPDATE_SHA") {
      const rows = await sql`
        UPDATE solvex_enterprise.migration_ledger
           SET sha256 = ${action.sha256}, recorded_at = NOW()
         WHERE migration_name = ${action.migrationName}
           AND sha256 IS NULL
        RETURNING migration_name, sha256`;
      if (rows.length !== 1 || rows[0].sha256 !== action.sha256) {
        throw new LedgerBackfillMismatch(
          `Ledger update for ${action.migrationName} did not confirm exactly one row.`,
        );
      }
    } else if (action.kind === "INSERT_ROW") {
      const rows = await sql`
        INSERT INTO solvex_enterprise.migration_ledger (migration_name, sha256, evidence)
        VALUES (${action.migrationName}, ${action.sha256}, 'UNVERIFIED_BACKFILL_REQUIRED')
        ON CONFLICT (migration_name) DO NOTHING
        RETURNING migration_name, sha256`;
      if (rows.length !== 1) {
        throw new LedgerBackfillMismatch(
          `Ledger insert for ${action.migrationName} conflicted; re-run to re-plan against current state.`,
        );
      }
    }
  }
}

export async function readMigrationFileHashes(
  migrationsDir: string,
  names: readonly string[] = LEDGER_BACKFILL_MIGRATIONS,
): Promise<Map<string, string>> {
  const hashes = new Map<string, string>();
  for (const name of names) {
    const bytes = await readFile(path.join(migrationsDir, name));
    hashes.set(name, sha256Hex(bytes));
  }
  return hashes;
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const url = process.env.SOLVEX_MIGRATION_DATABASE_URL?.trim() ?? "";
  if (!url) {
    console.error("SOLVEX_MIGRATION_DATABASE_URL is required (migration owner/runner credential; ledger is default-deny for runtime/worker roles).");
    process.exitCode = 2;
    return;
  }
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const hashes = await readMigrationFileHashes(path.join(repoRoot, "packages/db/migrations"));
  const { neon } = await import("@neondatabase/serverless");
  const sql = neon(url) as unknown as LedgerSql;
  const rows = await sql`
    SELECT migration_name, sha256, evidence
      FROM solvex_enterprise.migration_ledger
     WHERE migration_name IN (${LEDGER_BACKFILL_MIGRATIONS[0]}, ${LEDGER_BACKFILL_MIGRATIONS[1]}, ${LEDGER_BACKFILL_MIGRATIONS[2]}, ${LEDGER_BACKFILL_MIGRATIONS[3]}, ${LEDGER_BACKFILL_MIGRATIONS[4]}, ${LEDGER_BACKFILL_MIGRATIONS[5]})` as unknown as LedgerRow[];
  const actions = planLedgerBackfill(rows, hashes);
  for (const action of actions) {
    console.log(`${action.kind} ${action.migrationName} sha256=${action.sha256}`);
  }
  if (dryRun) {
    console.log("dry-run: no writes performed");
    return;
  }
  await applyLedgerBackfill(sql, actions);
  const verifyRows = await sql`
    SELECT migration_name, sha256, evidence
      FROM solvex_enterprise.migration_ledger
     WHERE migration_name IN (${LEDGER_BACKFILL_MIGRATIONS[0]}, ${LEDGER_BACKFILL_MIGRATIONS[1]}, ${LEDGER_BACKFILL_MIGRATIONS[2]}, ${LEDGER_BACKFILL_MIGRATIONS[3]}, ${LEDGER_BACKFILL_MIGRATIONS[4]}, ${LEDGER_BACKFILL_MIGRATIONS[5]})` as unknown as LedgerRow[];
  // Re-planning must now be all ALREADY_RECORDED; anything else is a failure.
  const verify = planLedgerBackfill(verifyRows, hashes);
  if (verify.some(action => action.kind !== "ALREADY_RECORDED")) {
    throw new LedgerBackfillMismatch("Ledger readback after backfill does not match repository hashes.");
  }
  console.log("ledger sha256 backfill verified by readback");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
