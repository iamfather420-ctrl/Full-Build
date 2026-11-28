import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createHmac } from 'node:crypto';
import { AgateNodeIdentityService, AGATE_IDENTITY_HEADER_LENGTH, type AgateDbPool } from './AgateNodeIdentity';

const service = new AgateNodeIdentityService({} as AgateDbPool, 'tenant-acme', '11'.repeat(32));
const secret = '22'.repeat(32);

test('AGATE header is exactly 380 ASCII characters and starts with AGATE', () => {
  const header = service.createHeader({
    companyName: 'Acme Corporation', nodeId: 'NODE-01', solutionId: 'SOL-001',
    keyId: 'KEY-abc123', nodeSecretHex: secret, timestamp: 1800000000,
    nonce: 'a'.repeat(32)
  });
  assert.equal(header.length, AGATE_IDENTITY_HEADER_LENGTH);
  assert.equal(Buffer.byteLength(header, 'ascii'), 380);
  assert.equal(header.slice(0, 5), 'AGATE');
  assert.ok(header.includes('COMPANY=Acme Corporation'));
  assert.ok(header.includes('NODE=NODE-01'));
  assert.ok(header.includes('SOLUTION=SOL-001'));
});

test('AGATE HMAC binds the company, node, solution, key, timestamp and nonce', () => {
  const header = service.createHeader({
    companyName: 'Acme Corporation', nodeId: 'NODE-01', solutionId: 'SOL-001',
    keyId: 'KEY-abc123', nodeSecretHex: secret, timestamp: 1800000000,
    nonce: 'b'.repeat(32)
  });
  const fields = header.trimEnd().split('|');
  const suppliedMac = fields.at(-1)?.slice('MAC='.length);
  const body = fields.slice(0, -1).join('|');
  const expectedMac = createHmac('sha256', Buffer.from(secret, 'hex')).update(body, 'ascii').digest('hex');
  assert.equal(suppliedMac, expectedMac);
});

test('invalid node identity and malformed secret fail closed', () => {
  assert.throws(() => service.createHeader({
    companyName: 'Acme Corporation', nodeId: 'COMPUTER-1', solutionId: 'SOL-001',
    keyId: 'KEY-abc123', nodeSecretHex: secret
  }), /AGATE_BLOCKED:NODE_ID_INVALID/);
  assert.throws(() => service.createHeader({
    companyName: 'Acme Corporation', nodeId: 'NODE-01', solutionId: 'SOL-001',
    keyId: 'KEY-abc123', nodeSecretHex: 'not-a-key'
  }), /AGATE_BLOCKED:NODE_SECRET_INVALID/);
});

test('invalid company values are rejected rather than truncated', () => {
  assert.throws(() => service.createHeader({
    companyName: 'A'.repeat(81), nodeId: 'NODE-01', solutionId: 'SOL-001',
    keyId: 'KEY-abc123', nodeSecretHex: secret
  }), /AGATE_BLOCKED:COMPANY_NAME_INVALID/);
});


test('node provisioning fails closed without an authoritative entitlement verifier', async () => {
  await assert.rejects(
    service.provisionNode({
      companyName: 'Acme Corporation',
      nodeId: 'NODE-01',
      solutionId: 'SOL-001'
    }),
    /AGATE_BLOCKED:AUTHORITATIVE_ENTITLEMENT_VERIFIER_UNAVAILABLE/
  );
});
