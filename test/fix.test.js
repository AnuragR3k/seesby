// seesby fix, always on a temporary home folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scan } from '../src/scan.js';
import { EditError, editText } from '../src/edit.js';
import { planFixes, runFix, writeFix } from '../src/fix.js';

const CLI = fileURLToPath(new URL('../bin/seesby.js', import.meta.url));
const posix = { skip: process.platform === 'win32' };
const KEY = 'sk-ant-abcdefghijklmnopqrstuvwxyz0123';

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seesby-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const proj = path.join(root, 'proj');
  fs.mkdirSync(home);
  fs.mkdirSync(proj);
  const write = (rel, data, base = home) => {
    const f = path.join(base, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data));
    return f;
  };
  const fix = (names = [], opts = {}) => {
    const lines = [];
    const code = runFix({ names, home, cwd: proj, platform: 'linux', env: {}, say: (s) => lines.push(s), ...opts });
    return { code, out: lines.join('\n') };
  };
  const look = () => scan({ home, cwd: proj, platform: 'linux', env: {}, saveState: false, allProjects: false });
  const plan = () => planFixes(look().findings, home);
  return { root, home, proj, write, fix, look, plan };
}
const read = (f) => fs.readFileSync(f, 'utf8');
const json = (text, keys, to, from = true) => editText(text, 'json', [{ keys, from, to }]).text;
const toml = (text, keys, to, from) => editText(text, 'toml', [{ keys, from, to }]).text;

test('fix: a preview writes nothing and shows no secret', (t) => {
  const { root, write, fix } = fixture(t);
  const f = write('.claude/settings.json', `{"env":{"API_KEY":"${KEY}"},"skipDangerousModePermissionPrompt":true,"x":"nearby-value"}`);
  write('.gemini/settings.json', { mcpServers: { [KEY]: { command: 'x', trust: true, env: { T: 'nearby-value' } } } });
  const before = fs.readdirSync(root, { recursive: true }).sort();
  const text = read(f);
  const { code, out } = fix();
  assert.equal(code, 0);
  assert.match(out, /- "skipDangerousModePermissionPrompt": true/);
  assert.match(out, /SL012/);
  assert.match(out, /fix --write/);
  assert.ok(!out.includes(KEY) && !out.includes('nearby-value'), out);
  assert.equal(read(f), text);
  assert.deepEqual(fs.readdirSync(root, { recursive: true }).sort(), before);
});

test('fix: every repair makes its warning go away and changes nothing else', (t) => {
  const { home, proj, write, fix, look } = fixture(t);
  write('.claude/settings.json', { permissions: { defaultMode: 'bypassPermissions', deny: ['a'] }, defaultMode: 'bypassPermissions', skipDangerousModePermissionPrompt: true, enableAllProjectMcpServers: true });
  write('.claude/settings.json', { enableAllProjectMcpServers: true }, proj);
  write('.codex/config.toml', 'approval_policy = "never"\nsandbox_mode = "danger-full-access"\n[profiles."a.b"]\nsandbox_mode = "danger-full-access"\napproval_policy = "never"\n[profiles.ok]\napproval_policy = "never"\n');
  write('.copilot/settings.json', { defaultPermissionMode: 'allow-all' });
  write('.cursor/cli-config.json', { approvalMode: 'unrestricted' });
  write('.config/devin/config.json', { permission_mode: 'bypass', local_tools_bypass_permissions: true });
  write('.config/Code/User/settings.json', { 'chat.tools.global.autoApprove': true, 'chat.permissions.default': 'autopilot', 'chat.defaultConfiguration': { approvals: 'allowAll', other: 1 }, 'security.workspace.trust.enabled': false });
  write('.gemini/settings.json', { security: { folderTrust: { enabled: false } }, mcpServers: { 'a.b': { command: 'x', trust: true } } });
  const had = look().findings.filter((f) => ['SL001', 'SL002', 'SL004', 'SL009'].includes(f.rule));
  assert.deepEqual([...new Set(had.map((f) => f.client))].sort(), ['claude-code', 'codex', 'copilot', 'cursor', 'gemini', 'vscode', 'windsurf']);
  const { code, out } = fix([], { write: true });
  assert.equal(code, 0, out);
  assert.deepEqual(look().findings.filter((f) => ['SL001', 'SL002', 'SL004', 'SL009'].includes(f.rule)), []);
  const now = (f) => JSON.parse(read(path.join(home, f)));
  assert.deepEqual(now('.claude/settings.json'), { permissions: { deny: ['a'] }, enableAllProjectMcpServers: false });
  assert.deepEqual(now('.copilot/settings.json'), { defaultPermissionMode: 'manual' });
  assert.deepEqual(now('.cursor/cli-config.json'), { approvalMode: 'allowlist' });
  assert.deepEqual(now('.config/devin/config.json'), {});
  assert.deepEqual(now('.config/Code/User/settings.json'), { 'chat.defaultConfiguration': { other: 1 }, 'security.workspace.trust.enabled': true });
  assert.deepEqual(now('.gemini/settings.json'), { security: { folderTrust: { enabled: true } }, mcpServers: { 'a.b': { command: 'x' } } });
  assert.equal(read(path.join(home, '.codex/config.toml')), 'approval_policy = "on-request"\nsandbox_mode = "workspace-write"\n[profiles."a.b"]\nsandbox_mode = "workspace-write"\napproval_policy = "on-request"\n[profiles.ok]\napproval_policy = "never"\n');
});

