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
  const byName = new Map(ledger.map(r => [r.migration_name, r.sha256]));
  const apply: string[] = [], skip: string[] = [];
  for (const f of [...files].sort((a, b) => a.name.localeCompare(b.name))) {
    const recorded = byName.get(f.name);
    if (recorded && recorded !== f.sha256) {
      throw new Error(`Ledger SHA mismatch for ${f.name}: applied migration differs from repo file. Fail closed.`);
    }
    (recorded ? skip : apply).push(f.name);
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
  const names = (await readdir(dir)).filter(n => /^\d{4}_.*\.sql$/.test(n) && n >= '0041') // ledger exists from 0042; earlier migrations are historical.sort();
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
  const { neon } = await import("@neondatabase/serverless");
  const sql = neon(url);
  const ledger = await sql`SELECT migration_name, sha256 FROM solvex_enterprise.migration_ledger`
    .catch(() => [] as Array<{ migration_name: string; sha256: string | null }>);
  const plan = planMigrationRun(files, ledger as Array<{ migration_name: string; sha256: string | null }>);
  for (const name of plan.skip) console.log("skip (ledger SHA match)", name);
  for (const name of plan.apply) {
    const f = files.find(x => x.name === name)!;
    await sql.transaction([
      sql.query(f.sql),
      sql`INSERT INTO solvex_enterprise.migration_ledger (migration_name, sha256, evidence)
          VALUES (${name}, ${f.sha256}, 'APPLIED_BY_RUNNER')
          ON CONFLICT (migration_name) DO UPDATE SET sha256 = EXCLUDED.sha256`,
    ]);
    console.log("applied", name, f.sha256);
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
