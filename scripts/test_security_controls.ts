import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { IndependentModelOracle } from '../src/security/IndependentModelOracle';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IsolatedExecutionSandbox } from '../src/security/IsolatedExecutionSandbox';
import { MemorySafetyInstrumentation } from '../src/security/MemorySafetyInstrumentation';
import { PersistentProofStore } from '../src/security/PersistentProofStore';
import { TenantCrypto } from '../src/security/TenantCrypto';
import { spawnSync } from 'node:child_process';

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'solvex-security-'));
  try {
    const tenant = new TenantCrypto('test-root-key-material-at-least-32-bytes-long');
    const encrypted = tenant.encrypt('tenant-a', 'secret-payload');
    assert.equal(tenant.decrypt('tenant-a', encrypted), 'secret-payload');
    assert.throws(() => tenant.decrypt('tenant-b', encrypted), /Cross-tenant access denied/);
    const guestTenantId = 'guest:b929d110-3b40-45fc-9d6d-0160207c9fa4';
    const guestEncrypted = tenant.encrypt(guestTenantId, 'guest-payload');
    assert.equal(tenant.decrypt(guestTenantId, guestEncrypted), 'guest-payload');
    assert.throws(() => tenant.decrypt('guest:another-tenant', guestEncrypted), /Cross-tenant access denied/);
    const namedTenantId = 'tenant:live-enterprise-acceptance';
    const namedEncrypted = tenant.encrypt(namedTenantId, 'named-tenant-payload');
    assert.equal(tenant.decrypt(namedTenantId, namedEncrypted), 'named-tenant-payload');
    assert.throws(() => tenant.encrypt('untrusted:tenant', 'rejected'), /Invalid tenant identifier/);
    const tampered = { ...encrypted, ciphertext: Buffer.from('tampered').toString('base64') };
    assert.throws(() => tenant.decrypt('tenant-a', tampered), /Unsupported state|authenticate|unable/i);

    const proofs = new PersistentProofStore(root, 'test-proof-hmac-key-material-at-least-32-bytes');
    const saved = await proofs.put('proof-1', 'tenant-a', { verdict: 'PARTIAL', evidence: ['test'] });
    assert.equal((await proofs.get('proof-1', 'tenant-a')).payloadSha256, saved.payloadSha256);
    await assert.rejects(() => proofs.get('proof-1', 'tenant-b'));
    const proofPath = join(root, 'tenant-a', 'proof-1.proof.json');
    const envelope = JSON.parse(await readFile(proofPath, 'utf8'));
    envelope.payload.verdict = 'VERIFIED';
    await writeFile(proofPath, JSON.stringify(envelope));
    await assert.rejects(() => proofs.get('proof-1', 'tenant-a'), /integrity|tenant binding/i);

    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const oraclePayloadHash = createHash('sha256').update('oracle-test-input').digest('hex');
    const oracleFields = { oracleId: 'test-oracle', modelId: 'independent-test-model', inputSha256: oraclePayloadHash, verdict: 'ACCEPT' as const, rationaleSha256: createHash('sha256').update('rationale').digest('hex'), rationale: 'rationale' };
    const oracleCanonical = [oracleFields.oracleId, oracleFields.modelId, oracleFields.inputSha256, oracleFields.verdict, oracleFields.rationaleSha256].join('\n');
    const attestation = { ...oracleFields, signature: sign(null, Buffer.from(oracleCanonical), privateKey).toString('base64') };
    assert.equal(IndependentModelOracle.verifyAttestation(attestation, 'test-oracle', oraclePayloadHash, publicKey.export({ type: 'spki', format: 'pem' }).toString()), true);
    assert.equal(IndependentModelOracle.verifyAttestation({ ...attestation, verdict: 'REJECT' }, 'test-oracle', oraclePayloadHash, publicKey.export({ type: 'spki', format: 'pem' }).toString()), false);
    assert.equal(IndependentModelOracle.verifyAttestation({ ...attestation, rationale: 'tampered rationale' }, 'test-oracle', oraclePayloadHash, publicKey.export({ type: 'spki', format: 'pem' }).toString()), false);

    const snapshot = await MemorySafetyInstrumentation.snapshot(512 * 1024 * 1024);
    assert.equal(typeof snapshot.rssBytes, 'number');
    assert.equal(typeof snapshot.withinLimit, 'boolean');
    assert.equal(typeof snapshot.instrumentationAvailable, 'boolean');

    await assert.rejects(
      () => IsolatedExecutionSandbox.execute('node:latest', ['/bin/true'], ''),
      /pinned by immutable sha256 digest/
    );
    const containerPolicy = spawnSync(process.execPath, ['--test', 'scripts/test_kinetic_container_policy.mjs'], { stdio: 'inherit' });
    assert.equal(containerPolicy.status, 0);
    const weightPolicy = spawnSync('python3', ['scripts/test_model_weight_checksums.py'], { stdio: 'inherit' });
    assert.equal(weightPolicy.status, 0);
    const supplyChain = spawnSync(process.execPath, ['--test', 'scripts/test_github_actions_supply_chain.mjs'], { stdio: 'inherit' });
    assert.equal(supplyChain.status, 0);
    console.log('Security controls tests passed: tenant AAD isolation, proof integrity/tamper detection, memory telemetry, Ed25519 oracle signature validation, sandbox digest pinning, Kinetic container policy, interim model weight checksums, and GitHub Actions supply-chain policy.');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