test('fix: comments, order, indentation, line endings, BOM and the last newline survive', (t) => {
  const { write, fix } = fixture(t);
  const f = write('.claude/settings.json', '\uFEFF{\r\n\t// first, "skipDangerousModePermissionPrompt": true\r\n\t"z": 1.0,   /* odd */\r\n\t"skipDangerousModePermissionPrompt": true, // mine\r\n\t"enableAllProjectMcpServers" : true ,\r\n\t"a": "\\u0041 // no",\r\n}');
  const c = write('.codex/config.toml', '# top\r\napproval_policy = "never"   # why\r\nsandbox_mode=\'danger-full-access\'\r\ntext = """\r\nsandbox_mode = "danger-full-access"\r\n"""\r\n\r\n[ mcp_servers.x ]\r\ncommand = "node" ');
  assert.equal(fix([], { write: true }).code, 0);
  assert.equal(read(f), '\uFEFF{\r\n\t// first, "skipDangerousModePermissionPrompt": true\r\n\t"z": 1.0,   /* odd */\r\n\t// mine\r\n\t"enableAllProjectMcpServers" : false ,\r\n\t"a": "\\u0041 // no",\r\n}');
  assert.equal(read(c), '# top\r\napproval_policy = "on-request"   # why\r\nsandbox_mode=\'workspace-write\'\r\ntext = """\r\nsandbox_mode = "danger-full-access"\r\n"""\r\n\r\n[ mcp_servers.x ]\r\ncommand = "node" ');
});

test('fix: removing a setting leaves tidy JSON wherever it stands', () => {
  for (const [before, after] of [
    ['{"k":true}', '{}'],
    ['{ "k": true }', '{ }'],
    ['{"k": true, "a": 1}', '{"a": 1}'],
    ['{"a": 1, "k": true}', '{"a": 1}'],
    ['{"a": 1, "k": true, "b": 2}', '{"a": 1, "b": 2}'],
    ['{\n  "a": 1,\n  "k": true\n}\n', '{\n  "a": 1\n}\n'],
    ['{\n  "k": true,\n  "a": 1\n}\n', '{\n  "a": 1\n}\n'],
    ['{\n  "a": 1, // x\n  "k": true // y\n}', '{\n  "a": 1 // x\n  // y\n}'],
    ['{\n  "a": 1,\n  "k": true,\n}', '{\n  "a": 1,\n}'],
    ['{\n  "a": 1\n  , "k": true\n}', '{\n  "a": 1\n}'],
    ['{\n  "a": 1, "k": true,\n  "b": 2\n}', '{\n  "a": 1,\n  "b": 2\n}'],
    ['{"a": "}, \\"k\\": true", "k" : true /* c */ , "b": [{"k": true}]}', '{"a": "}, \\"k\\": true", /* c */ "b": [{"k": true}]}'],
  ]) assert.equal(json(before, ['k'], undefined).replace(/ +(?=\/\*)/, ' ').replace(/(?<=\*\/) +/, ' '), after, before);
});

