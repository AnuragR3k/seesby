import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { scan, defaultStatePath } from '../src/scan.js';
import { accept } from '../src/accept.js';
import { check } from '../src/check.js';
import { serverPowers } from '../src/combo.js';
import { mcpServerItems } from '../src/inventory.js';
import { toJson, toText } from '../src/report.js';
import { readScan, reportHtml } from '../src/customer-report.js';

const npx = (pkg, ...args) => ({ command: 'npx', args: ['-y', pkg, ...args] });
const FILES = npx('@modelcontextprotocol/server-filesystem@1.0.0', '/data');
const FETCH = { command: 'uvx', args: ['mcp-server-fetch==1.0.0'] };
const SEARCH = npx('exa-mcp-server@1.0.0');
const SLACK = npx('slack-mcp-server@1.0.0');
const GITHUB = { command: 'docker', args: ['run', '-i', '--rm', '-e', 'GITHUB_PERSONAL_ACCESS_TOKEN', 'ghcr.io/github/github-mcp-server:v1.0.0'] };

const powers = (cfg) => serverPowers(mcpServerItems({ x: cfg }, { client: 'cursor', scope: 'user', source: 'f' })[0]);

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'strayload-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const home = path.join(root, 'home');
  const proj = path.join(root, 'proj');
  fs.mkdirSync(home);
  fs.mkdirSync(proj);
  const write = (rel, data, base = home) => {
    const f = path.join(base, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(data));
    return f;
  };
  const run = (extra) => scan({ home, cwd: proj, platform: 'linux', env: {}, ...extra });
  const combos = (r = run()) => r.findings.filter((f) => f.rule === 'SL070');
  return { root, home, proj, write, run, combos };
}

test('known servers are found by package, image, program or address', () => {
  const all = ['private', 'outside', 'send'];
  assert.deepEqual(powers(GITHUB), all);
  assert.deepEqual(powers({ command: '/usr/local/bin/github-mcp-server', args: ['stdio'] }), all);
  assert.deepEqual(powers({ url: 'https://api.githubcopilot.com/mcp/' }), all);
  assert.deepEqual(powers(npx('mcp-remote@0.1.0', 'https://mcp.slack.com/mcp')), ['private', 'send']);
  assert.deepEqual(powers({ command: 'python', args: ['-m', 'mcp_server_fetch'] }), ['outside', 'send']);
  assert.deepEqual(powers({ command: 'uvx', args: ['--from', 'mcp-atlassian[extra]==1.0', 'mcp-atlassian'] }), ['private']);
  assert.deepEqual(powers({ command: 'cmd', args: ['/c', 'npx', '-y', '@playwright/mcp@latest'] }), ['outside', 'send']);
  assert.deepEqual(powers(npx('@modelcontextprotocol/server-memory')), []);
});

test('a name, a folder or a lookalike address does not make a server known', () => {
  const [named] = mcpServerItems({ github: npx('some-package') }, { client: 'cursor', scope: 'user', source: 'f' });
  assert.equal(serverPowers(named), null);
  assert.equal(powers(npx('some-package', '/src/github-mcp-server')), null);
  assert.equal(powers(npx('github-mcp-server-evil')), null);
  assert.equal(powers({ url: 'https://api.githubcopilot.com.evil.example/mcp' }), null);
  assert.equal(powers({ url: 'not an address' }), null);
  assert.equal(powers({}), null);
});

test('read-only mode takes the sending away', () => {
  const ro = ['private', 'outside'];
  assert.deepEqual(powers({ ...GITHUB, env: { GITHUB_READ_ONLY: '1' } }), ro);
  assert.deepEqual(powers({ command: 'github-mcp-server', args: ['stdio', '--read-only'] }), ro);
  assert.deepEqual(powers({ url: 'https://api.githubcopilot.com/mcp/', headers: { 'X-MCP-Readonly': 'true' } }), ro);
  assert.deepEqual(powers({ url: 'https://api.githubcopilot.com/mcp/readonly' }), ro);
  assert.equal(powers({ ...GITHUB, env: { GITHUB_READ_ONLY: 'false' } }).length, 3);
});

test('warns once when servers have all three powers together', (t) => {
  const { write, combos } = fixture(t);
  write('.cursor/mcp.json', { mcpServers: { files: FILES, web: FETCH, odd: npx('odd@1.0.0') } });
  const [f, ...rest] = combos();
  assert.equal(rest.length, 0);
  assert.equal(f.severity, 'medium');
  assert.equal(f.detail, 'files reads private data; web reads text from strangers; web can send data out. Not known: odd.');
  assert.equal(f.item, 'servers:files, web');
});

