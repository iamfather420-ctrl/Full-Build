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


test('provisioning uses the scoped AGATE role and nonce replay is rejected', async () => {
  let stored: import('./AgateNodeIdentity').AgateNodeRecord | null = null;
  let consumedNonce: string | null = null;
  const statements: string[] = [];
  const pool = {
    async connect() {
      return {
        async query(sql: string, values: unknown[] = []) {
          statements.push(sql);
          if (sql.includes('SELECT rolbypassrls, rolsuper')) {
            return { rows: [{ rolbypassrls: false, rolsuper: false }], rowCount: 1 };
          }
          if (sql.startsWith('INSERT INTO agate.agate_node_identities')) {
            const record: import('./AgateNodeIdentity').AgateNodeRecord = {
              tenant_id: 'tenant-acme',
              node_id: String(values[0]),
              company_name: String(values[1]),
              solution_id: String(values[2]),
              key_id: String(values[3]),
              wrapped_key_iv: String(values[4]),
              wrapped_key_tag: String(values[5]),
              wrapped_key_ciphertext: String(values[6]),
              status: 'ACTIVE',
            };
            stored = record;
            return { rows: [{ node_id: record.node_id }], rowCount: 1 };
          }
          if (sql.includes('FROM agate.agate_node_identities') && sql.includes('FOR UPDATE')) {
            return { rows: stored ? [stored] : [], rowCount: stored ? 1 : 0 };
          }
          if (sql.startsWith('INSERT INTO agate.agate_node_nonces')) {
            const nonce = String(values[1]);
            if (consumedNonce === nonce) return { rows: [], rowCount: 0 };
            consumedNonce = nonce;
            return { rows: [{ nonce }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
    },
  } as unknown as AgateDbPool;
  const verifier = {
    async assertEntitled(input: { tenantId: string; companyName: string; solutionId: string; nodeId: string }) {
      assert.deepEqual(input, {
        tenantId: 'tenant-acme',
        companyName: 'Acme Corporation',
        solutionId: 'SOL-001',
        nodeId: 'NODE-01',
      });
    },
  };
  const service = new AgateNodeIdentityService(pool, 'tenant-acme', '11'.repeat(32), verifier);
  const provisioned = await service.provisionNode({
    companyName: 'Acme Corporation',
    nodeId: 'NODE-01',
    solutionId: 'SOL-001',
  });
  assert.equal(provisioned.one_time_node_secret.length, 64);
  assert.ok(statements.includes('SET LOCAL ROLE solvex_agate_runtime'));
  const header = service.createHeader({
    companyName: provisioned.company_name,
    nodeId: provisioned.node_id,
    solutionId: provisioned.solution_id,
    keyId: provisioned.key_id,
    nodeSecretHex: provisioned.one_time_node_secret,
  });
  const verified = await service.verifyAndConsume(Buffer.from(header, 'ascii'), {
    nodeId: 'NODE-01',
    solutionId: 'SOL-001',
  });
  assert.equal(verified.company_name, 'Acme Corporation');
  await assert.rejects(
    service.verifyAndConsume(Buffer.from(header, 'ascii'), { nodeId: 'NODE-01', solutionId: 'SOL-001' }),
    /AGATE_BLOCKED:REPLAY_DETECTED/,
  );
});