test('fix: text it cannot be sure about is refused', () => {
  for (const text of ['{"k":true,"k":true}', '{"k":false,"\\u006b":true}', '{"k":true,"b":{"c":1,"c":2}}', '{"k": /* c */ true}', '{"k":true', '{"k":true} x', '{"k":true} /*', '{"k":"true"}', '[]', '', `${'{"a":'.repeat(50_000)}1`]) {
    assert.throws(() => json(text, ['k'], undefined), EditError, text.slice(0, 40));
  }
  for (const text of ['a = "never"\na = "never"', '[t]\n[t]\n', 'a = """never"""', 'a = [\n"never"]', 't = { a = "never" }', 'x = """\na = "never"\n"""', 'x = """\\"""\na = "never"\n"""']) {
    assert.throws(() => toml(text, ['a'], 'on-request', 'never'), /safely|twice/, text);
  }
  assert.equal(toml('[[l]]\n[l.p]\na = "never"\n[[l]]\n[l.p]\na = "x"\n[q]\na = "never"', ['q', 'a'], 'ok', 'never').split('\n').at(-1), 'a = "ok"');
});

test('fix: text inside a long TOML string is never a setting', (t) => {
  const { write, fix } = fixture(t);
  const both = 'approval_policy = "never"\nsandbox_mode = "danger-full-access"\n';
  const start = `developer_instructions = """Prefer "C#" here"""\nnotes = """\nNever suggest:\n${both}"""\n`;
  const f = write('.codex/config.toml', start);
  assert.match(fix([], { write: true }).out, /nothing Seesby can repair/);
  assert.equal(read(f), start);
  // The real settings after it are found and repaired.
  write('.codex/config.toml', start + both);
  assert.equal(fix([], { write: true }).code, 0);
  assert.equal(read(f), `${start}approval_policy = "on-request"\nsandbox_mode = "workspace-write"\n`);
});

test('fix: a __proto__ key is an ordinary key', () => {
  const text = '{"__proto__": {"k": true}, "k": true}';
  assert.equal(json(text, ['k'], undefined), '{"__proto__": {"k": true}}');
  assert.throws(() => json('{"__proto__": {"k": true}}', ['k'], undefined));
});

test('fix: a backup is kept in private, the mode stays, and undo works', posix, (t) => {
  const { home, write, fix } = fixture(t);
  const text = `{"skipDangerousModePermissionPrompt":true,"env":{"API_KEY":"${KEY}"}}`;
  const f = write('.claude/settings.json', text);
  fs.chmodSync(f, 0o640);
  const { out } = fix(['sl002'], { write: true });
  assert.ok(!out.includes(KEY));
  const dir = path.join(home, '.seesby', 'backups');
  const [run] = fs.readdirSync(dir);
  const [file] = fs.readdirSync(path.join(dir, run));
  const mode = (p) => fs.statSync(p).mode & 0o777;
  assert.deepEqual([dir, path.join(dir, run), path.join(dir, run, file), f].map(mode), [0o700, 0o700, 0o600, 0o640]);
  assert.equal(read(path.join(dir, run, file)), text);
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ['settings.json']);
  assert.notEqual(read(f), text);
  assert.equal(spawnSync('sh', ['-c', out.match(/To undo: (.*)/)[1]]).status, 0);
  assert.equal(read(f), text);
  assert.equal(mode(f), 0o640);
});

test('fix: a link inside the home folder is followed, one that leads out is refused', posix, (t) => {
  const { root, home, proj, write, fix } = fixture(t);
  const bad = { skipDangerousModePermissionPrompt: true };
  const dot = write('dotfiles/claude.json', bad);
  fs.mkdirSync(path.join(home, '.claude'));
  const link = path.join(home, '.claude', 'settings.json');
  fs.symlinkSync(dot, link);
  const outside = write('outside.json', bad, root);
  fs.mkdirSync(path.join(proj, '.claude'));
  fs.symlinkSync(outside, path.join(proj, '.claude', 'settings.json'));
  fs.symlinkSync(dot, path.join(proj, '.claude', 'settings.local.json')); // a repository reaching into the home folder
  const { code, out } = fix([], { write: true });
  assert.equal(code, 1);
  assert.equal(out.match(/link to a file outside the project/g).length, 2);
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.equal(read(dot), '{}');
  assert.equal(read(outside), JSON.stringify(bad));
});