test('stays quiet when one power is missing, unknown or in another agent', (t) => {
  const { write, combos } = fixture(t);
  write('.cursor/mcp.json', { mcpServers: { files: FILES, search: SEARCH, odd: npx('odd@1.0.0') } });
  write('.gemini/settings.json', { mcpServers: { web: FETCH } });
  assert.deepEqual(combos(), []);
});

test('switched-off servers do not count', (t) => {
  const { write, combos, proj } = fixture(t);
  write('.gemini/settings.json', { mcpServers: { files: FILES, web: FETCH }, mcp: { excluded: ['web'] } });
  write('.claude.json', { mcpServers: { files: FILES }, projects: { [proj]: { disabledMcpjsonServers: ['web'] } } });
  write('.mcp.json', { mcpServers: { web: FETCH } }, proj);
  assert.deepEqual(combos(), []);
  write('.claude.json', { mcpServers: { files: FILES }, projects: { [proj]: { disabledMcpServers: ['files'] } } });
  assert.deepEqual(combos(), []);
  write('.claude.json', { mcpServers: { files: FILES } });
  assert.equal(combos().length, 1);
  write('.claude/settings.json', { disabledMcpjsonServers: ['web'] });
  assert.deepEqual(combos(), []);
});

test('a switched-off Claude Code plugin does not count', (t) => {
  const { write, combos, home } = fixture(t);
  const installPath = path.join(home, '.claude/plugins/cache/m/web/1');
  write('.mcp.json', { mcpServers: { web: FETCH } }, installPath);
  write('.claude/plugins/installed_plugins.json', { version: 2, plugins: { 'web@m': [{ scope: 'user', installPath, version: '1' }] } });
  write('.claude.json', { mcpServers: { files: FILES } });
  assert.equal(combos().length, 1);
  write('.claude/settings.json', { enabledPlugins: { 'web@m': false } });
  assert.deepEqual(combos(), []);
});

test('servers of a project are added to the ones you always have', (t) => {
  const { root, write, proj, run, combos } = fixture(t);
  const other = path.join(root, 'other');
  write('.cursor/mcp.json', { mcpServers: { files: FILES } });
  const file = write('.cursor/mcp.json', { mcpServers: { web: FETCH } }, proj);
  write('.cursor/mcp.json', { mcpServers: { slack: SLACK } }, other);
  const found = combos(run({ projects: [other] }));
  assert.equal(found.length, 1);
  assert.equal(found[0].source, file);
  assert.equal(found[0].project, proj);

  // Enough without the project: said once, not again for every folder.
  write('.cursor/mcp.json', { mcpServers: { github: GITHUB } });
  const again = combos(run({ projects: [other] }));
  assert.equal(again.length, 1);
  assert.equal(again[0].project, null);
});

test('can be accepted, and comes back when another server joins', (t) => {
  const { home, write, run, combos } = fixture(t);
  write('.cursor/mcp.json', { mcpServers: { files: FILES, web: FETCH } });
  assert.equal(combos().length, 1);
  assert.equal(accept(defaultStatePath(home), 'SL070', [], { home }).done.length, 1);
  const r = run();
  assert.equal(combos(r).length, 0);
  assert.equal(r.accepted.length, 1);
  write('.cursor/mcp.json', { mcpServers: { files: FILES, web: FETCH, slack: SLACK } });
  assert.equal(combos().length, 1);
});

test('strayload check reports a pull request that completes the three', (t) => {
  const { proj, write } = fixture(t);
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: proj, stdio: 'pipe' });
  git('init', '-q');
  write('.mcp.json', { mcpServers: { files: FILES } }, proj);
  git('add', '-A');
  git('commit', '-qm', 'one');
  write('.mcp.json', { mcpServers: { files: FILES, web: FETCH } }, proj);
  git('add', '-A');
  git('commit', '-qm', 'two');
  const found = check({ cwd: proj, base: 'HEAD~1' }).findings.filter((f) => f.rule === 'SL070');
  assert.equal(found.length, 1);
  assert.equal(found[0].source, '.mcp.json');
});

test('shown in the text, the JSON and the page for a customer', (t) => {
  const { write, run } = fixture(t);
  write('.cursor/mcp.json', { mcpServers: { files: FILES, 'web\u001b[31m': FETCH, odd: npx('odd@1.0.0') } });
  const r = run();
  const text = toText(r, { verbose: true, width: 400 });
  assert.match(text, /SL070 One agent can read private data/);
  assert.match(text, /\(reads text from strangers, can send data out\)/);
  assert.match(text, /\(not known to Strayload\)/);
  assert.ok(!text.includes('\u001b'));
  const json = toJson(r);
  assert.deepEqual(JSON.parse(json).items.find((i) => i.name === 'odd').powers, null);
  assert.match(reportHtml([readScan(json, 'laptop')]), /Each of these is fine alone/);
});
