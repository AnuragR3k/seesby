// seesby setup, always on a temporary home folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EditError, addItems, addToml } from '../src/edit.js';
import { gradeOf } from '../src/grade.js';
import { scan } from '../src/scan.js';
import { runSetup } from '../src/setup.js';
import { parseToml } from '../src/toml.js';
import { parseJson } from '../src/util.js';

const CLI = fileURLToPath(new URL('../bin/seesby.js', import.meta.url));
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
  const setup = (opts = {}) => {
    const lines = [];
    const code = runSetup({ home, env: {}, say: (s) => lines.push(s), ...opts });
    return { code, out: lines.join('\n') };
  };
  return { root, home, at, write, setup, read: (rel) => fs.readFileSync(at(rel), 'utf8') };
}

test('nothing is written without --write', (t) => {
  const { home, at, setup } = fixture(t);
  for (const d of ['.claude', '.codex', '.gemini']) fs.mkdirSync(at(d));
  const { code, out } = setup();
  assert.equal(code, 0);
  for (const s of ['Claude Code', 'Codex', 'Gemini CLI', '(new file)', 'Nothing was changed', 'seesby setup --write']) assert.ok(out.includes(s), s);
  assert.deepEqual(fs.readdirSync(home, { recursive: true }).sort(), ['.claude', '.codex', '.gemini']);
});

test('from nothing: files that only the user can read, an A, and a second run adds nothing', (t) => {
  const { home, root, at, setup, read } = fixture(t);
  const agents = ['claude-code', 'codex', 'gemini'];
  assert.equal(setup({ agents, write: true }).code, 0);
  const claude = JSON.parse(read('.claude/settings.json'));
  assert.ok(claude.permissions.deny.includes('Read(~/.ssh/**)') && claude.permissions.ask.includes('Read(//**/.env)'));
  assert.equal(claude.permissions.disableBypassPermissionsMode, 'disable');
  assert.equal(claude.permissions.allow, undefined); // it never allows more
  assert.deepEqual(parseToml(read('.codex/config.toml')), { shell_environment_policy: { ignore_default_excludes: false } });
  assert.deepEqual(JSON.parse(read('.gemini/settings.json')).security, { folderTrust: { enabled: true }, disableYoloMode: true, environmentVariableRedaction: { enabled: true } });
  if (process.platform !== 'win32') assert.equal(fs.statSync(at('.claude/settings.json')).mode & 0o777, 0o600);
  assert.equal(gradeOf(scan({ home, cwd: root, platform: 'linux', env: {}, saveState: false }))?.letter ?? 'A', 'A');
  const before = read('.claude/settings.json');
  const again = setup({ write: true });
  assert.equal(again.out.match(/Has all of this already/g).length, 3);
  assert.equal(read('.claude/settings.json'), before);
});

test('what is there stays: comments, own rules and own choices, with a backup', (t) => {
  const { write, setup, read } = fixture(t);
  const old = '{\n  // mine\n  "model": "opus",\n  "permissions": {\n    "allow": ["Bash(npm test)"],\n    "deny": [\n      "Read(~/.ssh/**)",\n      "Read(./private/**)" // keep\n    ],\n  },\n}\n';
  write('.claude/settings.json', old);
  write('.gemini/settings.json', '{"security":{"disableYoloMode":false}}');
  write('.codex/config.toml', '# mine\nmodel = "x"\n\n[shell_environment_policy] # env\ninherit = "core"\n\n[mcp_servers.a]\ncommand = "a"\n');
  const { code, out } = setup({ write: true });
  assert.equal(code, 0, out);
  const text = read('.claude/settings.json');
  const d = parseJson(text);
  assert.ok(text.includes('// mine') && text.includes('// keep'));
  assert.deepEqual(d.permissions.allow, ['Bash(npm test)']);
  assert.equal(d.permissions.deny.filter((x) => x === 'Read(~/.ssh/**)').length, 1);
  assert.ok(d.permissions.deny.includes('Read(./private/**)') && d.permissions.deny.includes('Read(~/.aws/**)'));
  assert.match(out, /You set security > disableYoloMode differently yourself/);
  assert.equal(JSON.parse(read('.gemini/settings.json')).security.disableYoloMode, false);
  assert.equal(read('.codex/config.toml'), '# mine\nmodel = "x"\n\n[shell_environment_policy] # env\nignore_default_excludes = false\ninherit = "core"\n\n[mcp_servers.a]\ncommand = "a"\n');
  const undo = /To undo: (cp .+)/.exec(out)?.[1];
  if (undo) {
    spawnSync('sh', ['-c', undo]);
    assert.equal(read('.claude/settings.json'), old);
  }
});