test('fix: files of an organization, with two names, or not in UTF-8 are refused', posix, (t) => {
  const { home, write, fix } = fixture(t);
  const bad = { skipDangerousModePermissionPrompt: true };
  const f = write('.claude/settings.json', bad);
  const finding = { rule: 'SL002', client: 'claude-code', scope: 'managed', project: null, source: f, item: null };
  assert.match(planFixes([finding], home).refused[0].why, /organization/);
  fs.linkSync(f, path.join(home, 'other'));
  assert.match(fix().out, /another name/);
  fs.rmSync(path.join(home, 'other'));
  write('.claude/settings.json', Buffer.from('{"skipDangerousModePermissionPrompt":true,"a":"\xff"}', 'latin1'));
  assert.match(fix([], { write: true }).out, /not UTF-8/);
});

test('fix: a file edited or swapped after it was read is left alone', (t) => {
  const { home, write, plan } = fixture(t);
  const f = write('.claude/settings.json', { skipDangerousModePermissionPrompt: true });
  const [file] = plan().files;
  const newer = '{"skipDangerousModePermissionPrompt":true,"new":1}';
  fs.writeFileSync(f, newer);
  assert.throws(() => writeFix(file, path.join(home, 'backup')), /changed/);
  assert.equal(read(f), newer);
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ['settings.json']);
});

test('fix: other projects are left out unless named', (t) => {
  const { root, home, write, fix } = fixture(t);
  const other = path.join(root, 'other');
  const f = write('.claude/settings.json', { enableAllProjectMcpServers: true }, other);
  write('.claude.json', { projects: { [other]: {} } });
  assert.match(fix([], { write: true }).out, /nothing Seesby can repair/);
  assert.ok(!fs.existsSync(path.join(home, '.seesby')));
  assert.equal(fix([], { write: true, projects: [other] }).code, 0);
  assert.match(read(f), /false/);
});

test('fix: a rule and a name narrow it, and the rest needs a person', (t) => {
  const { home, write, fix } = fixture(t);
  const g = write('.gemini/settings.json', { mcpServers: { a: { command: 'x', trust: true }, b: { command: 'npx', args: ['p'], trust: true } } });
  write('.claude/settings.json', { skipDangerousModePermissionPrompt: true });
  assert.equal(fix(['SL009', 'a'], { write: true }).code, 0);
  assert.deepEqual(Object.values(JSON.parse(read(g)).mcpServers).map((s) => s.trust), [undefined, true]);
  assert.match(read(path.join(home, '.claude/settings.json')), /skip/);
  assert.match(fix(['SL010']).out, /Needs a person[^]*Fix: Pin an exact version/);
  for (const names of [['SL999'], ['SL031'], ['SL009', 'none'], ['SL003']]) {
    const r = fix(names, { write: true });
    assert.equal(r.code, 1);
    assert.match(r.out, /Nothing was changed/);
  }
});

test('fix: names made to look like commands or terminal codes do no harm', posix, (t) => {
  const { root, home, write } = fixture(t);
  const odd = path.join(root, "p'; touch hacked #\n\x1b[2J");
  write('.claude/settings.json', { skipDangerousModePermissionPrompt: true }, odd);
  const plain = path.join(root, "it's; touch hacked");
  const f = write('.gemini/settings.json', { mcpServers: { 'a\x1b[2J\n': { command: 'x', trust: true } } }, plain);
  const text = read(f);
  const lines = [];
  runFix({ home, cwd: plain, projects: [odd], env: {}, platform: 'linux', write: true, say: (s) => lines.push(s) });
  const out = lines.join('\n');
  assert.ok(!out.includes('\x1b'));
  assert.match(out, /copy the backup over the file/);
  assert.equal(spawnSync('sh', ['-c', out.match(/To undo: (.*)/)[1]], { cwd: root }).status, 0);
  assert.ok(!fs.existsSync(path.join(root, 'hacked')));
  assert.equal(read(f), text);
});

test('fix: the command line previews by default and --write belongs to it', (t) => {
  const { home, proj, write } = fixture(t);
  const f = write('.claude/settings.json', { enableAllProjectMcpServers: true });
  const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home };
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: proj, encoding: 'utf8', env });
  assert.match(run('fix').stdout, /This would change[^]*Nothing was changed/);
  assert.match(read(f), /true/);
  assert.equal(run('scan', '--write').status, 1);
  assert.equal(run('fix', 'SL004', '--write').status, 0);
  assert.match(read(f), /false/);
});
