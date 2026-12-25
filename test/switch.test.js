// seesby guard on and off, always on a temporary home folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { editServer, removeText } from '../src/edit.js';
import { findProgram, runSwitch } from '../src/switch.js';
import { parseToml } from '../src/toml.js';
import { parseJson } from '../src/util.js';

const posix = { skip: process.platform === 'win32' };

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seesby-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  const at = (rel) => path.join(home, rel);
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
    fs.writeFileSync(at(rel), text);
  };
  const run = (on, opts = {}) => {
    const lines = [];
    const code = runSwitch({ on, home, cwd: home, env: {}, platform: 'linux', find: () => true, say: (s) => lines.push(s), ...opts });
    return { code, out: lines.join('\n') };
  };
  const files = () => fs.readdirSync(home, { recursive: true }).sort();
  return { root, home, at, write, run, files, read: (rel) => fs.readFileSync(at(rel), 'utf8') };
}

const FILES = ['.claude/settings.json', '.cursor/hooks.json', '.codex/hooks.json'];

test('nothing is written without --write', (t) => {
  const { at, run, files } = fixture(t);
  for (const d of ['.claude', '.cursor', '.codex']) fs.mkdirSync(at(d));
  const { code, out } = run(true);
  assert.equal(code, 0, out);
  for (const s of ['beforeShellExecution', 'seesby guard --agent codex', 'PostToolUse', 'Nothing was changed', 'seesby guard on --write']) assert.ok(out.includes(s), s);
  assert.deepEqual(files(), ['.claude', '.codex', '.cursor']);
});

test('new files: exactly these hooks, and off removes the files again', (t) => {
  const { at, run, read } = fixture(t);
  for (const d of ['.claude', '.cursor', '.codex']) fs.mkdirSync(at(d));
  const on = run(true, { write: true });
  assert.equal(on.code, 0, on.out);
  assert.match(on.out, /type \/hooks/);
  const hook = { command: 'seesby guard --agent cursor', timeout: 30, failClosed: true };
  assert.deepEqual(JSON.parse(read('.cursor/hooks.json')), { version: 1, hooks: { beforeShellExecution: [hook], beforeMCPExecution: [hook], beforeReadFile: [hook], preToolUse: [{ ...hook, matcher: 'Write|Delete|Grep' }] } });
  assert.equal(JSON.parse(read('.codex/hooks.json')).hooks.PreToolUse[0].matcher, '^(Bash|apply_patch|mcp__.*)$');
  assert.equal(JSON.parse(read('.claude/settings.json')).hooks.PreToolUse[0].hooks[0].command, 'seesby guard');
  assert.equal(run(true, { write: true }).out.match(/already/g).length, 3);
  assert.equal(run(false, { write: true }).code, 0);
  for (const f of FILES) assert.ok(!fs.existsSync(at(f)), f);
});

test('on then off gives back the same bytes, and hooks that are there stay', (t) => {
  const { write, run, read, at } = fixture(t);
  const old = {
    '.claude/settings.json': '{\r\n  // mine\r\n  "model": "x",\r\n  "hooks": {\r\n    "PreToolUse": [{ "matcher": "Bash", "hooks": [{ "type": "command", "command": "mine.sh" }] }]\r\n  },\r\n}\r\n',
    '.cursor/hooks.json': '{"version":1,"hooks":{"beforeReadFile":[],"stop":[{"command":"bye"}]}}',
    '.codex/hooks.json': '{}\n',
  };
  for (const [f, text] of Object.entries(old)) write(f, text);
  write('.codex/config.toml', '[hooks]\nx = 1\n');
  const on = run(true, { write: true });
  assert.equal(on.code, 0, on.out);
  assert.match(on.out, /two places/);
  assert.ok(read('.claude/settings.json').includes('// mine') && read('.claude/settings.json').includes('mine.sh'));
  assert.equal(parseJson(read('.cursor/hooks.json')).hooks.stop[0].command, 'bye');
  const added = read('.cursor/hooks.json');
  assert.match(run(false).out, /Would remove/);
  assert.equal(read('.cursor/hooks.json'), added);
  assert.equal(run(false, { write: true }).code, 0);
  for (const [f, text] of Object.entries(old)) assert.equal(read(f), text, f);
  assert.ok(fs.existsSync(at('.codex/hooks.json')));
});

test('off after the user edited the file takes only its own hooks out', (t) => {
  const { write, run, read, at } = fixture(t);
  write('.cursor/hooks.json', '{\n  "version": 1,\n  "hooks": {\n    "stop": [{ "command": "bye" }]\n  }\n}\n');
  fs.mkdirSync(at('.codex'));
  run(true, { write: true });
  for (const f of ['.cursor/hooks.json', '.codex/hooks.json']) {
    const d = JSON.parse(read(f));
    (d.hooks.beforeShellExecution ?? d.hooks.PreToolUse).push({ command: 'later' });
    write(f, JSON.stringify(d, null, 2));
  }
  assert.equal(run(false, { write: true }).code, 0);
  assert.deepEqual(JSON.parse(read('.cursor/hooks.json')), { version: 1, hooks: { stop: [{ command: 'bye' }], beforeShellExecution: [{ command: 'later' }] } });
  assert.deepEqual(JSON.parse(read('.codex/hooks.json')), { hooks: { PreToolUse: [{ command: 'later' }] } });
});

test('a guard that is there in another form is left alone', (t) => {
  const { write, run, read } = fixture(t);
  const old = '{"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"node \'/o p/bin/seesby.js\' guard"}]}]}}';
  write('.claude/settings.json', old);
  assert.match(run(true, { write: true }).out, /already/);
  assert.equal(read('.claude/settings.json'), old);
});

