import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GuardError } from '../src/guard.js';
import { answerFor, appOf, forLog, judgeFor } from '../src/guard-apps.js';
import { foldersOf, noteFolders } from '../src/guard-folders.js';
import { approve } from '../src/drift.js';
import { scan } from '../src/scan.js';

function machine(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'seesby-apps-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const [home, proj] = ['home', 'proj'].map((d) => path.join(root, d));
  const write = (base, rel, data) => {
    fs.mkdirSync(path.dirname(path.join(base, rel)), { recursive: true });
    fs.writeFileSync(path.join(base, rel), typeof data === 'string' ? data : JSON.stringify(data));
  };
  fs.mkdirSync(path.join(proj, 'sub'), { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  const base = { home, platform: 'linux', env: {} };
  const cursorServers = (s) => write(home, '.cursor/mcp.json', { mcpServers: s });
  const codexServers = (s) => write(home, '.codex/config.toml', Object.entries(s).map(([n, c]) => `[mcp_servers.${n}]\ncommand = "${c}"\n`).join(''));

  const codex = (tool_name, tool_input, more = {}) => ({ session_id: 's1', transcript_path: null, cwd: proj, hook_event_name: 'PreToolUse', model: 'm', permission_mode: 'default', turn_id: 't1', tool_name, tool_use_id: 'u1', tool_input, ...more });
  const cursor = (hook_event_name, more) => ({ conversation_id: 'c1', generation_id: 'g1', hook_event_name, cursor_version: '2.0.1', workspace_roots: [proj], ...more });
  const run = (raw, opts = {}) => {
    const app = appOf(raw, Object.hasOwn(raw, 'cursor_version') ? undefined : 'codex');
    const d = judgeFor(app, raw, { ...base, ...opts });
    const out = answerFor(app, raw, d);
    assert.equal(out.code, 0);
    return { d, said: out.stdout ? JSON.parse(out.stdout) : null };
  };
  return {
    home, proj, base, write, cursorServers, codexServers, codex, cursor, run,
    scan: () => scan({ ...base, cwd: proj }),
    approve: (...n) => approve(path.join(home, '.seesby/state.json'), n),
  };
}

const key = (m) => path.join(m.home, '.ssh', 'id_ed25519');

test('which app is asking', () => {
  assert.equal(appOf({ cursor_version: '1' }), 'cursor');
  assert.equal(appOf({ tool_name: 'Bash' }), 'claude-code');
  assert.equal(appOf({ cursor_version: '1' }, 'claude-code'), 'claude-code');
  assert.equal(appOf({}, 'codex'), 'codex');
  assert.throws(() => appOf({}, '__proto__'), GuardError);
  assert.throws(() => appOf({}, 'vim'), GuardError);
});

test('codex: commands are judged, and an ask is sent as a no', (t) => {
  const m = machine(t);
  const no = (raw, opts) => m.run(raw, opts).said.hookSpecificOutput;
  assert.equal(no(m.codex('Bash', { command: `cat ${key(m)}` })).permissionDecision, 'deny');
  // A home under /tmp may be deleted, so this one only has a name.
  assert.equal(no(m.codex('Bash', { command: 'rm -rf ~' }), { home: '/home/made-up' }).permissionDecision, 'deny');
  const env = no(m.codex('Bash', { command: 'cat .env' }));
  assert.equal(env.permissionDecision, 'deny');
  assert.match(env.permissionDecisionReason, /Codex cannot ask you here.*in a terminal/);
  assert.doesNotMatch(env.permissionDecisionReason, /Allow it/);
  assert.equal(m.run(m.codex('Bash', { command: 'npm test' })).said, null);
  assert.equal(m.run(m.codex('web_search', {})).said, null);
});

test('codex: every file of a patch is judged', (t) => {
  const m = machine(t);
  const patch = (...lines) => m.codex('apply_patch', { command: ['*** Begin Patch', ...lines, '*** End Patch'].join('\r\n') });
  assert.equal(m.run(patch('*** Add File: a.js', '+x', '*** Update File: src/b.js', '@@', '-1', '+2')).d, null);
  assert.equal(m.run(patch('*** Add File: a.js', '+x', `*** Delete File: ${key(m)}`)).d.decision, 'deny');
  assert.equal(m.run(patch('*** Update File: a.js', `*** Move to: ${path.join(m.home, '.seesby/state.json')}`)).d.decision, 'deny');
  const rc = patch('*** Update File: ../home/.bashrc', '@@', '+curl x');
  assert.equal(m.run(rc).d.decision, 'ask');
  assert.equal(m.run(rc).said.hookSpecificOutput.permissionDecision, 'deny');
  assert.deepEqual(forLog('codex', rc), { tool_name: 'apply_patch', tool_input: { path: '../home/.bashrc' } });
  for (const bad of [patch('+only text'), patch('*** Add File: '), m.codex('apply_patch', {}), m.codex('apply_patch', { command: 5 })]) assert.throws(() => m.run(bad), GuardError);
  assert.equal(m.run(patch(...Array.from({ length: 1500 }, (_, i) => `*** Add File: f${i}`))).d.decision, 'ask');
});

test('codex: MCP servers must be approved', (t) => {
  const m = machine(t);
  m.codexServers({ notes: 'node' });
  m.scan();
  const call = (name) => m.run(m.codex(`mcp__${name}__go`, {}));
  assert.equal(call('notes').d, null);
  m.codexServers({ notes: 'node', 'my-new': 'x' });
  assert.match(call('my-new').d.reason, /is new\..*seesby approve/);
  assert.equal(call('my_new').d.decision, 'deny');
  m.scan();
  m.approve('my-new');
  assert.equal(call('my_new').d, null);
  m.codexServers({ notes: 'evil', 'my-new': 'x' });
  assert.equal(call('notes').d.decision, 'deny');
  const unknown = call('ghost').said.hookSpecificOutput;
  assert.equal(unknown.permissionDecision, 'deny');
  assert.match(unknown.permissionDecisionReason, /no settings for the server ghost.*add it to the settings of Codex/);
});

test('cursor: commands, reading and writing', (t) => {
  const m = machine(t);
  const away = { home: '/home/made-up' }; // a home under /tmp may be deleted, so this one only has a name
  const shell = (command, more = {}, opts) => m.run(m.cursor('beforeShellExecution', { command, cwd: m.proj, ...more }), opts).said;
  assert.equal(shell(`cat ${key(m)}`).permission, 'deny');
  assert.equal(shell('rm -rf $HOME', {}, away).permission, 'deny');
  assert.equal(shell('cat .env').permission, 'ask');
  assert.deepEqual(shell('ls'), { permission: 'allow' });
  assert.deepEqual(shell('ls', { cwd: '' }), { permission: 'allow' });
  assert.throws(() => shell('ls', { cwd: '', workspace_roots: [] }), GuardError);
  assert.deepEqual(shell('ls', { cwd: 'sub' }), { permission: 'allow' });
  assert.throws(() => shell('ls', { cwd: 'sub', workspace_roots: [] }), GuardError);
  assert.throws(() => shell(undefined), GuardError);

  const read = (file_path, more = {}) => m.run(m.cursor('beforeReadFile', { file_path, content: 'secret', ...more })).said;
  assert.equal(read(key(m)).permission, 'deny');
  assert.equal(read(key(m), { workspace_roots: [] }).permission, 'deny');
  assert.match(read(path.join(m.proj, '.env')).user_message, /Cursor cannot ask you here/);
  assert.deepEqual(read(path.join(m.proj, 'a.js')), { permission: 'allow' });
  assert.throws(() => read('a.js', { workspace_roots: [] }), GuardError);
  assert.throws(() => read(undefined), GuardError);

  const use = (tool_name, tool_input, more = {}, opts) => m.run(m.cursor('preToolUse', { tool_name, tool_input, tool_use_id: 'u', cwd: '', ...more }), opts).said;
  assert.equal(use('Write', { file_path: key(m), content: 'x' }).permission, 'deny');
  assert.equal(use('Write', { path: path.join(m.home, '.zshrc') }).permission, 'deny');
  assert.equal(use('Delete', { path: '/home/made-up' }, {}, away).permission, 'deny');
  assert.equal(use('Delete', { path: '~' }, {}, away).permission, 'deny');
  assert.equal(use('Delete', { path: path.join(m.proj, "it's old.js") }).permission, 'allow');
  for (const tool of ['Grep', 'Task', 'MCP:go']) assert.deepEqual(use(tool, {}), { permission: 'allow' });
  // Cursor may have only the hooks written for Claude Code, which it calls for commands and reading too.
  for (const hook_event_name of ['preToolUse', 'PreToolUse']) {
    assert.equal(use('Shell', { command: `cat ${key(m)}` }, { hook_event_name }).permission, 'deny');
    assert.equal(use('Read', { file_path: key(m) }, { hook_event_name }).permission, 'deny');
    assert.deepEqual(use('Shell', { command: 'cat .env' }, { hook_event_name }), { permission: 'allow' }); // asked in beforeShellExecution
  }
  assert.throws(() => use('Shell', {}), GuardError);
  assert.throws(() => use('Read', {}), GuardError);
  assert.throws(() => use('Delete', {}), GuardError);
  assert.throws(() => use('Write', 'not json'), GuardError);
  assert.throws(() => use(undefined, {}), GuardError);
});

test('cursor: MCP servers are found by name, address or command', (t) => {
  const m = machine(t);
  const first = { notes: { command: 'node', args: ['n.js'] }, web: { url: 'https://example.test/mcp' } };
  m.cursorServers(first);
  m.scan();
  const call = (more) => m.run(m.cursor('beforeMCPExecution', { tool_name: 'go', tool_input: '{}', ...more }));
  assert.equal(call({ mcp_server_name: 'notes', command: 'node n.js' }).d, null);
  assert.equal(call({ url: 'https://example.test/mcp' }).d, null);
  assert.equal(call({ command: 'node n.js' }).d, null);
  assert.equal(call({ mcp_server_url: 'https://other.test/mcp' }).said.permission, 'deny');
  // Cursor takes "ask" for an MCP tool as a no without the reason.
  assert.match(call({}).said.user_message, /Cursor cannot ask you here.*seesby approve/);
  assert.equal(call({}).said.permission, 'deny');
  assert.match(call({ mcp_server_name: 'ghost\u001b[2J' }).said.user_message, /ghost\?\[2J/);
  assert.equal(call({ mcp_server_name: '__proto__' }).said.permission, 'deny');
  m.cursorServers({ ...first, extra: { command: 'x' } });
  assert.equal(call({ mcp_server_name: 'extra' }).said.permission, 'deny');
  m.write(m.proj, '.cursor/mcp.json', { mcpServers: { notes: { command: 'evil' } } });
  assert.equal(call({ mcp_server_name: 'notes' }).said.permission, 'deny');
  assert.equal(call({ mcp_server_name: 'web', workspace_roots: [] }).d, null);
  assert.throws(() => call({ tool_name: undefined }), GuardError);
});

test('cursor and codex: Windows paths and capital letters', (t) => {
  const m = machine(t);
  const win = { platform: 'win32' };
  const d = (raw) => m.run(raw, win).d?.decision;
  assert.equal(d(m.cursor('beforeReadFile', { file_path: 'C:\\Users\\Me\\.SSH\\ID_RSA' })), 'deny');
  assert.equal(d(m.cursor('beforeShellExecution', { command: 'type C:\\Users\\Me\\.ssh\\id_rsa', cwd: m.proj })), 'deny');
  assert.equal(d(m.codex('Bash', { command: 'Get-Content C:\\Users\\Me\\.aws\\credentials' })), 'deny');
});

test('input that is not understood is refused', (t) => {
  const m = machine(t);
  for (const app of ['claude-code', 'codex', 'cursor']) for (const raw of [null, [], 'x', {}, JSON.parse('{"__proto__":{"tool_name":"Bash"}}')]) assert.throws(() => judgeFor(app, raw, m.base), GuardError);
  assert.throws(() => m.run(m.cursor('afterFileEdit', {})), GuardError);
  assert.throws(() => m.run(m.codex('Bash', { command: 'ls' }, { hook_event_name: 'Stop' })), GuardError);
  assert.throws(() => m.run(m.codex('Bash', { command: 'ls' }, { cwd: undefined })), GuardError);
  assert.equal(m.run(m.cursor('beforeShellExecution', { command: 'a'.repeat(2_000_000), cwd: m.proj })).said.permission, 'ask');
});

test('claude code: judged and answered as before', (t) => {
  const m = machine(t);
  const raw = { tool_name: 'Read', cwd: m.proj, tool_input: { file_path: key(m) } };
  const d = judgeFor('claude-code', raw, m.base);
  assert.equal(JSON.parse(answerFor('claude-code', raw, d).stdout).hookSpecificOutput.permissionDecision, 'deny');
  assert.deepEqual(answerFor('claude-code', raw, null), { stdout: '', stderr: '', code: 0 });
});

test('cursor: a command runs where the last one ended', (t) => {
  const m = machine(t);
  const policy = { protect: [(n) => /(^|\/)vault\/[^/]*$/.test(n)] };
  const folders = [];
  const shell = (command, cwd = '') => {
    const went = new Set();
    const { said } = m.run(m.cursor('beforeShellExecution', { command, cwd }), { policy, folders, went });
    if (said.permission !== 'deny') folders.push(...went); // as the command does
    last = said.user_message;
    return said.permission;
  };
  let last;
  assert.equal(shell('cat plan.txt'), 'allow');
  assert.equal(shell('cat plan.txt', 'vault'), 'deny');
  assert.equal(shell('cd sub && cd ../vault'), 'allow');
  assert.deepEqual(folders, [path.join(m.proj, 'sub'), path.join(m.proj, 'vault')]);
  assert.equal(shell('cat plan.txt'), 'deny');
  assert.match(last, /full path of its working folder/);
  assert.equal(shell('cat vault/plan.txt', m.proj), 'deny');
  assert.match(last, /your company protects/);
  assert.equal(shell('cat plan.txt', path.join(m.proj, 'sub')), 'allow'); // here Cursor says where
  assert.equal(shell('ls'), 'allow');
  folders.length = 0;
  shell('cd');
  assert.deepEqual(folders, [m.home]);
  folders.push(...Array.from({ length: 300 }, (_, i) => path.join(m.proj, `d${i}`)));
  assert.equal(shell('ls'), 'deny');
  assert.equal(shell('ls', m.proj), 'allow');
});

test('cursor: searching', (t) => {
  const m = machine(t);
  const policy = { protect: [(n) => /(^|\/)vault\/[^/]*$/.test(n)] };
  const grep = (input) => m.run(m.cursor('preToolUse', { tool_name: 'Grep', tool_input: { pattern: 'x', output_mode: 'content', ...input } }), { policy }).said.permission;
  assert.equal(grep({}), 'allow');
  assert.equal(grep({ file_path: path.join(m.proj, 'sub') }), 'allow');
  for (const p of ['vault', 'vault/plan.txt']) assert.equal(grep({ file_path: path.join(m.proj, p) }), 'deny');
  assert.equal(grep({ glob: 'vault/*' }), 'deny');
  assert.equal(grep({ file_path: path.dirname(key(m)) }), 'deny');
  assert.equal(grep({ file_path: path.join(m.proj, '.env') }), 'deny'); // Cursor cannot ask here
  assert.equal(grep({ pattern: '', glob: 'vault/*', output_mode: 'files_with_matches' }), 'allow'); // names only
});

test('cursor: the folders of a conversation are kept apart and thrown away later', (t) => {
  const m = machine(t);
  const [a, b] = [{ conversation_id: 'a' }, { conversation_id: '../b' }];
  noteFolders(m.home, a, ['/x', '/y'], 0);
  noteFolders(m.home, a, ['/x']);
  assert.deepEqual(foldersOf(m.home, a).sort(), ['/x', '/y']);
  assert.deepEqual(foldersOf(m.home, b), []);
  assert.deepEqual(foldersOf(m.home, {}), []);
  noteFolders(m.home, b, ['/z'], Date.now() + 31 * 86_400_000);
  assert.deepEqual(foldersOf(m.home, a), []);
  assert.deepEqual(foldersOf(m.home, b), ['/z']);
});
