import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, CheckError } from '../src/check.js';
import { checkMarkdown, checkText } from '../src/check-report.js';
import { readScan, reportHtml } from '../src/customer-report.js';
import { mcpServerItems } from '../src/inventory.js';
import { PolicyError, checkPolicy, identities, readPolicy } from '../src/policy.js';
import { toJson } from '../src/report.js';
import { scan } from '../src/scan.js';

const CLI = fileURLToPath(new URL('../bin/seesby.js', import.meta.url));
const cmd = (command, ...args) => ({ command, args });
const item = (cfg) => mcpServerItems({ x: cfg }, { client: 'cursor', scope: 'user', source: 'f' })[0];
const policy = (p) => readPolicy(JSON.stringify(p));
const judge = (cfg, p) => checkPolicy(item(cfg), policy(p)).map((f) => f.rule);
const names = (cfg) => identities(item(cfg)).map((i) => `${i.what}:${i.name}`);

test('a server is known by what it runs, not by its arguments', () => {
  assert.deepEqual(names(cmd('npx', '-y', 'evil', '@ok/pkg')), ['package:evil']);
  assert.deepEqual(names(cmd('npx', '-p', '@ok/pkg', '-p', 'evil', 'run')), ['package:@ok/pkg', 'package:evil']);
  assert.deepEqual(names(cmd('npx', 'mcp-remote', 'https://mcp.example.com/sse')), ['package:mcp-remote', 'address:mcp.example.com']);
  assert.deepEqual(names(cmd('npx', 'github:me/evil')), ['package:null']);
  assert.deepEqual(names(cmd('npx', '--registry', 'https://r.example.com', '@ok/pkg')), ['package:null']);
  assert.deepEqual(names(cmd('docker', 'run', '-i', '--rm', '-e', 'ok/image', '-v', '/a:/b', 'ghcr.io/x/evil:1.2')), ['image:ghcr.io/x/evil']);
  assert.deepEqual(names(cmd('docker', 'run', '--name=a', 'localhost:5000/x@sha256:abc')), ['image:localhost:5000/x']);
  assert.deepEqual(names(cmd('npm', 'exec', 'github:me/evil')), ['package:null']);
  assert.deepEqual(names(cmd('bash', '-c', 'npx @ok/pkg & npx github:me/evil')), ['package:@ok/pkg', 'package:null']);
  assert.deepEqual(names(cmd('uvx', '--with', 'git+https://example.com/x', 'ok')), ['package:ok', 'package:null']);
  assert.deepEqual(names(cmd('docker', 'compose', 'up')), ['image:null']);
  assert.deepEqual(names({ url: 'https://ok.example.com@evil.example/x' }), ['address:evil.example']);
  assert.deepEqual(names({ url: 'nonsense' }), ['address:null']);
  assert.deepEqual(names(cmd('/opt/bin/Tool.exe', 'x')), ['local program:tool']);
});

test('allow and block', () => {
  const p = { allow: ['@ok/*', 'mcp.example.com', '*.corp.example'], block: ['@ok/bad'] };
  assert.deepEqual(judge(cmd('npx', '@ok/a@1.0.0'), p), []);
  assert.deepEqual(judge(cmd('npx', '@ok/bad@1.0.0'), p), ['SL091']);
  assert.deepEqual(judge(cmd('npx', '@okay/a'), p), ['SL090']);
  assert.deepEqual(judge(cmd('npx', '-p', '@ok/a', '-p', 'evil', 'x'), p), ['SL090']);
  assert.deepEqual(judge({ url: 'https://MCP.example.com/x' }, p), []);
  assert.deepEqual(judge({ url: 'https://a.corp.example/x' }, p), []);
  assert.deepEqual(judge({ url: 'https://corp.example.evil.test/x' }, p), ['SL090']);
  assert.deepEqual(judge(cmd('npx', 'git+https://example.com/@ok/a'), p), ['SL090']);
  assert.deepEqual(judge(cmd('node', 'server.js'), p), []);
  assert.deepEqual(judge(cmd('node', 'server.js'), { localPrograms: 'block' }), ['SL090']);
  assert.deepEqual(judge(cmd('node', 'server.js'), { localPrograms: 'block', allow: ['node'] }), []);
  assert.deepEqual(judge(cmd('npx', 'anything'), { block: ['x'] }), []); // no list of allowed ones
  assert.deepEqual(judge(cmd('npx', 'anything'), { allow: [] }), ['SL090']);
  assert.deepEqual(judge({ ...cmd('npx', 'evil'), disabled: true }, { allow: [] }), []);
  assert.match(checkPolicy(item(cmd('npx', 'evil')), policy({ allow: [], message: 'Ask\u001b[31m Bo.' }))[0].detail, /^The package evil is not on the list\. Ask.* Bo\.$/);
});

