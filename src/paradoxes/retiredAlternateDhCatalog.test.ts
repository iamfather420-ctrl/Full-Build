import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AUTHORITATIVE_32_DH_CONTRACTS } from '../formal/dhAuthoritativeFormalContracts';
import { dhIdentityConflicts, dhIdentityRecords } from '../formal/DhCanonicalIdentity';
import { DH_BOOTSTRAP_PARADOXES } from './DHBootstrapParadoxRegistry';
import { ParadoxRegistry } from './ParadoxRegistry';
import { dhIdentityCollisions } from './paradoxCandidateIntake';
import { RETIRED_ALTERNATE_DH_CATALOG, retiredDhByClass } from './retiredAlternateDhCatalog';

const REQUIRED_CANONICAL_NAMES: Record<string, string> = {
  'DH-P-001': 'Achilles and the Tortoise',
  'DH-P-002': 'Russell Set Paradox',
  'DH-P-003': 'Barber Paradox',
  'DH-P-004': 'Liar Paradox',
  'DH-P-005': 'Grelling-Nelson Paradox',
  'DH-P-006': 'Curry Paradox',
  'DH-P-007': 'Berry Paradox',
  'DH-P-008': 'Richard Paradox',
  'DH-P-009': 'Burali-Forti Paradox',
  'DH-P-010': 'Cantor Paradox',
  'DH-P-011': 'Sorites Paradox',
  'DH-P-012': 'Ship of Theseus',
  'DH-P-013': 'Grandfather Paradox',
  'DH-P-014': 'Bootstrap Paradox',
  'DH-P-015': 'Raven Paradox (Hempel)',
  'DH-P-016': 'Goodman New Riddle of Induction (Grue)',
  'DH-P-017': 'Newcomb Problem',
  'DH-P-018': 'Prisoner Dilemma',
  'DH-P-019': 'Simpson Paradox',
  'DH-P-020': 'Monty Hall Problem',
  'DH-P-021': 'Birthday Paradox',
  'DH-P-022': 'Banach-Tarski Paradox',
  'DH-P-023': 'Gabriel Horn (Torricelli Trumpet)',
  'DH-P-024': 'Olbers Paradox',
  'DH-P-025': 'Fermi Paradox',
  'DH-P-026': 'Twin Paradox',
  'DH-P-027': 'EPR Paradox',
  'DH-P-028': 'Schrodinger Cat Paradox',
  'DH-P-029': 'Zeno Arrow Paradox',
  'DH-P-030': 'Zeno Dichotomy Paradox',
  'DH-P-031': 'Braess Paradox',
  'DH-P-032': 'Byzantine Generals Paradox',
};

test('the live DH registry, bootstrap, and contracts share one 32-id identity', () => {
  assert.equal(DH_BOOTSTRAP_PARADOXES.length, 32);
  assert.equal(AUTHORITATIVE_32_DH_CONTRACTS.length, 32);
  assert.equal(dhIdentityConflicts().length, 0);
  assert.equal(dhIdentityCollisions().length, 0);
  const live = ParadoxRegistry.getInstance().getAllParadoxes();
  assert.equal(live.length, 32);
  assert.deepEqual(live.map((item) => item.code), DH_BOOTSTRAP_PARADOXES.map((item) => item.code));
  assert.deepEqual(live.map((item) => item.name), DH_BOOTSTRAP_PARADOXES.map((item) => item.name));
  assert.deepEqual(live.map((item) => item.name), dhIdentityRecords().map((item) => item.public_name));
  for (const [caseId, name] of Object.entries(REQUIRED_CANONICAL_NAMES)) {
    assert.equal(live.find((item) => item.code === caseId)?.name, name, caseId);
    assert.equal(AUTHORITATIVE_32_DH_CONTRACTS.find((item) => item.case_id === caseId)?.name, name, caseId);
  }
  assert.equal(live.some((item) => /yablo|collatz|goldbach|riemann/i.test(item.name)), false);
});

test('retired alternate rows keep provenance and stay out of the live corpus', () => {
  assert.equal(RETIRED_ALTERNATE_DH_CATALOG.length, 32);
  assert.equal(RETIRED_ALTERNATE_DH_CATALOG.every((item) => item.admitted_to_live_corpus === false), true);
  assert.equal(retiredDhByClass('CANONICAL_ALIAS').length, 19);
  assert.equal(retiredDhByClass('DISTINCT_PARADOX_CANDIDATE').length, 8);
  assert.equal(retiredDhByClass('THEOREM_OR_CONJECTURE').length, 5);
  const liveNames = ParadoxRegistry.getInstance().getAllParadoxes().map((item) => item.name);
  for (const retired of retiredDhByClass('DISTINCT_PARADOX_CANDIDATE')) {
    assert.equal(retired.canonical_case_id, null);
    assert.equal(liveNames.includes(retired.source_name), false, retired.source_name);
  }
  for (const retired of retiredDhByClass('THEOREM_OR_CONJECTURE')) {
    assert.equal(liveNames.includes(retired.source_name), false, retired.source_name);
  }
  assert.equal(RETIRED_ALTERNATE_DH_CATALOG.find((item) => item.source_case_id === 'DH-P-006')?.canonical_case_id, 'DH-P-009');
  assert.equal(RETIRED_ALTERNATE_DH_CATALOG.find((item) => item.source_case_id === 'DH-P-005')?.canonical_case_id, 'DH-P-006');
  assert.equal(AUTHORITATIVE_32_DH_CONTRACTS.length, 32);
});
