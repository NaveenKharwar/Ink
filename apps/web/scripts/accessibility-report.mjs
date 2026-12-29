import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const A = ['1.1.1','1.2.1','1.2.2','1.2.3','1.3.1','1.3.2','1.3.3','1.4.1','1.4.2','2.1.1','2.1.2','2.1.4','2.2.1','2.2.2','2.3.1','2.4.1','2.4.2','2.4.3','2.4.4','2.5.1','2.5.2','2.5.3','2.5.4','3.1.1','3.2.1','3.2.2','3.2.6','3.3.1','3.3.2','3.3.7','4.1.2'];
const AA = ['1.2.4','1.2.5','1.3.4','1.3.5','1.4.3','1.4.4','1.4.5','1.4.10','1.4.11','1.4.12','1.4.13','2.4.5','2.4.6','2.4.7','2.4.11','2.5.7','2.5.8','3.1.2','3.2.3','3.2.4','3.3.3','3.3.4','3.3.8','4.1.3'];
export const criteria = [...A.map(id => ({ id, level: 'A' })), ...AA.map(id => ({ id, level: 'AA' }))].sort((a,b)=>a.id.localeCompare(b.id, 'en', { numeric: true }));

const requiredStates = ['sign-in','password','writing','library','search','files','profile','feedback'];

export function evaluate(results, manual = {}) {
  const expected = [...new Set(results.flatMap(result => result.expectedProfiles || []))];
  const scans = results.map(({ state, profile, violations, incomplete }) => ({ state, profile, violations, incomplete }));
  const rows = criteria.map(criterion => {
    const tag = 'wcag' + criterion.id.replaceAll('.', '');
    const violations = scans.flatMap(scan => scan.violations.filter(rule => rule.tags.includes(tag)).map(rule => ({ state: scan.state, profile: scan.profile, rule: rule.id, targets: rule.targets })));
    const decision = manual[criterion.id];
    const recorded = ['pass', 'fail', 'inapplicable'].includes(decision?.status) && typeof decision.evidence === 'string' && decision.evidence.trim();
    return { ...criterion, status: violations.length ? 'fail' : recorded ? decision.status : 'review', violations, evidence: recorded ? decision.evidence : null };
  });
  const unresolved = scans.flatMap(scan => scan.violations.filter(rule => !criteria.some(c => rule.tags.includes('wcag' + c.id.replaceAll('.', '')))).map(rule => ({ state: scan.state, profile: scan.profile, rule: rule.id, targets: rule.targets })));
  const incomplete = scans.flatMap(scan => scan.incomplete.map(rule => ({ state: scan.state, profile: scan.profile, rule })));
  const missing = expected.flatMap(profile => requiredStates.filter(state => !scans.some(scan => scan.profile === profile && scan.state === state)).map(state => ({ profile, state })));
  return { standard: 'WCAG 2.2 AA', scans: scans.length, states: scans.map(({state, profile}) => ({state, profile})), criteria: rows, unresolved, incomplete, missing, eligibleForReview: expected.length > 0 && !missing.length && !unresolved.length && !incomplete.length && rows.every(row => ['pass','inapplicable'].includes(row.status)) };
}

function files(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? (entry.name === 'attachments' ? [] : files(path.join(dir, entry.name))) : /^accessibility-.*\.json$/.test(entry.name) ? [path.join(dir, entry.name)] : []);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const inputDir = process.argv[2] || 'test-results';
  const results = files(inputDir).map(file => JSON.parse(fs.readFileSync(file, 'utf8')));
  const manual = process.argv[3] ? JSON.parse(fs.readFileSync(process.argv[3], 'utf8')) : {};
  const report = evaluate(results, manual);
  fs.mkdirSync('test-results', { recursive: true });
  fs.writeFileSync('test-results/conformance-report.json', JSON.stringify(report, null, 2) + '\n');
  console.log(`${report.scans} scans; ${report.criteria.filter(row => row.status === 'fail').length} failing criteria; ${report.criteria.filter(row => row.status === 'review').length} criteria require review. See test-results/conformance-report.json.`);
  if (report.scans === 0) {
    console.error(`Missing accessibility scan evidence: found 0 accessibility-*.json files in ${inputDir}.`);
    process.exitCode = 1;
  }
}