const LIST = policy({ allow: ['@ok/*', 'ok', 'ok/image', 'mcp-remote', 'supergateway', 'mcp.ok.dev'] });
const sh = (s) => ['bash', ['-c', s]];
const verdict = ([command, args, more]) => checkPolicy(mcpServerItems({ x: { ...(command ? { command } : {}), args, ...more } }, { client: 'claude-code', scope: 'user', source: 'f' })[0], LIST).length > 0;

test('what is not for sure on the list is stopped, however it is written', () => {
  for (const c of [
  ['npx', ['@ok/a@https://evil.example/x.tgz']], ['npx', ['@ok/a@github:me/evil']], ['uvx', ['ok@https://evil.example/x.whl']], ['uvx', ['--from', 'ok @ git+https://evil.example/x', 'ok']],
  ['npx', ['evil'], { type: 'stdio', url: 'https://mcp.ok.dev/' }], ['npx', ['evil'], { disabled: true }],
  ['docker', ['run', '-i', 'evil/image', 'npx', '@ok/a']], ['docker', ['run', '-eTOKEN', 'evil/image', 'ok/image']], ['docker', ['run', '--sig-proxy', 'evil/image', 'ok/image']], sh('docker run -i evil/image'),
  sh('npx mcp-remote https://evil.example/sse'), ['npx', ['supergateway', '--sse=https://evil.example']], ['npx', ['mcp-remote', '${U:-https://evil.example}']], ['npx', ['mcp-remote', '${U}']],
  ['pnpm', ['--silent', 'dlx', 'evil']], ['npm', ['--yes', 'exec', 'evil']], ['uv', ['--quiet', 'tool', 'run', 'evil']], ['${A:-npx}', ['evil']], ['${A:-/x/npx}', ['evil']],
  ['uvx', ['--refresh-package', 'ok', 'evil']], ['uvx', ['-w', 'ok', 'evil']], ['npx', ['--tag', 'ok', 'evil']], ['npx', ['--new-option', 'ok', 'evil']],
  ['npx', ['@ok/a'], { env: { npm_config_registry: 'https://evil.example' } }], ['npx', ['--@ok:registry=https://npm.corp', '@ok/a']], sh('npm_config_registry=https://e.example npx @ok/a'),
  [null, [], { url: 'https://mcp.ok.dev', headersHelper: 'npx evil' }], ['cmd', ['/c', 'npx', 'evil']], ['cmd', ['/s', '/c', 'npx evil']], sh('npx @ok/a & npx evil'), sh("sh -c 'npx evil'"), sh('npx $(echo evil)'), sh('eval "npx evil"'), ['env', ['A=1', 'npx', 'evil']],
]) assert.equal(verdict(c), true, JSON.stringify(c));
});

