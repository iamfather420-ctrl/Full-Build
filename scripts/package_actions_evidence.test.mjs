import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { packageEvidence } from './package_actions_evidence.mjs';

const commitSha = 'a'.repeat(40);
const digest = value => createHash('sha256').update(value).digest('hex');

function writeJson(root, relativePath, value) {
  const file = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function makeTemp() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'actions-evidence-'));
  return { root, outputDir: path.join(root, 'bundle') };
}

function writeGateFixture(root, sequenceSha = commitSha) {
  const gates = Array.from({ length: 45 }, (_, index) => ({
    gate_id: `GATE-${String(index).padStart(2, '0')}`,
    status: index === 11 ? 'EXTERNAL_PROVIDER_REQUIRED' : 'PASSED'
  }));
  writeJson(root, 'artifacts/system-45-gates.json', {
    source_commit_sha: sequenceSha, total_gates: 45, observed_gates: 45, gates
  });
  writeJson(root, 'artifacts/system-46-closure-gate.json', {
    source_commit_sha: commitSha, sequence_gate_count: 45, total_gates: 1,
    gate: { gate_id: 'GATE-46', status: 'BLOCKED' }
  });
  writeJson(root, 'artifacts/daisy-54-node-execution.json', {
    registered_count: 54, total_nodes: 54,
    results: Array.from({ length: 54 }, (_, index) => ({ node_id: `NODE-${index}` }))
  });
  writeJson(root, 'artifacts/execution-gates.json', {
    commit_sha: commitSha, gates_total: 1, gates: [{ gate_id: 'GATE-00' }]
  });
}

function writeAuthoritativeFixture(root, badHash = false) {
  const dfrl = {
    executed: 88, deterministic_replays_matched: 88, unknown_count: 0, error_count: 0,
    verification_root_sha256: 'b'.repeat(64)
  };
  const dh = {
    executed: 32, replay_matches: 32, unknown_count: 0, error_count: 0,
    verification_root_sha256: 'c'.repeat(64)
  };
  const summary = {
    commit_sha: commitSha, source_commit_sha: commitSha, total_z3_executions: 120,
    expected_result_matches: 120, replay_matches: 120, distribution: { unknown: 0, error: 0 },
    subsystems: { dfrl: { root_hash: dfrl.verification_root_sha256 }, dh: { root_hash: dh.verification_root_sha256 } }
  };
  const system46 = {
    source_commit_sha: commitSha, total_gates: 46, overall_verdict: 'BLOCKED',
    gates: Array.from({ length: 46 }, (_, index) => ({ gate_id: `GATE-${index}`, status: 'BLOCKED' }))
  };
  const activation = {
    source_commit_sha: commitSha, commit_sha: commitSha, status: 'BLOCKED',
    corpus: {
      total_required: 120, dfrl_required: 88, dh_required: 32, executed: 120,
      deterministic_replays: 120, unknown: 0, errors: 0
    }
  };
  const execution = { commit_sha: commitSha, gates_total: 1, gates: [{ gate_id: 'GATE-00' }] };
  const aggregation = { source_commit_sha: commitSha, dfrl: { verification_root_sha256: dfrl.verification_root_sha256 }, dh: { verification_root_sha256: dh.verification_root_sha256 } };
  const runSummary = { source_commit_sha: commitSha, dfrl, dh };
  const files = {
    'formal-aggregation.json': aggregation,
    'z3-120-formal-verification-summary.json': summary,
    'daisy-brain-activation-gate.json': activation,
    'system-46-gates.json': system46,
    'execution-gates.json': execution,
    [`verify-120-aggregation-${commitSha.slice(0, 12)}.json`]: runSummary
  };
  // Separate authoritative-pipeline reports are valid evidence, but their
  // roots belong to a different verifier invocation than the 120-case summary.
  const standaloneDfrl = { ...dfrl, verification_root_sha256: 'd'.repeat(64) };
  const standaloneDh = { ...dh, verification_root_sha256: 'e'.repeat(64) };
  for (const [name, value] of Object.entries({
    'dfrl-88-verification.json': standaloneDfrl,
    'dh-bootstrap-32-verification.json': standaloneDh,
    ...files
  })) writeJson(root, `artifacts/${name}`, value);
  const artifactHashes = Object.fromEntries(
    Object.entries(files).map(([name]) => {
      const contents = fs.readFileSync(path.join(root, 'artifacts', name));
      return [name, badHash && name === 'z3-120-formal-verification-summary.json' ? '0'.repeat(64) : digest(contents)];
    })
  );
  writeJson(root, 'artifacts/formal-artifact-sha256.json', {
    schema: 'SOLVEX_DAISY_GENERATED_ARTIFACT_HASH_MANIFEST_V1',
    source_commit_sha: commitSha, artifact_sha256: artifactHashes, missing_expected_artifacts: []
  });
  for (const relativePath of [
    'DFRL-88-MACHINE-VERIFICATION-AUDIT.json',
    'enterprise-verification-report.json',
    'production-gate-evaluation.json'
  ]) writeJson(root, relativePath, { generated: true });
  fs.writeFileSync(path.join(root, 'DFRL-88-MACHINE-VERIFICATION-AUDIT.md'), 'audit\n');
}

