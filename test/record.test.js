import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { noteCall, readRecord, summary, recordText, recordJson } from '../src/record.js';

const makeHome = (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'seesby-record-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
};
const fileIn = (home) => path.join(home, '.seesby', 'record.jsonl');
const S = 'Zq8vT2mK9xLp4RwN7cYb3HsD'; // made up
const call = (more) => ({ client: 'claude-code', tool: 'Bash', result: 'ran', ...more });
const ODD = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

test('an entry is written, made safe and read back', (t) => {
  const home = makeHome(t);
  noteCall(home, call({ server: { name: 'github', command: 'secret-command' }, what: `API_TOKEN=${S} node ${path.join(home, 'x.js')} ${'a'.repeat(500)}`, ms: 12.4, at: '2026-12-25T10:00:00Z', extra: 'no' }));
  const [e] = readRecord(home);
  assert.equal(e.server, 'github');
  assert.ok(e.what.startsWith('API_TOKEN=[REDACTED] node ~'), e.what);
  assert.ok(e.what.length <= 200);
  assert.equal(e.ms, 12);
  assert.equal(e.at, '2026-12-25T10:00:00.000Z');
  const text = fs.readFileSync(fileIn(home), 'utf8');
  assert.ok(!text.includes(S) && !text.includes('secret-command') && !text.includes('extra') && !text.includes(home));
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(fileIn(home)).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(fileIn(home))).mode & 0o777, 0o700);
  }
});

test('wrong values are dropped and nothing throws', (t) => {
  const home = makeHome(t);
  for (const bad of [null, undefined, 5, 'x', {}, { get tool() { throw new Error('x'); } }]) noteCall(home, bad);
  noteCall(null, call());
  assert.deepEqual(readRecord(home), []);
  noteCall(home, { client: 7, server: [1], tool: 'Read', result: 'maybe', reason: { toString: 1 }, what: ['a'], ms: 'soon', at: 'never' });
  const [e] = readRecord(home);
  assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(e))), ['at', 'tool']);
  const blocked = path.join(home, 'file');
  fs.writeFileSync(blocked, '');
  noteCall(blocked, call());
  assert.deepEqual(readRecord(blocked), []);
});

test('newest first, with max, since and damaged lines', (t) => {
  const home = makeHome(t);
  const note = (n) => noteCall(home, call({ tool: `t${n}`, at: Date.UTC(2026, 11, n) }));
  note(1);
  note(2);
  fs.renameSync(fileIn(home), `${fileIn(home)}.old`);
  note(3);
  fs.appendFileSync(fileIn(home), 'not json\nnull\n[]\n{"tool":"no time"}\n{"at":"2026-');
  fs.appendFileSync(fileIn(home), '\n');
  note(4);
  const names = (o) => readRecord(home, o).map((e) => e.tool);
  assert.deepEqual(names(), ['t4', 't3', 't2', 't1']);
  assert.deepEqual(names({ max: 3 }), ['t4', 't3', 't2']);
  assert.deepEqual(names({ since: Date.UTC(2026, 11, 3) }), ['t4', 't3']);
});

test('a full file is moved aside, and reading two full files is quick', (t) => {
  const home = makeHome(t);
  const line = `${JSON.stringify({ at: '2026-12-20T00:00:00.000Z', tool: 'Bash', result: 'ran', what: 'é'.repeat(150) })}\n`;
  const full = line.repeat(Math.ceil((5 * 1024 * 1024) / Buffer.byteLength(line)));
  fs.mkdirSync(path.dirname(fileIn(home)));
  fs.writeFileSync(fileIn(home), full);
  noteCall(home, call({ tool: 'new' }));
  assert.equal(fs.statSync(`${fileIn(home)}.old`).size, Buffer.byteLength(full));
  assert.ok(fs.statSync(fileIn(home)).size < 500);
  assert.ok(!fs.existsSync(`${fileIn(home)}.lock`));
  fs.writeFileSync(fileIn(home), full);
  const start = performance.now();
  const list = readRecord(home, { max: 5 });
  assert.ok(performance.now() - start < 500);
  assert.equal(list.length, 5);
  assert.equal(list[0].what, 'é'.repeat(150));
  // Pieces read from the end join up again.
  assert.ok(readRecord(home, { max: 2000 }).every((e) => e.what === 'é'.repeat(150)));
});

test('several processes write at once', async (t) => {
  const home = makeHome(t);
  const code = `import { noteCall } from ${JSON.stringify(new URL('../src/record.js', import.meta.url).href)};
for (let i = 0; i < 100; i++) noteCall(process.argv[1], { tool: 'x', result: 'ran', reason: '€'.repeat(4000), what: '"'.repeat(4000) });`;
  await Promise.all([0, 1, 2].map(() => new Promise((done) => spawn(process.execPath, ['--input-type=module', '-e', code, home]).on('exit', done))));
  assert.equal(readRecord(home, { max: 1000 }).length, 300);
  for (const l of fs.readFileSync(fileIn(home), 'utf8').split('\n')) assert.ok(Buffer.byteLength(l) < 4096);
});

test('counts and text', () => {
  const now = new Date(2026, 11, 25, 15, 0);
  const list = [
    call({ at: new Date(2026, 11, 25, 14, 2).toISOString(), result: 'stopped', what: 'cat notes', reason: `Seesby: this reads a file with keys, ${'and more words '.repeat(12)}. If the user wants this, they can do it.` }),
    call({ at: new Date(2026, 11, 25, 13, 0).toISOString() }),
    { at: new Date(2026, 11, 24, 9, 5).toISOString(), client: null, server: 'github', tool: 'create_issue', result: 'failed' },
    call({ client: 'cursor', at: new Date(2026, 11, 20, 9, 5).toISOString(), result: 'asked' }),
  ];
  const s = summary(list);
  assert.deepEqual(s.clients[0], { name: 'claude-code', calls: 2, stopped: 1, asked: 0, failed: 0, last: list[0].at });
  assert.deepEqual(s.servers, [{ name: 'github', calls: 1, stopped: 0, asked: 0, failed: 1, last: list[2].at }]);
  const text = recordText(list, { now });
  assert.match(text, /^Claude Code +2 actions, 1 stopped$/m);
  assert.match(text, /^Today\n +14:02 {2}✖ STOPPED {2}Claude Code +Bash +cat notes\n +Why: this reads/m);
  assert.match(text, /^Yesterday\n.*! failed +Through the relay +github \/ create_issue/m);
  assert.match(text, /^20 Dec 2026\n.*\? asked +Cursor/m);
  assert.ok(!text.includes('If the user'));
  for (const l of text.split('\n')) assert.ok(l.length <= 100, l);
  assert.equal(JSON.parse(recordJson(list)).entries.length, 4);
  assert.match(recordText([]), /seesby guard on/);
});

test('hostile names stay harmless', (t) => {
  const home = makeHome(t);
  const bad = '\x1b[2J\x1b]0;x\x07\u202e\u200f\u009b\r\n\u2028__proto__';
  const hostile = { client: bad, server: bad, tool: bad, result: 'stopped', reason: bad, what: bad };
  noteCall(home, hostile);
  fs.appendFileSync(fileIn(home), `${JSON.stringify({ at: new Date().toISOString(), ...hostile, client: 'constructor' })}\n`);
  for (const list of [readRecord(home), [hostile]]) {
    for (const out of [recordText(list), recordJson(list)]) assert.ok(!ODD.test(out.replaceAll('\n', '')), JSON.stringify(out));
    assert.equal(recordText(list).split('\n').filter((l) => l.includes('STOPPED')).length, list.length);
  }
});
