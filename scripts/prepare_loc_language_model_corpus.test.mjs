import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import path from "node:path";

const root = process.cwd();
const script = path.join(root, "scripts/prepare_loc_language_model_corpus.mjs");
const corpusPath = path.join(root, "artifacts/training/loc-english/language-model-corpus.jsonl");
const auditPath = path.join(root, "artifacts/training/loc-english/language-model-audit.json");

test("language-model corpus preparer parses", () => {
  const checked = spawnSync(process.execPath, ["--check", script], { encoding: "utf8" });
  assert.equal(checked.status, 0, checked.stderr || checked.stdout);
});

test("language-model corpus preparer fails closed and leaves staging artifacts unchanged", async () => {
  const beforeCorpus = await readFile(corpusPath);
  const beforeAudit = await readFile(auditPath);
  const beforeCorpusHash = createHash("sha256").update(beforeCorpus).digest("hex");
  const beforeAuditHash = createHash("sha256").update(beforeAudit).digest("hex");

  const run = spawnSync(process.execPath, [script], { cwd: root, encoding: "utf8" });
  assert.notEqual(run.status, 0);
  assert.match(`${run.stderr}\n${run.stdout}`, /LANGUAGE_MODEL_CORPUS_BLOCKED/);
  assert.doesNotMatch(`${run.stderr}\n${run.stdout}`, /already been declared/);
  assert.doesNotMatch(`${run.stderr}\n${run.stdout}`, /LANGUAGE_MODEL_CORPUS_READY/);

  const afterCorpus = await readFile(corpusPath);
  const afterAudit = await readFile(auditPath);
  assert.equal(createHash("sha256").update(afterCorpus).digest("hex"), beforeCorpusHash);
  assert.equal(createHash("sha256").update(afterAudit).digest("hex"), beforeAuditHash);

  const audit = JSON.parse(afterAudit.toString("utf8"));
  assert.equal(audit.approval, "NOT_APPROVED");
  assert.equal(audit.corpusStatus, "STAGING_ONLY");
  assert.equal(audit.use, "NOT_FOR_TRAINING");
});
