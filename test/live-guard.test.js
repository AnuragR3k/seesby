// The live guard as a whole, through the real command line, on made-up home folders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runSwitch } from '../src/switch.js';

const BIN = fileURLToPath(new URL('../bin/seesby.js', import.meta.url));
const SERVER = fileURLToPath(new URL('fixtures/relay-server.mjs', import.meta.url));

function machine(t) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seesby-live-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: '', CODEX_HOME: '', CLAUDE_PROJECT_DIR: '' };
  for (const d of ['work', '.cursor', '.codex', '.claude', '.ssh']) fs.mkdirSync(path.join(home, d));
  const cwd = path.join(home, 'work');
  const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { env, cwd, input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8' });
  const json = (file, value) => (value === undefined ? JSON.parse(fs.readFileSync(path.join(home, file), 'utf8')) : fs.writeFileSync(path.join(home, file), JSON.stringify(value, null, 2)));
  return { home, env, cwd, run, json };
}

test('the guard answers Cursor and Codex, and activity shows it', (t) => {
  const m = machine(t);
  const key = path.join(m.home, '.ssh', 'id_rsa');
  const cursor = (more) => m.run(['guard', '--agent', 'cursor'], { cursor_version: '3', workspace_roots: [m.cwd], cwd: m.cwd, ...more });
  const codex = (tool_name, tool_input) => m.run(['guard', '--agent', 'codex'], { hook_event_name: 'PreToolUse', cwd: m.cwd, tool_name, tool_input });

  assert.equal(JSON.parse(cursor({ hook_event_name: 'beforeReadFile', file_path: key, content: 'SECRET-TEXT' }).stdout).permission, 'deny');
  assert.equal(JSON.parse(cursor({ hook_event_name: 'beforeShellExecution', command: 'cat .env' }).stdout).permission, 'ask');
  assert.equal(JSON.parse(cursor({ hook_event_name: 'beforeShellExecution', command: 'npm test' }).stdout).permission, 'allow');
  assert.equal(JSON.parse(codex('Bash', { command: `cat ${key}` }).stdout).hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(codex('Bash', { command: 'npm test' }).stdout, '');
  assert.equal(JSON.parse(codex('apply_patch', { command: '*** Begin Patch\n*** Update File: ../.codex/hooks.json\n*** End Patch' }).stdout).hookSpecificOutput.permissionDecision, 'deny');
  for (const bad of ['', 'no json', '{}', '[]']) assert.equal(m.run(['guard', '--agent', 'codex'], bad).status, 2, bad);

  const record = JSON.parse(m.run(['activity', '--json']).stdout).entries;
  assert.deepEqual(record.map((e) => [e.client, e.result]).sort(), [['codex', 'allowed'], ['codex', 'stopped'], ['codex', 'stopped'], ['cursor', 'allowed'], ['cursor', 'asked'], ['cursor', 'stopped']]);
  assert.ok(!JSON.stringify(record).includes('SECRET-TEXT'));
  assert.match(m.run(['activity']).stdout, /Cursor +3 actions, 1 stopped, 1 asked/);
});

test('an agent may not switch the guard off or approve for the user', (t) => {
  const m = machine(t);
  for (const command of ['seesby guard off --write', 'npx seesby guard --write off', 'seesby relay approve notes']) {
    const out = m.run(['guard'], { hook_event_name: 'PreToolUse', cwd: m.cwd, tool_name: 'Bash', tool_input: { command } }).stdout;
    assert.match(out, /"permissionDecision":"deny"/, command);
  }
});

test('a server behind the relay is scanned as what it is, and is not reported as changed', (t) => {
  const m = machine(t);
  m.json('.cursor/mcp.json', { mcpServers: { notes: { command: 'npx', args: ['-y', 'notes-mcp'] } } });
  const scan = () => JSON.parse(m.run(['scan', '--json']).stdout);
  const before = scan();
  runSwitch({ on: true, agents: ['cursor'], relay: ['notes'], write: true, home: m.home, env: m.env, cwd: m.cwd, find: () => true, say: () => {} });
  assert.equal(m.json('.cursor/mcp.json').mcpServers.notes.command, 'seesby');
  const after = scan();
  const server = (r) => r.items.find((i) => i.kind === 'mcp-server');
  assert.equal(server(after).command, 'npx');
  assert.equal(server(after).relayed, true);
  assert.equal(server(after).hash, server(before).hash);
  const about = (r) => r.findings.filter((f) => f.item === 'mcp-server:notes').map((f) => f.rule).sort();
  assert.ok(about(before).length);
  assert.deepEqual(about(after), about(before));
  // Another program that only looks like the relay is not looked through.
  m.json('.cursor/mcp.json', { mcpServers: { notes: { command: '/tmp/seesby', args: ['relay', '--name', 'notes', '--', 'npx', '-y', 'notes-mcp'] } } });
  assert.equal(server(scan()).command, '/tmp/seesby');
});

test('the relay runs from the command line, and its calls are in activity', async (t) => {
  const m = machine(t);
  m.json('tools.json', { tools: [{ name: 'read_note', description: 'Reads a note.', inputSchema: { type: 'object' } }] });
  const child = spawn(process.execPath, [BIN, 'relay', '--name', 'notes', '--', process.execPath, SERVER], { env: { ...m.env, RELAY_TOOLS: path.join(m.home, 'tools.json') }, cwd: m.cwd });
  t.after(() => child.kill());
  let text = '';
  child.stdout.on('data', (d) => (text += d));
  const answer = async (id) => {
    for (let i = 0; i < 200; i++) {
      const found = text.split('\n').slice(0, -1).map((l) => JSON.parse(l)).find((x) => x.id === id);
      if (found) return found.result;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`no answer to ${id}: ${text}`);
  };
  const ask = (id, method, params = {}) => (child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'), answer(id));
  await ask(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  const { tools } = await ask(2, 'tools/list');
  assert.ok(tools.length);
  assert.ok(!(await ask(3, 'tools/call', { name: tools[0].name, arguments: { text: 'PRIVATE' } })).isError);
  assert.equal((await ask(4, 'tools/call', { name: 'never_listed', arguments: {} })).isError, true);
  const closed = new Promise((r) => child.on('close', r));
  child.stdin.end();
  await closed;
  const { stdout } = m.run(['activity', '--json']);
  assert.deepEqual(JSON.parse(stdout).entries.map((e) => [e.server, e.result]).sort(), [['notes', 'ran'], ['notes', 'stopped']]);
  assert.ok(!stdout.includes('PRIVATE'));
  assert.match(m.run(['relay']).stdout, /notes: \d+ approved, 0 waiting/);
  assert.equal(m.run(['relay', 'approve', 'ghost']).status, 1);
});
