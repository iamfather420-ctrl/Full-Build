import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  dhIdentityById,
  dhIdentityConflicts,
  dhIdentityRecords,
  idsForFamily,
  paradoxFamilyKey,
} from './DhCanonicalIdentity';

test('every DH identifier keeps both registry names and refuses a single identity when they differ', () => {
  const records = dhIdentityRecords();
  assert.equal(records.length, 32);
  assert.equal(new Set(records.map((item) => item.case_id)).size, 32);
  const conflicts = dhIdentityConflicts();
  const byId = new Map(records.map((item) => [item.case_id, item]));
  assert.equal(byId.get('DH-P-001')?.same_identity, true);
  assert.equal(paradoxFamilyKey(byId.get('DH-P-001')!.public_name), paradoxFamilyKey(byId.get('DH-P-001')!.authoritative_name));
  assert.equal(byId.get('DH-P-003')?.same_identity, true);
  assert.equal(byId.get('DH-P-005')?.public_name.includes('Curry'), true);
  assert.equal(byId.get('DH-P-005')?.authoritative_name.includes('Grelling'), true);
  assert.equal(byId.get('DH-P-005')?.same_identity, false);
  assert.equal(byId.get('DH-P-006')?.public_name.includes('Burali'), true);
  assert.equal(byId.get('DH-P-006')?.authoritative_name.includes('Curry'), true);
  assert.equal(byId.get('DH-P-006')?.same_identity, false);
  assert.equal(byId.get('DH-P-009')?.public_name.includes('Grelling'), true);
  assert.equal(byId.get('DH-P-009')?.authoritative_name.includes('Burali'), true);
  assert.equal(byId.get('DH-P-009')?.same_identity, false);
  assert.ok(conflicts.some((item) => item.case_id === 'DH-P-006'));
  assert.deepEqual(idsForFamily('curry'), { public_ids: ['DH-P-005'], authoritative_ids: ['DH-P-006'] });
  assert.deepEqual(idsForFamily('grelling'), { public_ids: ['DH-P-009'], authoritative_ids: ['DH-P-005'] });
  assert.deepEqual(idsForFamily('burali'), { public_ids: ['DH-P-006'], authoritative_ids: ['DH-P-009'] });
  const ambiguous = dhIdentityById('DH-P-006');
  assert.notEqual(ambiguous?.public_name, ambiguous?.authoritative_name);
  for (const record of records) {
    const same = paradoxFamilyKey(record.public_name) !== null
      && paradoxFamilyKey(record.public_name) === paradoxFamilyKey(record.authoritative_name);
    assert.equal(record.same_identity, same, record.case_id);
    assert.notEqual(record.public_name, '');
    assert.notEqual(record.authoritative_name, '');
  }
});
