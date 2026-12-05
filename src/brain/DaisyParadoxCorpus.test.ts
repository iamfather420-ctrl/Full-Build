import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getDaisyParadoxCorpus, getDaisyParadoxReasoningComponents } from './DaisyParadoxCorpus';

test('Daisy reasoning corpus preserves 88 DFRL plus 32 DH records as 120 unique entries', () => {
  const corpus = getDaisyParadoxCorpus();
  assert.equal(corpus.length, 120);
  assert.equal(corpus.filter((item) => item.group === 'DFRL').length, 88);
  assert.equal(corpus.filter((item) => item.group === 'DH').length, 32);
  assert.equal(new Set(corpus.map((item) => item.id)).size, 120);
  assert.ok(corpus.every((item) => item.source_ref.length > 0));
});

test('generalized DFRL records remain explicitly classified as model-only', () => {
  const corpus = getDaisyParadoxCorpus();
  const generalized = corpus.filter((item) =>
    item.group === 'DFRL' && item.classification === 'GENERATED_GENERALIZED_MODEL'
  );
  assert.equal(generalized.length, 68);
  assert.ok(generalized.every((item) => item.declared_scope === 'MODEL_ONLY'));
});

test('all corpus entries enter the reasoning kernel as unverified paradox components', () => {
  const components = getDaisyParadoxReasoningComponents();
  assert.equal(components.length, 120);
  assert.ok(components.every((item) => item.kind === 'PARADOX'));
  assert.ok(components.every((item) => item.verified === false));
  assert.ok(components.every((item) => Boolean(item.provenance)));
});
