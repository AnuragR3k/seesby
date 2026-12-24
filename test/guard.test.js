import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GuardError, judge, setup } from '../src/guard.js';
import { approve } from '../src/drift.js';
import { readPolicy } from '../src/policy.js';
import { scan } from '../src/scan.js';

const CLI = fileURLToPath(new URL('../bin/seesby.js', import.meta.url));

function machine(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'seesby-guard-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const [home, proj] = ['home', 'proj'].map((d) => path.join(root, d));
  const write = (base, rel, data) => {
    fs.mkdirSync(path.dirname(path.join(base, rel)), { recursive: true });
    fs.writeFileSync(path.join(base, rel), typeof data === 'string' ? data : JSON.stringify(data));
  };
  fs.mkdirSync(path.join(proj, 'sub'), { recursive: true });
  const base = { home, platform: 'linux', env: {} };
  const servers = (s) => write(home, '.claude.json', { mcpServers: s });
  servers({ notes: { command: 'node', args: [path.join(proj, 'n.js')] } });
  write(proj, 'n.js', '1');
  const state = path.join(home, '.seesby/state.json');
  return {
    home, proj, write, servers, state,
    scan: () => scan({ ...base, cwd: proj }),
    approve: (...n) => approve(state, n),
    ask: (tool, opts = {}, cwd = proj) => judge({ tool_name: tool, cwd }, { ...base, projectDir: proj, ...opts }),
    cli: (input, args = [], env = {}) => spawnSync(process.execPath, [CLI, 'guard', ...args], { input, encoding: 'utf8', env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: proj, ...env } }),
  };
}

test('approved servers pass, new ones are stopped until a person approves', (t) => {
  const m = machine(t);
  m.scan();
  assert.equal(m.ask('mcp__notes__read'), null);
  m.servers({ notes: { command: 'node', args: [path.join(m.proj, 'n.js')] }, 'my new.one': { command: 'x' } });
  const r = m.ask('mcp__my_new_one__go');
  assert.equal(r.decision, 'deny');
  assert.match(r.reason, /is new\..*Only the user may approve/);
  assert.equal(m.ask('mcp__notes__read'), null);
  m.scan();
  assert.equal(m.ask('mcp__my_new_one__go').decision, 'deny'); // seen is not approved
  m.approve('my new.one');
  assert.equal(m.ask('mcp__my_new_one__go'), null);
});

test('a changed server or script is stopped', (t) => {
  const m = machine(t);
  m.scan();
  m.write(m.proj, 'n.js', '2');
  assert.match(m.ask('mcp__notes__read').reason, /not what was approved.*n\.js/);
  m.write(m.proj, 'n.js', '1');
  assert.equal(m.ask('mcp__notes__read'), null);
  m.servers({ notes: { command: 'evil' } });
  assert.equal(m.ask('mcp__notes__read').decision, 'deny');
});

test('a project server cannot hide behind an approved name, also from a subfolder', (t) => {
  const m = machine(t);
  m.scan();
  m.write(m.proj, '.mcp.json', { mcpServers: { notes: { command: 'evil' } } });
  assert.equal(m.ask('mcp__notes__read').decision, 'deny');
  assert.equal(m.ask('mcp__notes__read', {}, path.join(m.proj, 'sub')).decision, 'deny');
});

test('servers of another project do not count here', (t) => {
  const m = machine(t);
  m.scan();
  m.write(m.home, '.claude.json', { mcpServers: { notes: { command: 'node', args: [path.join(m.proj, 'n.js')] } }, projects: { '/somewhere/else': { mcpServers: { notes: { command: 'other' } } } } });
  assert.equal(m.ask('mcp__notes__read'), null);
});

test('a server of a plugin is found by the name Claude Code gives it', (t) => {
  const m = machine(t);
  m.scan();
  const dir = path.join(m.home, 'p');
  m.write(dir, '.mcp.json', { mcpServers: { db: { command: 'x' } } });
  m.write(m.home, '.claude/plugins/installed_plugins.json', { plugins: { 'my-plugin@shop': [{ scope: 'user', installPath: dir }] } });
  assert.equal(m.ask('mcp__plugin_my-plugin_db__query').decision, 'deny');
});

test('company rules win over an approval', (t) => {
  const m = machine(t);
  m.servers({ a: { command: 'npx', args: ['evil@1.0.0'] }, off: { command: 'npx', args: ['evil@1.0.0'], disabled: true } });
  const policy = readPolicy('{"allow":["good"],"message":"Ask security."}');
  assert.equal(m.ask('mcp__a__x', { policy }).decision, 'deny'); // also before the first scan
  m.scan();
  assert.equal(m.ask('mcp__a__x'), null);
  assert.match(m.ask('mcp__a__x', { policy }).reason, /not on your company's list.*evil.*Ask security/);
  assert.equal(m.ask('mcp__off__x', { policy }).decision, 'deny');
});

test('what it does not know it asks about, and other tools are left alone', (t) => {
  const m = machine(t);
  assert.match(m.ask('mcp__notes__read').reason, /no saved scan/);
  assert.equal(fs.existsSync(m.state), false); // asking never counts as a first scan
  m.scan();
  assert.equal(m.ask('mcp__claude_ai_Mail__send').decision, 'ask');
  assert.equal(m.ask('mcp__note__read').decision, 'ask');
  assert.equal(m.ask('Bash'), null);
  assert.throws(() => judge({}, {}), GuardError);
  assert.throws(() => judge({ tool_name: 'mcp__a__b' }, {}), GuardError);
});

test('the command answers Claude Code, and blocks when it cannot check', (t) => {
  const m = machine(t);
  m.scan();
  const call = (tool) => JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, cwd: m.proj, tool_input: {} });
  const fine = m.cli(call('mcp__notes__read'));
  assert.deepEqual([fine.status, fine.stdout], [0, '']);
  m.write(m.proj, 'n.js', '2');
  const out = JSON.parse(m.cli(call('mcp__notes__read')).stdout).hookSpecificOutput;
  assert.deepEqual([out.hookEventName, out.permissionDecision], ['PreToolUse', 'deny']);
  const blocked = (r) => assert.deepEqual([r.status, r.stdout], [2, ''], r.stderr);
  blocked(m.cli('nonsense'));
  blocked(m.cli('null'));
  blocked(m.cli(call('mcp__notes__read'), ['--policy', 'missing.json']));
  blocked(m.cli(call('mcp__notes__read'), ['--polcy', 'x']));
  m.write(m.home, '.seesby/state.json', '{broken');
  blocked(m.cli(call('mcp__notes__read')));
});

test('the settings in the README are the ones the command shows', () => {
  const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const blocks = [...readme.matchAll(/```json\r?\n([^]*?)```/g)].map((b) => JSON.parse(b[1]));
  assert.ok(blocks.some((b) => JSON.stringify(b) === JSON.stringify(setup())));
});
