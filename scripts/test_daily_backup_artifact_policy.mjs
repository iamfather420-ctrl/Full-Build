import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const workflowPath = join(repoRoot, ".github/workflows/daily-backup.yml");
const workflow = readFileSync(workflowPath, "utf8");

test("daily backup workflow never uploads Actions artifacts", () => {
  assert.doesNotMatch(workflow, /upload-artifact/i);
  assert.doesNotMatch(workflow, /actions\/upload-artifact/);
});

test("daily backup workflow never creates or publishes plaintext database dumps", () => {
  assert.doesNotMatch(workflow, /pg_dump/);
  assert.doesNotMatch(workflow, /pg_restore/);
  assert.doesNotMatch(workflow, /NEON_DATABASE_URL/);
  assert.doesNotMatch(workflow, /\.dump\b/);
  assert.doesNotMatch(workflow, /\.sql\b/);
  assert.doesNotMatch(workflow, /neon-dump-/);
  assert.doesNotMatch(workflow, /solvex-neon-backup-/);
});

test("daily backup workflow never publishes plaintext code archives", () => {
  assert.doesNotMatch(workflow, /tar\s+-czf/);
  assert.doesNotMatch(workflow, /solvex-backup-/);
  assert.doesNotMatch(workflow, /solvex-code-backup-/);
  assert.doesNotMatch(workflow, /\.tar\.gz/);
});

test("daily backup workflow fails closed until private encrypted storage exists", () => {
  assert.match(workflow, /permissions:\s*\n\s*contents:\s*read/);
  assert.match(workflow, /fail(?:s)? closed/i);
  assert.match(workflow, /exit 1/);
  assert.doesNotMatch(workflow, /BACKUP_ENCRYPTION_KEY:\s*\$\{\{\s*secrets\./);
});