test('files it is not sure about are left alone, and the others still done', (t) => {
  const { write, setup, read } = fixture(t);
  const bad = { '.claude/settings.json': '{"permissions":{"deny":"all"}}', '.codex/config.toml': 'shell_environment_policy = { inherit = "core" }\n' };
  for (const [f, text] of Object.entries(bad)) write(f, text);
  write('.gemini/settings.json', '');
  const { code, out } = setup({ write: true });
  assert.equal(code, 1);
  assert.equal(out.match(/Not changed/g).length, 2);
  for (const [f, text] of Object.entries(bad)) assert.equal(read(f), text);
  assert.equal(JSON.parse(read('.gemini/settings.json')).security.disableYoloMode, true);
});

test('a link does not lead a new file out of the home folder', posix, (t) => {
  const { root, at, setup } = fixture(t);
  fs.mkdirSync(path.join(root, 'other'));
  fs.symlinkSync(path.join(root, 'other'), at('.claude'));
  const { code, out } = setup({ write: true });
  assert.equal(code, 1);
  assert.match(out, /outside/);
  assert.deepEqual(fs.readdirSync(path.join(root, 'other')), []);
});

test('adding to a list keeps the way it is written', () => {
  const add = (text) => addItems(text, ['a'], ['x', 'y']);
  assert.equal(add('{"a":[]}'), '{"a":["x", "y"]}');
  assert.equal(add('{"a": ["1"]}'), '{"a": ["1", "x", "y"]}');
  assert.equal(add('{\r\n  "a": [\r\n    "1"\r\n  ]\r\n}'), '{\r\n  "a": [\r\n    "1",\r\n    "x",\r\n    "y"\r\n  ]\r\n}');
  assert.deepEqual(parseJson(add('{"a": ["1", /* c */ ], }')).a, ['1', 'x', 'y']);
  assert.deepEqual(parseJson(add('{"a": [ // none\n]}')).a, ['x', 'y']);
  for (const text of ['{"a":{}}', '{}', '{"a":["1"],"a":["2"]}', '{"a":[']) assert.throws(() => add(text), EditError);
});

test('adding to TOML, or not at all', () => {
  const add = (text) => addToml(text, ['t', 'k'], false);
  assert.equal(add(''), '[t]\nk = false\n');
  assert.equal(add('a = 1'), 'a = 1\n\n[t]\nk = false\n');
  assert.equal(add('[t]'), '[t]\nk = false');
  assert.equal(add('a = 1\r\n[t]\r\nb = 2\r\n'), 'a = 1\r\n[t]\r\nk = false\r\nb = 2\r\n');
  assert.equal(add('a = """\n[t]\n"""\n[t.sub]\nb = 2\n'), 'a = """\n[t]\n"""\n[t.sub]\nb = 2\n\n[t]\nk = false\n');
  for (const text of ['t.a = 1\n', 't = { a = 1 }\n', '[[t]]\na = 1\n', '[t]\nk = true\n']) assert.throws(() => add(text), EditError, text);
});

test('the command line', (t) => {
  const { home } = fixture(t);
  const run = (...args) => spawnSync(process.execPath, [CLI, 'setup', ...args], { encoding: 'utf8', cwd: home, env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home } });
  assert.match(run().stderr, /Found none of Claude Code, Codex, Gemini CLI here/);
  assert.match(run('--agent', 'cursor').stderr, /no starter setup for "cursor"/);
  const r = run('--agent', 'codex', '--write');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(home, '.codex', 'config.toml')));
});
