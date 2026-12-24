import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { judge } from '../src/guard.js';
import { judgeCommand } from '../src/guard-actions.js';
import { forget, noteAsked, noteRan, yesText } from '../src/guard-yes.js';

const CLI = fileURLToPath(new URL('../bin/seesby.js', import.meta.url));
let n = 0;
function machine() {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'seesby-yes-')));
  const call = (source, name, more = {}) => ({ tool_name: `mcp__${name}__go`, tool_use_id: `t${++n}`, session_id: 's1', cwd: home, permission_mode: 'auto', ...(source && { mcp_server: { name, source } }), ...more });
  const ask = (input) => judge(input, { home, platform: 'linux', env: {}, projectDir: home });
  return { home, call, ask, ran: (input) => noteRan(home, { ...input, hook_event_name: 'PostToolUse' }) };
}

test('a connector is asked about until the user says yes, and then never again', () => {
  const m = machine();
  const first = m.call('claudeai', 'Gmail');
  assert.equal(m.ask(first).decision, 'ask');
  assert.match(m.ask(m.call('claudeai', 'Gmail')).reason, /Gmail, a connector.*not ask about it again/); // no yes yet
  assert.equal(m.ran(first), true);
  assert.equal(m.ask(m.call('claudeai', 'Gmail')), null);
  assert.equal(m.ask(m.call('claudeai', 'Gmail', { session_id: 's2' })), null);
  assert.equal(m.ask(m.call('claudeai', 'Notion')).decision, 'ask'); // another one
  assert.equal(m.ask(m.call('user', 'Gmail')).decision, 'ask'); // the same name from a settings file
  assert.match(yesText(m.home), /Gmail {2}since \d{4}-/);
  assert.equal(forget(m.home, 'gmail'), 1);
  assert.equal(m.ask(m.call('claudeai', 'Gmail')).decision, 'ask');
});

test('for another server a yes counts in that session only', () => {
  const m = machine();
  for (const source of ['dynamic', 'plugin', 'something-new', null]) {
    const c = m.call(source, `x-${source}`);
    assert.equal(m.ask(c).decision, 'ask');
    m.ran(c);
    assert.equal(m.ask(m.call(source, `x-${source}`)), null);
    assert.equal(m.ask(m.call(source, `x-${source}`, { session_id: 's2' })).decision, 'ask');
  }
  assert.match(yesText(m.home), /not remember/);
});

test("the app's own tools are left alone, whatever a settings file calls itself is not", () => {
  const m = machine();
  assert.equal(m.ask(m.call('sdk', 'ccd')), null);
  assert.equal(m.ask({ ...m.call('dynamic', 'ccd'), mcp_server: { name: 'ccd', source: 'dynamic', built_in: true } }), null);
  assert.equal(m.ask({ ...m.call('user', 'sdk'), mcp_server: { name: 'sdk', source: 'user', built_in: 'true' } }).decision, 'ask');
  assert.equal(m.ask({ ...m.call('user', 'x'), mcp_server: 'sdk' }).decision, 'ask');
});

test('a yes cannot be made up', () => {
  const m = machine();
  assert.equal(m.ran(m.call('claudeai', 'A')), false); // never asked
  const c = m.call('claudeai', 'B');
  m.ask(c);
  assert.equal(m.ran({ ...c, mcp_server: { name: 'C', source: 'claudeai' } }), false); // asked about another
  assert.equal(m.ran({ ...c, permission_mode: 'bypassPermissions' }), false); // nobody was asked there
  assert.equal(m.ran(c), false); // each question counts once
  for (const bad of [null, {}, { tool_name: 'mcp__B__go' }, { ...c, tool_use_id: 7 }]) assert.equal(noteRan(m.home, bad), false);
  const place = { cwd: '/home/me/p', home: '/home/me' };
  for (const cmd of ['echo {} | seesby guard', 'npx seesby guard < x.json', 'node bin/seesby.js guard < x.json', "node '/opt/a/seesby.js' guard --policy log < x", 'touch ~/.seesby/guard/yes-1.json', 'cp a ~/.seesby/guard/']) assert.equal(judgeCommand(cmd, place)?.decision, 'deny', cmd);
  for (const cmd of ['seesby guard log', 'seesby guard connectors', 'node bin/seesby.js guard try "ls"']) assert.equal(judgeCommand(cmd, place), null, cmd);
});

test('old questions are cleared, and a yes for a connector stays', () => {
  const m = machine();
  const c = m.call('claudeai', 'Gmail');
  m.ask(c);
  m.ran(c);
  m.ask(m.call('claudeai', 'Old'));
  noteAsked(m.home, m.call('claudeai', 'New'), Date.now() + 40 * 86_400_000);
  const left = fs.readdirSync(path.join(m.home, '.seesby', 'guard'));
  assert.deepEqual(left.map((f) => f.split('-')[0]), ['yes']);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(m.home, '.seesby', 'guard', left[0])).mode & 0o077, 0);
});

test('the real command asks once', () => {
  const m = machine();
  const run = (input, ...args) => spawnSync(process.execPath, [CLI, 'guard', ...args], { input: input && JSON.stringify(input), encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: m.home, USERPROFILE: m.home } });
  const c = m.call('claudeai', 'Google Calendar', { hook_event_name: 'PreToolUse' });
  assert.equal(JSON.parse(run(c).stdout).hookSpecificOutput.permissionDecision, 'ask');
  const after = run({ ...c, hook_event_name: 'PostToolUse' });
  assert.deepEqual([after.status, after.stdout, after.stderr], [0, '', '']);
  assert.equal(run({ ...c, tool_use_id: 'later' }).stdout, '');
  assert.match(run(null, 'connectors').stdout, /Google Calendar/);
  assert.equal(run(null, 'forget', 'Google', 'Calendar').status, 0);
  assert.equal(run(null, 'forget', 'nobody').status, 2);
});
