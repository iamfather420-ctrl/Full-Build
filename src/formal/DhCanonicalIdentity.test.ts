import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  dhAlternateCatalogRecords,
  dhAlternateCatalogSummary,
  dhAlternateRecordByCanonicalId,
  dhAlternateRecordBySourceId,
  dhIdentityById,
  dhIdentityConflicts,
  dhIdentityRecords,
  idsForFamily,
  paradoxFamilyKey,
} from './DhCanonicalIdentity';

test('the bootstrap registry and authoritative formal contracts share all 32 canonical DH identities', () => {
  const records = dhIdentityRecords();
  assert.equal(records.length, 32);
  assert.equal(new Set(records.map((item) => item.case_id)).size, 32);
  assert.equal(dhIdentityConflicts().length, 0);

  const byId = new Map(records.map((item) => [item.case_id, item]));
  assert.equal(byId.get('DH-P-005')?.public_name, 'Grelling-Nelson Paradox');
  assert.equal(byId.get('DH-P-005')?.authoritative_name, 'Grelling-Nelson Paradox');
  assert.equal(byId.get('DH-P-006')?.public_name, 'Curry Paradox');
  assert.equal(byId.get('DH-P-006')?.authoritative_name, 'Curry Paradox');
  assert.equal(byId.get('DH-P-009')?.public_name, 'Burali-Forti Paradox');
  assert.equal(byId.get('DH-P-009')?.authoritative_name, 'Burali-Forti Paradox');
  assert.equal(dhIdentityById('DH-P-006')?.same_identity, true);

  assert.deepEqual(idsForFamily('curry'), { public_ids: ['DH-P-006'], authoritative_ids: ['DH-P-006'] });
  assert.deepEqual(idsForFamily('grelling'), { public_ids: ['DH-P-005'], authoritative_ids: ['DH-P-005'] });
  assert.deepEqual(idsForFamily('burali'), { public_ids: ['DH-P-009'], authoritative_ids: ['DH-P-009'] });

  for (const record of records) {
    assert.equal(paradoxFamilyKey(record.public_name), paradoxFamilyKey(record.authoritative_name), record.case_id);
    assert.notEqual(record.public_name, '');
    assert.notEqual(record.authoritative_name, '');
  }
});