const args = (root, outputDir, kind) => ({
  root, outputDir, kind, commitSha, runId: '12345', runAttempt: '2', workflowName: 'Test workflow'
});

test('packages exact 45/46 evidence and records blocked and external-provider states', () => {
  const { root, outputDir } = makeTemp();
  try {
    writeGateFixture(root);
    const manifest = packageEvidence(args(root, outputDir, 'gates'));
    assert.equal(manifest.verification_verdict, 'BLOCKED_OR_EXTERNAL_PROVIDER_REQUIRED');
    assert.equal(manifest.gate_45.externalProviderRequired, 1);
    assert.equal(manifest.gate_46_status, 'BLOCKED');
    assert.equal(Object.keys(manifest.artifacts).length, 4);
    for (const entry of Object.values(manifest.artifacts)) assert.match(entry.sha256, /^[a-f0-9]{64}$/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(outputDir, 'manifest.json'), 'utf8')).source_commit_sha, commitSha);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects source-commit mismatches and invalid formal SHA-256 evidence', () => {
  const mismatch = makeTemp();
  try {
    writeGateFixture(mismatch.root, 'f'.repeat(40));
    assert.throws(() => packageEvidence(args(mismatch.root, mismatch.outputDir, 'gates')), /not bound to source commit/);
  } finally {
    fs.rmSync(mismatch.root, { recursive: true, force: true });
  }

  const badHash = makeTemp();
  try {
    writeAuthoritativeFixture(badHash.root, true);
    assert.throws(() => packageEvidence(args(badHash.root, badHash.outputDir, 'authoritative')), /hash does not match bundled evidence/);
  } finally {
    fs.rmSync(badHash.root, { recursive: true, force: true });
  }
});

test('rejects missing and malformed required evidence with a clear path', () => {
  const { root, outputDir } = makeTemp();
  try {
    writeGateFixture(root);
    fs.rmSync(path.join(root, 'artifacts/system-46-closure-gate.json'));
    assert.throws(() => packageEvidence(args(root, outputDir, 'gates')), /Required evidence is missing: artifacts\/system-46-closure-gate.json/);
    fs.writeFileSync(path.join(root, 'artifacts/system-46-closure-gate.json'), '{broken');
    assert.throws(() => packageEvidence(args(root, outputDir, 'gates')), /not valid JSON/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('packages the 120-case evidence while preserving a blocked activation verdict', () => {
  const { root, outputDir } = makeTemp();
  try {
    writeAuthoritativeFixture(root);
    const manifest = packageEvidence(args(root, outputDir, 'authoritative'));
    assert.equal(manifest.verification_verdict, 'PASSED_120_CASES');
    assert.equal(manifest.activation_gate_status, 'BLOCKED');
    assert.equal(Object.keys(manifest.artifacts).length, 13);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects same-run aggregation roots that disagree with the 120-case summary', () => {
  const { root, outputDir } = makeTemp();
  try {
    writeAuthoritativeFixture(root);
    const aggregationPath = path.join(root, 'artifacts/verify-120-aggregation-aaaaaaaaaaaa.json');
    const aggregation = JSON.parse(fs.readFileSync(aggregationPath, 'utf8'));
    aggregation.dh.verification_root_sha256 = 'f'.repeat(64);
    writeJson(root, 'artifacts/verify-120-aggregation-aaaaaaaaaaaa.json', aggregation);
    const hashManifestPath = path.join(root, 'artifacts/formal-artifact-sha256.json');
    const hashManifest = JSON.parse(fs.readFileSync(hashManifestPath, 'utf8'));
    hashManifest.artifact_sha256['verify-120-aggregation-aaaaaaaaaaaa.json'] =
      digest(fs.readFileSync(aggregationPath));
    writeJson(root, 'artifacts/formal-artifact-sha256.json', hashManifest);

    assert.throws(
      () => packageEvidence(args(root, outputDir, 'authoritative')),
      /DFRL\/DH verifier roots are missing or disagree with the 120-case summary/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('marks incomplete case counts failed without discarding valid evidence', () => {
  const { root, outputDir } = makeTemp();
  try {
    writeAuthoritativeFixture(root);
    const summaryPath = path.join(root, 'artifacts/z3-120-formal-verification-summary.json');
    const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
    summary.replay_matches = 119;
    writeJson(root, 'artifacts/z3-120-formal-verification-summary.json', summary);
    const hashManifestPath = path.join(root, 'artifacts/formal-artifact-sha256.json');
    const hashManifest = JSON.parse(fs.readFileSync(hashManifestPath, 'utf8'));
    hashManifest.artifact_sha256['z3-120-formal-verification-summary.json'] =
      digest(fs.readFileSync(summaryPath));
    writeJson(root, 'artifacts/formal-artifact-sha256.json', hashManifest);

    const manifest = packageEvidence(args(root, outputDir, 'authoritative'));
    assert.equal(manifest.verification_verdict, 'FAILED_120_CASES');
    assert.equal(fs.existsSync(path.join(outputDir, 'z3-120-formal-verification-summary.json')), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
