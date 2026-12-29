import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate } from './accessibility-report.mjs';

const scriptPath = fileURLToPath(new URL('./accessibility-report.mjs', import.meta.url));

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

test('CLI fails explicitly when the scan directory has no accessibility results', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-a11y-empty-'));
  try {
    const emptyDir = path.join(tmpDir, 'empty-results');
    fs.mkdirSync(emptyDir);
    const run = spawnSync(process.execPath, [scriptPath, emptyDir], { cwd: tmpDir, encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /Missing accessibility scan evidence: found 0 accessibility-\*\.json files/);
    const report = JSON.parse(fs.readFileSync(path.join(tmpDir, 'test-results', 'conformance-report.json'), 'utf8'));
    assert.equal(report.scans, 0);
    assert.equal(report.eligibleForReview, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CLI exits zero when accessibility scan files are present', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-a11y-present-'));
  try {
    const resultsDir = path.join(tmpDir, 'results');
    fs.mkdirSync(resultsDir);
    fs.writeFileSync(path.join(resultsDir, 'accessibility-sign-in.json'), JSON.stringify({
      state: 'sign-in',
      profile: 'paper 390px',
      expectedProfiles: ['paper 390px'],
      violations: [],
      incomplete: []
    }));
    const run = spawnSync(process.execPath, [scriptPath, resultsDir], { cwd: tmpDir, encoding: 'utf8' });
    assert.equal(run.status, 0);
    assert.match(run.stdout, /1 scans; 0 failing criteria; 55 criteria require review\./);
    const report = JSON.parse(fs.readFileSync(path.join(tmpDir, 'test-results', 'conformance-report.json'), 'utf8'));
    assert.equal(report.scans, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
