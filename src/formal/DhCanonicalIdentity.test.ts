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

test('the second 32-row source catalog is preserved without reusing its legacy DH-P IDs as identities', () => {
  const records = dhAlternateCatalogRecords();
  const summary = dhAlternateCatalogSummary();
  assert.equal(records.length, 32);
  assert.equal(summary.total_records, 32);
  assert.equal(summary.unique_catalog_record_ids, 32);
  assert.equal(summary.unique_source_case_ids, 32);
  assert.equal(summary.canonical_aliases, 19);
  assert.equal(summary.additional_candidates, 8);
  assert.equal(summary.theorem_or_conjecture_records, 5);

  assert.equal(dhAlternateRecordBySourceId('DH-P-015')?.name, 'Two Generals Problem');
  assert.equal(dhAlternateRecordByCanonicalId('DH-X-002')?.name, 'Two Generals Problem');
  assert.equal(dhAlternateRecordByCanonicalId('DH-X-002')?.admission_status, 'UNVALIDATED');
  assert.equal(dhAlternateRecordByCanonicalId('DH-X-006')?.expected_result, 'sat');
  assert.equal(dhAlternateRecordByCanonicalId('DH-X-006')?.scope, 'MODEL_VERIFIED_BOUNDED');
  assert.equal(dhAlternateRecordByCanonicalId('DH-P-005')?.name, 'Grelling-Nelson (Heterological Paradox)');
  assert.equal(dhAlternateRecordByCanonicalId('DH-P-029')?.name, "Zeno's Arrow Paradox");
  assert.equal(dhAlternateRecordByCanonicalId('DH-P-030')?.name, "Zeno's Dichotomy (Runner at the Track)");
  assert.equal(dhAlternateRecordByCanonicalId('MATH-X-001')?.name, 'Pigeonhole Collision Theorem');

  const candidateIds = records.filter((item) => item.classification === 'ADDITIONAL_CANDIDATE').map((item) => item.canonical_case_id);
  assert.equal(new Set(candidateIds).size, 8);
  assert.ok(candidateIds.every((id) => /^DH-X-\d{3}$/.test(id)));
  const theoremIds = records.filter((item) => item.classification === 'THEOREM_OR_CONJECTURE').map((item) => item.canonical_case_id);
  assert.equal(new Set(theoremIds).size, 5);
  assert.ok(theoremIds.every((id) => /^MATH-X-\d{3}$/.test(id)));
  assert.ok(records.every((item) => item.formal_validation_status === 'NOT_RUN'));

  for (const item of records.filter((record) => record.classification === 'CANONICAL_ALIAS')) {
    const canonical = dhIdentityById(item.canonical_case_id);
    assert.ok(canonical, `missing canonical identity for ${item.catalog_record_id}`);
    assert.equal(
      paradoxFamilyKey(item.name),
      paradoxFamilyKey(canonical.public_name),
      `alternate alias mismatch: ${item.source_case_id} -> ${item.canonical_case_id}`,
    );
  }
});