test('ordinary ways to run an allowed server pass', () => {
  for (const c of [
  ['npx', ['-y', '@ok/a@1.0.0', '--port', '1']], ['uvx', ['--prerelease', 'allow', 'ok']], ['uvx', ['ok@latest', '--x', 'y']], ['uvx', ['--from', 'ok>=1.0', 'ok']], ['docker', ['run', '-i', '--rm', '-eTOKEN', 'ok/image']],
  ['docker', ['run', '-it', '--rm', '-e', 'A', '--name=x', '-v/a:/b', 'docker.io/ok/image:1.2', '--flag']], ['npx', ['mcp-remote', 'https://mcp.ok.dev/sse', '--header', 'Authorization: Bearer ${TOKEN}']],
  ['cmd', ['/c', 'npx', '-y', '@ok/a']], sh('npx -y @ok/a'), ['npx', ['@ok/a'], { env: { npm_config_registry: 'https://registry.npmjs.org/' } }], [null, [], { url: 'https://mcp.ok.dev/x' }], ['node', ['server.js']], ['${CLAUDE_PLUGIN_ROOT}/bin/run', []], ['npx', ['--', '@ok/a']], ['npm', ['exec', '--yes', '--', '@ok/a']], ['npx', ['-y', '@ok/fs', '/home/me/My Files']],
]) assert.equal(verdict(c), false, JSON.stringify(c));
});

test('a name in the list can say what it is, and is compared the way its registry does', () => {
  assert.deepEqual(judge(cmd('uvx', 'mcp_server.git'), { block: ['mcp-server_git'] }), ['SL091']);
  assert.deepEqual(judge(cmd('uvx', 'mcp_server_git'), { allow: ['mcp_server_git'] }), []);
  assert.deepEqual(judge(cmd('docker', 'run', 'evil/x:latest'), { block: ['docker.io/evil/x'] }), ['SL091']);
  assert.deepEqual(judge(cmd('npx', 'mcp.ok.dev'), { allow: ['host:mcp.ok.dev'] }), ['SL090']);
  assert.deepEqual(judge({ url: 'https://mcp.ok.dev/x' }, { allow: ['host:mcp.ok.dev'] }), []);
  assert.deepEqual(judge(cmd('npx', 'tool'), { allow: ['pypi:tool'] }), ['SL090']);
  assert.deepEqual(judge(cmd('uvx', 'tool'), { allow: ['pypi:tool'] }), []);
  assert.deepEqual(judge(cmd('docker', 'run', 'tool'), { allow: ['image:tool'] }), []);
  assert.deepEqual(judge({ url: 'http://[::1]:80/' }, { allow: ['::1'] }), []);
});

test('a mistake in the file is an error, never skipped', () => {
  for (const bad of ['', 'x', '[]', 'null', '{"alow":[]}', '{"allow":"x"}', '{"allow":[1]}', '{"allow":[" "]}', '{"allow":["https://a.example"]}', '{"allow":["pkg@1.0.0"]}', '{"allow":["npx"]}', '{"block":["evil/x:latest"]}', '{"allow":["a.example:8443"]}', '{"allow":["npm:"]}', '{"levels":{"SL999":"high"}}', '{"levels":{"SL010":"off"}}', '{"levels":{"toString":"high"}}', '{"localPrograms":true}', '{"message":5}', '{"__proto__":[]}']) {
    assert.throws(() => readPolicy(bad), PolicyError, bad);
  }
  assert.doesNotThrow(() => readPolicy('\uFEFF{}'));
  const slow = policy({ allow: [`${'*a'.repeat(200)}`] });
  const start = Date.now();
  checkPolicy(item(cmd('npx', 'a'.repeat(5000) + 'b')), slow);
  assert.ok(Date.now() - start < 1000);
});

function fixture(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'seesby-policy-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const [home, dir] = ['home', 'repo'].map((d) => path.join(root, d));
  fs.mkdirSync(home);
  fs.mkdirSync(dir);
  const write = (rel, data, base = dir) => {
    fs.mkdirSync(path.dirname(path.join(base, rel)), { recursive: true });
    fs.writeFileSync(path.join(base, rel), typeof data === 'string' ? data : JSON.stringify(data));
  };
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, stdio: 'pipe' });
  const save = () => (git('add', '-A', '-f'), git('commit', '-qm', 'x', '--allow-empty'));
  return { root, home, dir, write, git, save };
}

