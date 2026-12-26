#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const shaPattern = /^[a-f0-9]{40}$/;
const hashPattern = /^[a-f0-9]{64}$/;

function fail(message) {
  throw new Error(`[EVIDENCE-BUNDLE] ${message}`);
}

function readJson(root, relativePath) {
  const file = path.join(root, relativePath);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    fail(`Required evidence is missing: ${relativePath}`);
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      fail(`Evidence must be a JSON object: ${relativePath}`);
    }
    return parsed;
  } catch (error) {
    fail(`Evidence is not valid JSON (${relativePath}): ${error.message}`);
  }
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function validateIdentity(report, expectedSha, relativePath, fields = ['source_commit_sha', 'commit_sha']) {
  const found = fields.map(field => report[field]).filter(value => value !== undefined);
  if (found.length === 0 || found.some(value => value !== expectedSha)) {
    fail(`${relativePath} is not bound to source commit ${expectedSha}`);
  }
}

function requireInteger(value, label) {
  if (!Number.isInteger(value) || value < 0) fail(`${label} must be a non-negative integer`);
}

function authoritativeEvidence(root, commitSha) {
  const aggregationName = `verify-120-aggregation-${commitSha.slice(0, 12)}.json`;
  const files = [
    'artifacts/formal-aggregation.json',
    'artifacts/z3-120-formal-verification-summary.json',
    `artifacts/${aggregationName}`,
    'artifacts/system-46-gates.json',
    'artifacts/daisy-brain-activation-gate.json',
    'artifacts/execution-gates.json',
    'artifacts/formal-artifact-sha256.json',
    'DFRL-88-MACHINE-VERIFICATION-AUDIT.json',
    'DFRL-88-MACHINE-VERIFICATION-AUDIT.md',
    'enterprise-verification-report.json',
    'production-gate-evaluation.json'
  ];
  const summary = readJson(root, files[1]);
  // The complete run aggregation is the canonical cross-subsystem receipt.
  // Some legacy DH report writers omit the top-level root field, so recover it
  // only from the same run's aggregation artifact and still bind the summary
  // to that exact root.
  const aggregation = readJson(root, `artifacts/${aggregationName}`);
  // Use the DFRL/DH reports embedded in this exact aggregation run. The
  // standalone authoritative-pipeline artifacts may be from a separate run
  // and are not valid substitutes for this workflow's commit-bound evidence.
  const dfrl = aggregation.dfrl;
  const dh = aggregation.dh;
  if (!dfrl || typeof dfrl !== 'object' || !dh || typeof dh !== 'object') {
    fail('Same-run aggregation is missing embedded DFRL/DH verifier reports');
  }
  const system46 = readJson(root, files[3]);
  const activation = readJson(root, files[4]);
  const execution = readJson(root, files[5]);
  const hashManifest = readJson(root, files[6]);

  validateIdentity(summary, commitSha, files[3]);
  validateIdentity(aggregation, commitSha, aggregationName);
  // The embedded reports are authenticated as part of the same-run aggregation,
  // whose commit identity is validated above. They do not independently carry
  // commit identity fields; require the parent receipt plus root/hash agreement.
  validateIdentity(system46, commitSha, files[3]);
  validateIdentity(activation, commitSha, files[4]);
  validateIdentity(execution, commitSha, files[5]);
  validateIdentity(hashManifest, commitSha, files[6]);
  for (const [label, report] of [['DFRL', dfrl], ['DH', dh]]) {
    for (const field of ['executed', 'unknown_count', 'error_count']) {
      requireInteger(report[field], `${label} evidence ${field}`);
    }
  }
  requireInteger(dfrl.deterministic_replays_matched, 'DFRL evidence deterministic_replays_matched');
  requireInteger(dh.replay_matches, 'DH evidence replay_matches');
  // The 120-case summary and this run aggregation are emitted by the same
  // verifier invocation. The standalone DFRL/DH artifacts come from the separate
  // authoritative pipeline and may legitimately have different execution roots.
  // Bind the summary only to the matching same-run aggregation receipt.
  const dfrlRoot = aggregation.dfrl?.verification_root_sha256;
  const dhRoot = aggregation.dh?.verification_root_sha256;
  if (!hashPattern.test(dfrlRoot ?? '') ||
      !hashPattern.test(dhRoot ?? '') ||
      summary.subsystems?.dfrl?.root_hash !== dfrlRoot ||
      summary.subsystems?.dh?.root_hash !== dhRoot) {
    fail('DFRL/DH verifier roots are missing or disagree with the 120-case summary');
  }
  for (const [label, value] of Object.entries({
    total_z3_executions: summary.total_z3_executions,
    expected_result_matches: summary.expected_result_matches,
    replay_matches: summary.replay_matches,
    unknown: summary.distribution?.unknown,
    error: summary.distribution?.error
  })) requireInteger(value, `120-case summary ${label}`);
  if (system46.total_gates !== 46 || !Array.isArray(system46.gates) ||
      system46.gates.length !== 46 ||
      new Set(system46.gates.map(gate => gate.gate_id)).size !== 46) {
    fail('System 46 evidence must contain 46 unique gate records');
  }
  if (!activation.corpus || typeof activation.corpus !== 'object' || typeof activation.status !== 'string') {
    fail('Daisy activation-gate evidence is malformed');
  }
  for (const field of ['total_required', 'dfrl_required', 'dh_required', 'executed', 'deterministic_replays', 'unknown', 'errors']) {
    requireInteger(activation.corpus[field], `Daisy activation-gate corpus ${field}`);
  }
  if (!Array.isArray(execution.gates) || execution.gates_total !== execution.gates.length) {
    fail('Execution-gate evidence has an invalid gate inventory');
  }
  if (hashManifest.schema !== 'SOLVEX_DAISY_GENERATED_ARTIFACT_HASH_MANIFEST_V1' ||
      !Array.isArray(hashManifest.missing_expected_artifacts) ||
      hashManifest.missing_expected_artifacts.length !== 0 ||
      !hashManifest.artifact_sha256 || typeof hashManifest.artifact_sha256 !== 'object') {
    fail('The formal SHA-256 manifest is incomplete or malformed');
  }

  const casesPassed = summary.total_z3_executions === 120 &&
    summary.expected_result_matches === 120 && summary.replay_matches === 120 &&
    summary.distribution.unknown === 0 && summary.distribution.error === 0 &&
    dfrl.deterministic_replays_matched === 88 && dfrl.unknown_count === 0 &&
    dfrl.error_count === 0 && dh.replay_matches === 32 &&
    dh.unknown_count === 0 && dh.error_count === 0;
  return {
    files,
    verdict: casesPassed ? 'PASSED_120_CASES' : 'FAILED_120_CASES',
    activationGateStatus: activation.status,
    activationCorpus: activation.corpus,
    system46Verdict: system46.overall_verdict,
    hashManifest
  };
}

