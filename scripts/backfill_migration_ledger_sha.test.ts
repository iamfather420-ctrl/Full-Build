import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  applyLedgerBackfill,
  LEDGER_BACKFILL_MIGRATIONS,
  LedgerBackfillMismatch,
  planLedgerBackfill,
  readMigrationFileHashes,
  type LedgerSql,
} from "./backfill_migration_ledger_sha.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDir = path.join(repoRoot, "packages/db/migrations");
const HASH = "a".repeat(64);

test("plan: NULL sha updates, absent row inserts, matching sha is already recorded", () => {
  const hashes = new Map([["0041_x.sql", HASH], ["0042_y.sql", HASH], ["0043_z.sql", HASH]]);
  const actions = planLedgerBackfill([
    { migration_name: "0041_x.sql", sha256: null, evidence: "APPLIED_BY_RUNNER" },
    { migration_name: "0043_z.sql", sha256: HASH, evidence: "APPLIED_BY_RUNNER" },
  ], hashes);
  assert.deepEqual(actions.map(a => a.kind), ["UPDATE_SHA", "INSERT_ROW", "ALREADY_RECORDED"]);
});

test("plan: existing mismatched sha fails closed", () => {
  const hashes = new Map([["0041_x.sql", HASH]]);
  assert.throws(
    () => planLedgerBackfill([{ migration_name: "0041_x.sql", sha256: "b".repeat(64) }], hashes),
    LedgerBackfillMismatch,
  );
});

test("apply: updates only NULL rows and inserts labelled rows, confirming readback", async () => {
  const statements: string[] = [];
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?");
    statements.push(text);
    if (text.includes("UPDATE")) {
      assert.ok(text.includes("sha256 IS NULL"), "update must never overwrite a recorded hash");
      return [{ migration_name: values[1], sha256: values[0] }];
    }
    assert.ok(text.includes("UNVERIFIED_BACKFILL_REQUIRED"));
    return [{ migration_name: values[0], sha256: values[1] }];
  }) as unknown as LedgerSql;
  await applyLedgerBackfill(sql, [
    { kind: "UPDATE_SHA", migrationName: "0041_x.sql", sha256: HASH },
    { kind: "INSERT_ROW", migrationName: "0042_y.sql", sha256: HASH },
    { kind: "ALREADY_RECORDED", migrationName: "0043_z.sql", sha256: HASH },
  ]);
  assert.equal(statements.length, 2);
});

test("apply: unconfirmed update fails closed", async () => {
  const sql = (async () => []) as unknown as LedgerSql;
  await assert.rejects(
    applyLedgerBackfill(sql, [{ kind: "UPDATE_SHA", migrationName: "0041_x.sql", sha256: HASH }]),
    LedgerBackfillMismatch,
  );
});

test("file hashes match independent SHA-256 of 0041/0042/0043 migration files", async () => {
  const hashes = await readMigrationFileHashes(migrationsDir);
  assert.deepEqual([...hashes.keys()], [...LEDGER_BACKFILL_MIGRATIONS]);
  for (const name of LEDGER_BACKFILL_MIGRATIONS) {
    const expected = createHash("sha256")
      .update(readFileSync(path.join(migrationsDir, name))).digest("hex");
    assert.equal(hashes.get(name), expected, name);
  }
});
