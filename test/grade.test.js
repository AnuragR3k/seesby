import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gradeOf } from '../src/grade.js';
import { readScan, reportHtml } from '../src/customer-report.js';
import { toJson, toText } from '../src/report.js';
import { RULES, finding } from '../src/rules.js';

const f = (rule, n = 1) => Array.from({ length: n }, (_, i) => finding(rule, { client: 'codex', source: `/h/${i}` }, 'd'));
const item = { id: 'x', client: 'codex', kind: 'skill', name: 'x', source: '/h/x', scope: 'user', project: null, hash: 'h', details: {}, files: {} };
const grade = (...findings) => gradeOf({ items: [item], findings: findings.flat() });
const of = (sev) => Object.keys(RULES).filter((r) => RULES[r].severity === sev);

test('the worst problem sets the best grade there can be', () => {
  assert.deepEqual(grade(), { letter: 'A', score: 100, next: null });
  assert.equal(grade(...of('info').map((r) => f(r, 9))).score, 100);
  assert.equal(grade(...of('low').slice(0, 4).map((r) => f(r, 50))).letter, 'A');
  for (const r of of('medium')) assert.equal(grade(f(r)).letter, 'B', r);
  for (const r of of('high')) assert.equal(grade(f(r)).letter, 'C', r);
  for (const r of of('critical')) assert.equal(grade(f(r)).letter, 'F', r);
});

test('one more problem never helps, and many of one kind do not count in full', () => {
  let last = 100;
  const all = [];
  for (const r of [...of('low'), ...of('medium'), ...of('high'), ...of('critical')]) {
    all.push(...f(r, 3));
    const { score } = grade(all);
    assert.ok(score <= last && score >= 0, r);
    last = score;
  }
  assert.equal(last, 0);
  assert.equal(grade(f('SL010', 200)).letter, 'B');
  assert.equal(grade(...of('medium').map((r) => f(r, 9))).letter, 'D'); // an F is for something serious
});

test('next is a way that really leads to that grade', () => {
  const sets = [[f('SL012')], [f('SL012', 4), f('SL010'), f('SL013')], [f('SL001'), f('SL010', 3)], of('medium').map((r) => f(r)), [f('SL080'), f('SL081'), f('SL012'), f('SL030')]];
  for (const s of sets) {
    const { letter, next } = grade(...s);
    const after = grade(s.flat().filter((x) => !next.fix.includes(x.title)));
    assert.equal(after.letter, next.letter);
    assert.ok(next.letter < letter && next.fix.length);
  }
});

const result = (findings, items = [item]) => ({ tool: 'seesby', home: '/h', scannedAt: '2026-12-24T00:00:00Z', items, findings, accepted: [], counts: {}, drift: { baseline: true }, sources: [], projects: [] });

test('scan, JSON and the report show the same grade, and a saved grade is not believed', () => {
  const r = result(f('SL012'));
  assert.match(toText(r), /\nGrade C \(79 of 100\)\. Fixing that brings it to an A\.\n/);
  const json = JSON.parse(toJson(r));
  assert.equal(json.grade.letter, 'C');
  json.grade = { letter: 'A', score: 100, next: null };
  const saved = readScan(JSON.stringify(json), 'mia');
  const one = reportHtml([saved]);
  assert.match(one, /<span>Grade<\/span> C<\/p>/);
  assert.match(one, /brings the grade to an A: Secret/);
  const two = reportHtml([readScan(toJson(result([])), 'leo'), saved]);
  assert.ok(two.indexOf('<b>mia</b></td><td><b>C</b>') < two.indexOf('<b>leo</b></td><td><b>A</b>') && two.includes('<b>leo</b></td><td><b>A</b>'));
  assert.doesNotMatch(two, /class="grade"/);
});

test('with nothing to look at there is no grade', () => {
  const r = result([], []);
  assert.equal(gradeOf(r), null);
  assert.doesNotMatch(toText(r), /Grade/);
  assert.doesNotMatch(reportHtml([readScan(toJson(r), 'x')]), /class="grade"/);
});