function gateEvidence(root, commitSha) {
  const files = [
    'artifacts/system-45-gates.json',
    'artifacts/system-46-closure-gate.json',
    'artifacts/daisy-54-node-execution.json',
    'artifacts/execution-gates.json'
  ];
  const sequence = readJson(root, files[0]);
  const closure = readJson(root, files[1]);
  const nodes = readJson(root, files[2]);
  const execution = readJson(root, files[3]);
  validateIdentity(sequence, commitSha, files[0]);
  validateIdentity(closure, commitSha, files[1]);
  validateIdentity(execution, commitSha, files[3]);
  if (sequence.total_gates !== 45 || sequence.observed_gates !== 45 ||
      !Array.isArray(sequence.gates) || sequence.gates.length !== 45 ||
      new Set(sequence.gates.map(gate => gate.gate_id)).size !== 45) {
    fail('45-gate evidence must contain 45 unique gate records');
  }
  if (closure.sequence_gate_count !== 45 || closure.total_gates !== 1 ||
      closure.gate?.gate_id !== 'GATE-46' || typeof closure.gate.status !== 'string') {
    fail('GATE-46 closure evidence is malformed');
  }
  if (nodes.registered_count !== 54 || nodes.total_nodes !== 54 ||
      !Array.isArray(nodes.results) || nodes.results.length !== 54) {
    fail('Daisy node evidence must account for all 54 nodes');
  }
  if (!Array.isArray(execution.gates) || execution.gates_total !== execution.gates.length) {
    fail('Execution-gate evidence has an invalid gate inventory');
  }
  const statuses = [...sequence.gates.map(gate => gate.status), closure.gate.status];
  if (statuses.some(status => typeof status !== 'string')) fail('Gate evidence contains a missing status');
  const verdict = statuses.some(status => status === 'FAIL' || status === 'FAILED')
    ? 'FAILED'
    : statuses.every(status => status === 'PASSED')
      ? 'PASSED'
      : 'BLOCKED_OR_EXTERNAL_PROVIDER_REQUIRED';
  return {
    files,
    verdict,
    gate45: {
      passed: sequence.gates.filter(gate => gate.status === 'PASSED').length,
      blocked: sequence.gates.filter(gate => gate.status === 'BLOCKED').length,
      externalProviderRequired: sequence.gates.filter(gate => gate.status === 'EXTERNAL_PROVIDER_REQUIRED').length,
      failed: sequence.gates.filter(gate => gate.status === 'FAIL' || gate.status === 'FAILED').length
    },
    gate46Status: closure.gate.status
  };
}