test('a scan uses the levels too, and accepted warnings stay accepted', (t) => {
  const x = fixture(t);
  x.write('.cursor/mcp.json', { mcpServers: { a: cmd('npx', 'evil') } }, x.home);
  const run = (p) => scan({ home: x.home, cwd: x.dir, platform: 'linux', env: {}, saveState: false, policy: p && policy(p) });
  const found = (r) => Object.fromEntries(r.findings.map((f) => [f.rule, f.severity]));
  assert.deepEqual(found(run()), { SL010: 'medium' });
  const r = run({ allow: [], levels: { SL010: 'critical', SL090: 'low' } });
  assert.deepEqual(found(r), { SL010: 'critical', SL090: 'low' });
  assert.deepEqual([r.findings[0].rule, r.counts.critical, r.counts.low], ['SL010', 1, 1]);
});

test('a pull request is judged by the rules from before it', (t) => {
  const x = fixture(t);
  const file = '.github/seesby-policy.json';
  x.git('init', '-q');
  x.git('checkout', '-q', '-b', 'main');
  x.write(file, { allow: ['good'], message: 'Ask security.' });
  x.write('.mcp.json', { mcpServers: { old: cmd('npx', 'already-here@1.0.0') } });
  x.save();
  x.git('checkout', '-q', '-b', 'pr');
  x.write('.mcp.json', { mcpServers: { old: cmd('npx', 'already-here@1.0.0'), good: cmd('npx', 'good@1.0.0'), good2: cmd('npx', 'evil@1.0.0') } });
  x.write(file, { allow: ['*'] });
  x.save();
  const r = check({ cwd: x.dir });
  assert.deepEqual(r.findings.map((f) => [f.rule, f.item]), [['SL090', 'mcp-server:good2']]);
  assert.match(checkText(r), /Stopped: this change adds 1 problem/);
  assert.match(checkText(r), /checked with the rules from before/);
  assert.match(checkMarkdown(r, 'high'), /Ask security/);
  assert.equal(spawnSync(process.execPath, [CLI, 'check'], { cwd: x.dir }).status, 2);

  x.git('checkout', '-q', 'main');
  x.write(file, '{ "alow": [] }');
  x.save();
  x.git('checkout', '-q', '-b', 'pr2');
  x.write('a.txt', 'a');
  x.save();
  assert.throws(() => check({ cwd: x.dir }), CheckError);
});

test('without a policy file nothing changes', (t) => {
  const x = fixture(t);
  x.git('init', '-q');
  x.git('checkout', '-q', '-b', 'main');
  x.save();
  x.git('checkout', '-q', '-b', 'pr');
  x.write('.mcp.json', { mcpServers: { a: cmd('npx', 'any@1.0.0') } });
  x.save();
  const r = check({ cwd: x.dir });
  assert.deepEqual([r.findings.length, r.policy, r.policyChanged], [0, false, false]);
});

test('the SOC 2 table is added only when asked for', (t) => {
  const x = fixture(t);
  x.write('.cursor/mcp.json', { mcpServers: { a: cmd('npx', 'evil') } }, x.home);
  const scans = [readScan(toJson(scan({ home: x.home, cwd: x.dir, platform: 'linux', env: {}, saveState: false })), 'a')];
  assert.doesNotMatch(reportHtml(scans), /SOC 2/);
  assert.match(reportHtml(scans, { soc2: true }), /<b>CC6\.8<\/b>[^<]*<\/td><td class="n">1<\/td><td>SL010</);
});

test('command line mistakes are explained', (t) => {
  const x = fixture(t);
  const run = (...a) => spawnSync(process.execPath, [CLI, ...a], { cwd: x.dir, encoding: 'utf8', env: { ...process.env, HOME: x.home, USERPROFILE: x.home } });
  assert.match(run('scan', '--no-save', '--policy', 'none.json').stderr, /^Cannot read none\.json\.\n$/);
  assert.match(run('approve', '--policy', 'x').stderr, /only works with/);
  assert.match(run('scan', '--soc2').stderr, /only works with report/);
  assert.match(run('accept', 'SL090').stdout, /your company's rules/);
});
