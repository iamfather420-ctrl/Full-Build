import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DaisyActivationGate, DaisyActivationAuthorization } from './DaisyActivationGate';
import type { DaisyActivationGateRecord } from './DaisyActivationGate';

const sourceCommit = 'a'.repeat(40);
const verificationRoot = 'b'.repeat(64);
const runEvidence = 'c'.repeat(64);
const certificateSha = 'd'.repeat(64);

function signedAuthorization(schema = 'SOLVEX_DAISY_ACTIVATION_AUTHORIZATION_V2') {
  const keys = generateKeyPairSync('ed25519');
  const issuedAt = new Date().toISOString();
  const authorizationBase = {
    authorized_by: 'human-root-test',
    issued_at: issuedAt,
    source_commit_sha: sourceCommit,
    verification_root_sha256: verificationRoot,
    run_evidence_sha256: runEvidence,
    consensus_certificate_sha256: certificateSha
  };
  const payload = JSON.stringify({
    schema,
    authorized_by: authorizationBase.authorized_by,
    issued_at: issuedAt,
    source_commit_sha: sourceCommit,
    verification_root_sha256: verificationRoot,
    run_evidence_sha256: runEvidence,
    consensus_certificate_sha256: certificateSha
  });
  const authorization: DaisyActivationAuthorization = {
    ...authorizationBase,
    signature_base64: sign(null, Buffer.from(payload, 'utf8'), keys.privateKey).toString('base64')
  };
  return {
    authorization,
    publicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString()
  };
}

test('human-root activation signature binds the exact 3-of-3 certificate hash', () => {
  const previous = process.env.SOLVEX_ACTIVATION_ROOT_PUBLIC_KEY;
  const { authorization, publicKey } = signedAuthorization();
  process.env.SOLVEX_ACTIVATION_ROOT_PUBLIC_KEY = publicKey;
  try {
    assert.equal(
      DaisyActivationGate.verifyAuthorization(authorization, sourceCommit, verificationRoot, runEvidence),
      true
    );
    assert.equal(
      DaisyActivationGate.verifyAuthorization(
        { ...authorization, consensus_certificate_sha256: 'e'.repeat(64) },
        sourceCommit,
        verificationRoot,
        runEvidence
      ),
      false
    );
  } finally {
    if (previous === undefined) delete process.env.SOLVEX_ACTIVATION_ROOT_PUBLIC_KEY;
    else process.env.SOLVEX_ACTIVATION_ROOT_PUBLIC_KEY = previous;
  }
});

test('rejects legacy human-root signatures that do not bind a consensus certificate', () => {
  const previous = process.env.SOLVEX_ACTIVATION_ROOT_PUBLIC_KEY;
  const { authorization, publicKey } = signedAuthorization('SOLVEX_DAISY_ACTIVATION_AUTHORIZATION_V1');
  process.env.SOLVEX_ACTIVATION_ROOT_PUBLIC_KEY = publicKey;
  try {
    assert.equal(
      DaisyActivationGate.verifyAuthorization(authorization, sourceCommit, verificationRoot, runEvidence),
      false
    );
  } finally {
    if (previous === undefined) delete process.env.SOLVEX_ACTIVATION_ROOT_PUBLIC_KEY;
    else process.env.SOLVEX_ACTIVATION_ROOT_PUBLIC_KEY = previous;
  }
});

test('rejects a missing consensus certificate hash even when all other authorization fields are present', () => {
  const previous = process.env.SOLVEX_ACTIVATION_ROOT_PUBLIC_KEY;
  const { authorization, publicKey } = signedAuthorization();
  process.env.SOLVEX_ACTIVATION_ROOT_PUBLIC_KEY = publicKey;
  try {
    assert.equal(
      DaisyActivationGate.verifyAuthorization(
        { ...authorization, consensus_certificate_sha256: '' },
        sourceCommit,
        verificationRoot,
        runEvidence
      ),
      false
    );
  } finally {
    if (previous === undefined) delete process.env.SOLVEX_ACTIVATION_ROOT_PUBLIC_KEY;
    else process.env.SOLVEX_ACTIVATION_ROOT_PUBLIC_KEY = previous;
  }
});


test('reads a blocked activation artifact from disk in ESM without promoting it', () => {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousPath = process.env.DAISY_BRAIN_ACTIVATION_GATE_PATH;
  const directory = mkdtempSync(path.join(tmpdir(), 'daisy-activation-gate-'));
  const artifactPath = path.join(directory, 'gate.json');
  const record: DaisyActivationGateRecord = {
    schema_version: '1.0.0',
    status: 'BLOCKED',
    reason: 'test artifact remains blocked',
    corpus: {
      total_required: 120,
      dfrl_required: 88,
      dh_required: 32,
      executed: 120,
      deterministic_replays: 120,
      unknown: 0,
      errors: 0,
    },
    adversarial_verification: {
      passed: true,
      dfrl_mutation: true,
      dfrl_failure_injection: true,
      dfrl_tamper_alarm: true,
      dh_smt_mutation: true,
      dh_failure_injection: true,
      dh_artifact_tamper: true,
      contract_hash_integrity: true,
      source_hash_integrity: true,
      replay_integrity: true,
    },
    mandatory_gates: {
      total: 46,
      observed: 46,
      passed: 42,
      failed: 0,
      blocked: 3,
      external_provider_required: 1,
      non_passed: 4,
    },
    verification_root_sha256: verificationRoot,
    corpus_root_sha256: verificationRoot,
    run_evidence_sha256: runEvidence,
    source_commit_sha: sourceCommit,
    generated_at: new Date().toISOString(),
  };

  writeFileSync(artifactPath, JSON.stringify(record), 'utf8');
  process.env.NODE_ENV = 'production';
  process.env.DAISY_BRAIN_ACTIVATION_GATE_PATH = artifactPath;
  DaisyActivationGate.setRecord(null);
  try {
    const loaded = DaisyActivationGate.read();
    assert.deepEqual(loaded, record);
    assert.equal(loaded?.status, 'BLOCKED');
    assert.equal(DaisyActivationGate.isActive(), false);
  } finally {
    DaisyActivationGate.setRecord(null);
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousPath === undefined) delete process.env.DAISY_BRAIN_ACTIVATION_GATE_PATH;
    else process.env.DAISY_BRAIN_ACTIVATION_GATE_PATH = previousPath;
    rmSync(directory, { recursive: true, force: true });
  }
});
