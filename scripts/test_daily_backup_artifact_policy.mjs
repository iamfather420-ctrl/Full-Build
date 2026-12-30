import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const workflowsDir = join(repoRoot, ".github/workflows");
const backupWorkflowPath = join(workflowsDir, "daily-backup.yml");
const backupWorkflow = readFileSync(backupWorkflowPath, "utf8");

function workflowFiles() {
  return readdirSync(workflowsDir)
    .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
    .map((name) => ({
      name,
      text: readFileSync(join(workflowsDir, name), "utf8"),
    }));
}

function uploadArtifactBlocks(text) {
  const blocks = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    if (!/uses:\s*actions\/upload-artifact@/.test(lines[i])) continue;
    const block = [lines[i]];
    for (let j = i + 1; j < lines.length; j += 1) {
      if (/^\s*-\s+name:/.test(lines[j]) || /^\s*-\s+uses:/.test(lines[j])) break;
      block.push(lines[j]);
    }
    blocks.push(block.join("\n"));
  }
  return blocks;
}

test("plaintext dump files are never passed to upload-artifact in any workflow", () => {
  const forbidden = [
    /\.dump(?!\.age)/i,
    /\.sql\b/i,
    /neon-dump-[^.\s]*\.dump(?!\.age)/i,
    /solvex-neon-backup-(?!encrypted)/i,
    /solvex-code-backup-/i,
    /\.tar\.gz/i,
  ];
  for (const workflow of workflowFiles()) {
    for (const block of uploadArtifactBlocks(workflow.text)) {
      const pathMatch = block.match(/path:\s*\|?\s*([\s\S]*?)(?:\n\s+[a-z-]+:|$)/i);
      const pathText = pathMatch ? pathMatch[1] : block;
      for (const pattern of forbidden) {
        assert.doesNotMatch(
          pathText,
          pattern,
          `${workflow.name} upload-artifact path must not include plaintext dumps or code archives`,
        );
      }
      if (workflow.name === "daily-backup.yml") {
        assert.match(pathText, /AGE_FILE/);
        assert.match(pathText, /RECEIPT_FILE/);
        assert.match(workflow.text, /\.dump\.age/);
        assert.match(workflow.text, /receipt\.json/);
      }
    }
  }
});

test("daily backup workflow uploads only age ciphertext and a receipt", () => {
  assert.match(backupWorkflow, /actions\/upload-artifact@(?:v4|[0-9a-f]{40})/);
  assert.match(backupWorkflow, /\.dump\.age/);
  assert.match(backupWorkflow, /receipt\.json/);
  assert.doesNotMatch(backupWorkflow, /path:\s*neon-dump-\*\.dump\s*$/m);
  assert.doesNotMatch(backupWorkflow, /solvex-code-backup-/);
  assert.doesNotMatch(backupWorkflow, /tar\s+-czf/);
});

test("daily backup retention is 30 days", () => {
  assert.match(backupWorkflow, /retention-days:\s*30/);
});

test("daily backup fails closed when the repository is public", () => {
  assert.match(backupWorkflow, /github\.event\.repository\.private/);
  assert.match(backupWorkflow, /backup_preflight\.sh private/);
});

test("daily backup fails closed when the age recipient is missing", () => {
  assert.match(backupWorkflow, /vars\.BACKUP_AGE_RECIPIENT/);
  assert.match(backupWorkflow, /backup_preflight\.sh recipient/);
  assert.doesNotMatch(backupWorkflow, /AGE-SECRET-KEY-/);
});

test("daily backup schedule stays disabled until a real restore cycle passes", () => {
  assert.doesNotMatch(backupWorkflow, /^\s*schedule:/m);
  assert.doesNotMatch(backupWorkflow, /cron:/);
  assert.match(backupWorkflow, /workflow_dispatch:/);
  assert.match(backupWorkflow, /NOT OPERATIONAL/);
});

test("daily backup job cannot hide a failed step", () => {
  assert.doesNotMatch(backupWorkflow, /continue-on-error:\s*true/);
  assert.match(backupWorkflow, /set -euo pipefail/);
  assert.match(backupWorkflow, /if: always\(\)/);
  assert.match(backupWorkflow, /JOB_STATUS/);
  assert.match(backupWorkflow, /exit 1/);
});

test("daily backup never deletes existing neon dump artifacts", () => {
  assert.doesNotMatch(backupWorkflow, /delete.*artifact/i);
  assert.doesNotMatch(backupWorkflow, /gh api .*artifacts/i);
});

test("backup scripts refuse private age identities and identical restore targets", () => {
  const preflight = readFileSync(join(repoRoot, "scripts/backup_preflight.sh"), "utf8");
  assert.match(preflight, /AGE-SECRET-KEY-/);
  assert.match(preflight, /BACKUP_AGE_RECIPIENT is missing/);
  assert.match(preflight, /Repository is not private/);
  const restore = readFileSync(join(repoRoot, "scripts/verify_isolated_restore.sh"), "utf8");
  assert.match(restore, /Restore target matches the source database/);
});