export function packageEvidence({ root, outputDir, kind, commitSha, runId, runAttempt, workflowName }) {
  if (!shaPattern.test(commitSha ?? '')) fail('Source commit SHA is invalid');
  if (!/^[1-9]\d*$/.test(String(runId)) || !/^[1-9]\d*$/.test(String(runAttempt))) {
    fail('Workflow run ID or attempt is invalid');
  }
  if (!workflowName) fail('Workflow identity is missing');

  const report = kind === 'authoritative'
    ? authoritativeEvidence(root, commitSha)
    : kind === 'gates'
      ? gateEvidence(root, commitSha)
      : fail(`Unknown evidence bundle kind: ${kind}`);

  const resolvedOutput = path.resolve(outputDir);
  if (resolvedOutput === path.resolve(root) || !resolvedOutput.startsWith(`${path.resolve(root)}${path.sep}`)) {
    fail('Bundle output directory must be a child of the repository root');
  }
  fs.rmSync(resolvedOutput, { recursive: true, force: true });
  fs.mkdirSync(resolvedOutput, { recursive: true });
  const artifacts = {};
  for (const relativePath of report.files) {
    const sourcePath = path.join(root, relativePath);
    if (!fs.existsSync(sourcePath) || !fs.statSync(sourcePath).isFile()) {
      fail(`Required evidence is missing: ${relativePath}`);
    }
    const basename = path.basename(relativePath);
    const bytes = fs.readFileSync(sourcePath);
    if (basename.endsWith('.json')) {
      let parsed;
      try {
        parsed = JSON.parse(bytes.toString('utf8'));
      } catch (error) {
        fail(`Evidence is not valid JSON (${relativePath}): ${error.message}`);
      }
      for (const field of ['source_commit_sha', 'commit_sha']) {
        if (parsed[field] !== undefined && parsed[field] !== commitSha) {
          fail(`${relativePath} is not bound to source commit ${commitSha}`);
        }
      }
    }
    fs.writeFileSync(path.join(resolvedOutput, basename), bytes);
    artifacts[basename] = {
      source_path: relativePath,
      size_bytes: bytes.byteLength,
      sha256: sha256(bytes)
    };
  }

  if (report.hashManifest) {
    for (const [filename, expectedHash] of Object.entries(report.hashManifest.artifact_sha256)) {
      if (!hashPattern.test(expectedHash)) fail(`Invalid SHA-256 in formal manifest: ${filename}`);
      const actual = artifacts[filename]?.sha256;
      if (!actual || actual !== expectedHash) {
        fail(`Formal manifest hash does not match bundled evidence: ${filename}`);
      }
    }
  }
  const manifest = {
    schema: 'SOLVEX_GITHUB_ACTIONS_EVIDENCE_MANIFEST_V1',
    bundle_kind: kind,
    source_commit_sha: commitSha,
    workflow_name: workflowName,
    workflow_run_id: String(runId),
    workflow_run_attempt: Number(runAttempt),
    verification_verdict: report.verdict,
    ...(report.activationGateStatus ? { activation_gate_status: report.activationGateStatus } : {}),
    ...(report.activationCorpus ? { activation_corpus: report.activationCorpus } : {}),
    ...(report.system46Verdict ? { system46_verdict: report.system46Verdict } : {}),
    ...(report.gate45 ? { gate_45: report.gate45 } : {}),
    ...(report.gate46Status ? { gate_46_status: report.gate46Status } : {}),
    artifacts
  };
  fs.writeFileSync(path.join(resolvedOutput, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

function main() {
  const root = process.cwd();
  const commitSha = process.env.GITHUB_SHA;
  const actualSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  if (commitSha !== actualSha) fail(`Workflow SHA ${commitSha} does not match checked-out commit ${actualSha}`);
  const kind = process.argv[2];
  const outputDir = path.join(root, 'ci-evidence-bundle', kind ?? 'invalid');
  const manifest = packageEvidence({
    root,
    outputDir,
    kind,
    commitSha,
    runId: process.env.GITHUB_RUN_ID,
    runAttempt: process.env.GITHUB_RUN_ATTEMPT,
    workflowName: process.env.GITHUB_WORKFLOW
  });
  console.log(`[EVIDENCE-BUNDLE] ${manifest.verification_verdict}: ${Object.keys(manifest.artifacts).length} files; source ${commitSha}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
