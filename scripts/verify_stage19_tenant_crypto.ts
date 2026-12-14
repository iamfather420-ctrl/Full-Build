import assert from 'node:assert/strict';
import { TenantCrypto } from '../src/security/TenantCrypto.ts';

const crypto = new TenantCrypto('stage19-disposable-tenant-crypto-root-key-32-bytes-minimum');
const tenantA = 'tenant-enterprise-demo';
const tenantB = 'tenant-isolation-test-b';
const plaintext = 'stage19 tenant crypto isolation fixture';

const record = crypto.encrypt(tenantA, plaintext);
assert.equal(crypto.decrypt(tenantA, record), plaintext, 'same-tenant decrypt must succeed');
assert.throws(
  () => crypto.decrypt(tenantB, record),
  /Cross-tenant access denied/,
  'cross-tenant decrypt must be rejected before plaintext release',
);

const tampered = { ...record, tenantId: tenantB };
assert.throws(
  () => crypto.decrypt(tenantB, tampered),
  /Unsupported state|auth|authenticate|Unsupported state or unable to authenticate data|Cross-tenant access denied/,
  'tenant-bound AAD/key derivation must reject a tenant-swapped record',
);

console.log(JSON.stringify({
  same_tenant_decrypt: 'PASS',
  cross_tenant_ciphertext_rejection: 'PASS',
  tampered_tenant_binding_rejection: 'PASS',
  root_key: 'SYNTHETIC_TEST_ONLY',
}));
