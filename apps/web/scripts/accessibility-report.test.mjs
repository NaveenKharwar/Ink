import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criteria, evaluate } from './accessibility-report.mjs';

test('a clean scan alone does not claim conformance', () => {
  const result = evaluate([{ state: 'sign-in', profile: 'paper', violations: [], incomplete: [] }]);
  assert.equal(result.eligibleForReview, false);
  assert.equal(result.criteria.length, 55);
  assert.ok(result.criteria.every(row => row.status === 'review'));
});

test('violations override manual pass and unresolved criteria require review', () => {
  const result = evaluate([{ state: 'sign-in', profile: 'paper', violations: [{ id: 'label', tags: ['wcag332'], targets: [['#input']] }], incomplete: [] }], { '3.3.2': { status: 'pass', evidence: 'reviewed labels' }, '1.2.4': { status: 'inapplicable', evidence: '' } });
  assert.equal(result.criteria.find(row => row.id === '3.3.2').status, 'fail');
  assert.equal(result.criteria.find(row => row.id === '1.2.4').status, 'review');
});

test('missing checkpoints and inconclusive results remain visible', () => {
  const result = evaluate([{
    state: 'sign-in',
    profile: 'paper',
    expectedProfiles: ['paper', 'night'],
    violations: [{ id: 'unmapped', tags: ['wcag2aa'], targets: [['#a']] }],
    incomplete: [{ id: 'color-contrast', tags: ['wcag143'], targets: [['#b']] }]
  }]);
  assert.equal(result.missing.length, 15);
  assert.deepEqual(result.unresolved, [{ state: 'sign-in', profile: 'paper', rule: 'unmapped', targets: [['#a']] }]);
  assert.equal(result.incomplete[0].rule.id, 'color-contrast');
  assert.equal(result.eligibleForReview, false);
});