test('a path to seesby is quoted, and a missing program stops everything', (t) => {
  const { at, run, read, files, root } = fixture(t);
  fs.mkdirSync(at('.cursor'));
  assert.throws(() => run(true, { write: true, find: () => false }), /npm install -g seesby/);
  assert.deepEqual(files(), ['.cursor']);
  run(true, { write: true, command: '/my apps/seesby' });
  assert.equal(JSON.parse(read('.cursor/hooks.json')).hooks.beforeReadFile[0].command, "'/my apps/seesby' guard --agent cursor");
  assert.match(run(true).out, /already/);
  run(false, { write: true });
  run(true, { write: true, platform: 'win32', command: 'C:\\Program Files\\seesby.cmd' });
  assert.equal(JSON.parse(read('.cursor/hooks.json')).hooks.beforeReadFile[0].command, '"C:\\Program Files\\seesby.cmd" guard --agent cursor');
  // The folder npx adds to PATH does not count: the app will not have it.
  const bin = path.join(root, 'node_modules', '.bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'seesby'), '', { mode: 0o755 });
  assert.equal(findProgram('seesby', { PATH: bin }, 'linux'), false);
});

test('a broken file or a link out of home is refused, and the others still done', posix, (t) => {
  const { write, run, read, at, root } = fixture(t);
  write('.claude/settings.json', '{ broken');
  fs.writeFileSync(path.join(root, 'outside.json'), '{}');
  fs.mkdirSync(at('.cursor'));
  fs.symlinkSync(path.join(root, 'outside.json'), at('.cursor/hooks.json'));
  fs.mkdirSync(at('.codex'));
  const { code, out } = run(true, { write: true });
  assert.equal(code, 1);
  assert.equal(out.match(/Not changed/g).length, 2, out);
  assert.equal(read('.claude/settings.json'), '{ broken');
  assert.equal(fs.readFileSync(path.join(root, 'outside.json'), 'utf8'), '{}');
  assert.ok(read('.codex/hooks.json').includes('seesby guard'));
});

test('relay: each app and file form is wrapped, and off gives back the same bytes', (t) => {
  const { write, run, read, home } = fixture(t);
  const project = path.join(home, 'p');
  const old = {
    '.cursor/mcp.json': '{\n  // c\n  "mcpServers": {\n    "notes": {\n      "command": "npx",\n      "args": [\n        "notes-mcp", // why\n        "-x"\n      ],\n      "env": { "A": "1" }\n    }\n  }\n}\n',
    '.codex/config.toml': "# mine\r\n[mcp_servers.notes] # n\r\ncommand = 'npx'\r\nargs = ['notes-mcp'] # a\r\nenv = { A = \"1\" }\r\n",
    '.claude.json': JSON.stringify({ projects: { [project]: { mcpServers: { notes: { command: 'npx', args: ['notes-mcp'] } } } } }),
    'p/.mcp.json': '{"mcpServers":{"notes":{"command":"npx","args":[]},"web":{"url":"https://example.com/mcp"}}}',
  };
  for (const [f, text] of Object.entries(old)) write(f, text);
  const opts = { relay: ['notes'], cwd: project };
  assert.match(run(true, opts).out, /Nothing was changed/);
  assert.equal(read('.cursor/mcp.json'), old['.cursor/mcp.json']);
  const on = run(true, { ...opts, write: true });
  assert.equal(on.code, 0, on.out);
  assert.match(on.out, /is in 4 places/);
  assert.doesNotMatch(on.out, /shows it as changed/); // a scan looks through the relay
  const wrapped = ['relay', '--name', 'notes', '--', 'npx', 'notes-mcp'];
  assert.deepEqual(parseToml(read('.codex/config.toml')).mcp_servers.notes, { command: 'seesby', args: wrapped, env: { A: '1' } });
  assert.deepEqual(parseJson(read('.cursor/mcp.json')).mcpServers.notes, { command: 'seesby', args: [...wrapped, '-x'], env: { A: '1' } });
  assert.match(run(true, { ...opts, write: true }).out, /already/);
  assert.equal(run(false, { ...opts, write: true }).code, 0);
  for (const [f, text] of Object.entries(old)) assert.equal(read(f), text, f);
  const web = run(true, { relay: ['web', 'none'], cwd: project });
  assert.equal(web.code, 1);
  assert.match(web.out, /web address/);
  assert.match(web.out, /No MCP server called "none"/);
});

test('relay: what cannot be edited safely is said, not guessed', (t) => {
  const { write, run, read } = fixture(t);
  const old = 'mcp_servers.a = { command = "npx", args = ["x"] }\n';
  write('.codex/config.toml', old);
  const { code, out } = run(true, { relay: ['a'], write: true });
  assert.equal(code, 1);
  assert.match(out, /by hand/);
  assert.equal(read('.codex/config.toml'), old);
});

test('the careful edits keep everything else', () => {
  assert.equal(removeText('{"a": [1, 2, 3]}', ['a', 1]), '{"a": [1, 3]}');
  assert.equal(editServer('{"s":{"command":"c"}}', 'json', ['s'], { command: 'seesby', put: ['relay', '--', 'c'] }), '{"s":{"command":"seesby", "args": ["relay", "--", "c"]}}');
  assert.equal(editServer('[s]\r\ncommand = "c"\r\n', 'toml', ['s'], { command: 'z', put: ['c'] }), '[s]\r\ncommand = "z"\r\nargs = ["c"]\r\n');
});
