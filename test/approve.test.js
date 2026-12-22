import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scan, defaultStatePath } from '../src/scan.js';
import { approve } from '../src/drift.js';
import { evaluate } from '../src/live/index.js';
import { toText } from '../src/report.js';

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'strayload-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const proj = path.join(root, 'proj');
  fs.mkdirSync(home);
  fs.mkdirSync(proj);
  const skill = (name, text, base = home) => {
    const f = path.join(base, '.claude/skills', name, 'SKILL.md');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  };
  const run = (extra = {}) => scan({ home, cwd: proj, platform: 'linux', env: {}, ...extra });
  const ok = (names = []) => approve(defaultStatePath(home), names);
  return { root, home, proj, skill, run, ok };
}
const drift = (r) => [r.drift.changed, r.drift.added, r.drift.removed];

test('a change is reported on every scan until it is approved', (t) => {
  const { skill, run, ok } = fixture(t);
  skill('a', 'one');
  run();
  skill('a', 'two');
  assert.deepEqual(drift(run()), [1, 0, 0]);
  assert.deepEqual(drift(run()), [1, 0, 0]);
  assert.match(toText(run()), /approve/);
  assert.equal(ok().approved.length, 1);
  assert.deepEqual(drift(run()), [0, 0, 0]);
  assert.doesNotMatch(toText(run()), /approve them/);
});

test('new and removed items also wait for approval', (t) => {
  const { home, skill, run, ok } = fixture(t);
  skill('old', 'x');
  run();
  skill('new', 'x');
  fs.rmSync(path.join(home, '.claude/skills/old'), { recursive: true });
  run();
  assert.deepEqual(drift(run()), [0, 1, 1]);
  ok();
  assert.deepEqual(drift(run()), [0, 0, 0]);
});

test('approve accepts only what the last scan showed', (t) => {
  const { skill, run, ok } = fixture(t);
  skill('a', 'one');
  run();
  skill('a', 'two');
  run();
  skill('a', 'three, sneaked in after the scan');
  ok();
  assert.deepEqual(drift(run()), [1, 0, 0]);
});

test('undoing a change clears the warning', (t) => {
  const { skill, run } = fixture(t);
  skill('a', 'one');
  run();
  skill('a', 'two');
  run();
  skill('a', 'one');
  assert.deepEqual(drift(run()), [0, 0, 0]);
});

test('one item can be approved by name; unknown and unclear names approve nothing', (t) => {
  const { proj, skill, run, ok } = fixture(t);
  run();
  skill('a', 'x');
  skill('b', 'x');
  skill('b', 'x', proj);
  run();
  assert.deepEqual(ok(['nope']), { approved: [], unknown: ['nope'], unclear: [] });
  const r = ok(['a', 'b']);
  assert.deepEqual([r.approved.length, r.unclear.length, r.unclear[0].ids.length], [0, 1, 2]);
  assert.equal(ok(['skill:a']).approved.length, 1);
  assert.equal(ok([r.unclear[0].ids[0]]).approved.length, 1);
  assert.deepEqual(drift(run()), [0, 1, 0]);
});

test('--no-save changes nothing, including what can be approved', (t) => {
  const { skill, run, ok } = fixture(t);
  run();
  skill('a', 'x');
  run({ saveState: false });
  assert.equal(ok().approved.length, 0);
});

test('scanning one folder does not call other projects\' tools removed', (t) => {
  const { root, proj, skill, run } = fixture(t);
  const other = path.join(root, 'other');
  fs.mkdirSync(other);
  skill('p', 'x', proj);
  run();
  assert.deepEqual(drift(run({ cwd: other })), [0, 0, 0]);
  skill('p', 'changed', proj);
  assert.deepEqual(drift(run()), [1, 0, 0]);
  fs.rmSync(proj, { recursive: true });
  assert.deepEqual(drift(run({ cwd: other })), [0, 0, 1]);
});

test('live changes wait for approval too', () => {
  const item = { id: 's', kind: 'mcp-server', name: 's', client: 'x', scope: 'user', details: { url: 'https://example.com' } };
  const print = (d) => ({ instructions: 'i', tools: { t: { description: d, inputs: '1', other: '1' } } });
  const go = (d, prev) => evaluate([{ item, status: 'ok', print: print(d), count: 1, hits: [] }], prev);
  const first = go('a', {});
  assert.deepEqual([first.state.s.tools.t.description, first.pending], ['a', {}]);
  const second = go('b', first.state);
  assert.equal(second.state.s.tools.t.description, 'a');
  assert.equal(second.pending.s.tools.t.description, 'b');
  assert.equal(go('b', second.state).findings.length, 1);
});

test('the approve command', (t) => {
  const { home, proj, skill } = fixture(t);
  const bin = fileURLToPath(new URL('../bin/strayload.js', import.meta.url));
  const cli = (...a) => spawnSync(process.execPath, [bin, ...a], { cwd: proj, env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home }, encoding: 'utf8' });
  assert.match(cli('approve').stdout, /scan first/);
  cli('scan');
  assert.match(cli('approve').stdout, /Nothing is waiting/);
  skill('a', 'x');
  assert.equal(cli('scan', '--fail-on', 'low').status, 2);
  assert.equal(cli('scan', '--fail-on', 'low').status, 2);
  assert.equal(cli('approve', 'zzz').status, 1);
  const p = cli('approve', 'a');
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /Approved.*skill:a/s);
  assert.equal(cli('scan', '--fail-on', 'low').status, 0);
  assert.equal(cli('scan', 'extra').status, 1);
});
