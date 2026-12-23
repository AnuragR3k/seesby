import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MARK, ReportError, computerNames, decode, readScan, reportHtml } from '../src/customer-report.js';
import { RULES } from '../src/rules.js';

const BIN = fileURLToPath(new URL('../bin/strayload.js', import.meta.url));
const saved = (more = {}) => JSON.stringify({ tool: 'strayload', scannedAt: '2026-12-20T10:00:00Z', home: '/home/zed', projects: [], items: [], findings: [], accepted: [], ...more });
const hit = (rule, more = {}) => ({ rule, client: 'codex', source: '/home/zed/.codex/config.toml', item: 'mcp-server:s', detail: 'Runs /home/zed/x.', ...more });
const page = (more, opts) => reportHtml([readScan(saved(more), 'a')], opts);

test('every rule explains why it matters', () => {
  for (const rule of Object.keys(RULES)) assert.doesNotMatch(page({ findings: [hit(rule)] }), /<\/h3>\s*<p><\/p>/, rule);
});

test('the top says what to do, and home folders are shortened', () => {
  const html = page({ findings: [hit('SL041'), hit('SL001'), hit('SL020'), hit('SL001')] }, { forWhom: 'Acme', by: 'Me' });
  assert.match(html, /2 problems need fixing now/);
  assert.match(html, /report for Acme/);
  assert.match(html, /Prepared by Me/);
  assert.match(html, /It reported 2 critical, 1 low\./);
  assert.ok(html.indexOf('SL001') < html.indexOf('SL041'));
  assert.match(html, /Good to know/);
  assert.doesNotMatch(html, /zed/);
  assert.match(page({ findings: [hit('SL001', { source: '/home/zed/a/68252f56-3181-4961-b1a7-406ac7c0ccd8/b.json' })] }), /~\/a\/…\/b\.json/);
  assert.match(reportHtml([readScan(saved({ home: 'C:\\Users\\zed', findings: [hit('SL001', { source: 'C:\\Users\\zed\\.claude.json' })] }), 'a')]), /<code>~\\\.claude\.json/);
  assert.match(page({}), /No problems found/);
  assert.match(page({}), /It is not a certificate/);
});

test('text from a scan cannot become markup, and its levels are not believed', () => {
  const evil = '"><script>alert(1)</script><img src=x onerror=1>\x1b[31m\u202e';
  const html = page({
    items: [{ client: evil, kind: 'mcp-server', name: evil, command: evil, args: [evil, 5] }],
    findings: [hit('SL001', { detail: evil, item: `x:${evil}`, source: evil, client: evil, severity: 'info', title: 'Fine', fix: evil })],
    accepted: [hit('SL010', { reason: evil, acceptedOn: evil })],
  }, { forWhom: evil, by: evil });
  assert.doesNotMatch(html, /<script|<img|\x1b|\u202e/);
  assert.match(html, /1 problem needs fixing now/);
  assert.match(html, /default-src 'none'/);
});

test('several computers are told apart', () => {
  assert.deepEqual(computerNames(['x/amy.json', 'y/amy.json', 'bo.JSON']), ['amy', 'amy (2)', 'bo']);
  const server = { client: 'codex', kind: 'mcp-server', name: 's', command: 'npx', args: ['pkg'] };
  const html = reportHtml(['amy', 'bo'].map((n) => readScan(saved({ items: [server], findings: [hit('SL010')] }), n)));
  assert.match(html, /on 2 computers/);
  assert.match(html, /amy, bo/);
  assert.match(html, /<b>MCP server package is not pinned to a version<\/b> 2 places/);
});

test('a wrong or newer file stops the report', () => {
  for (const bad of ['', 'x', '5', 'null', '{}', '[]', JSON.stringify({ tool: 'strayload', findings: [] }), saved({ scannedAt: 'x' })]) assert.throws(() => readScan(bad, 'a'), ReportError, bad);
  assert.throws(() => readScan(saved({ findings: [hit('SL999')] }), 'a'), /Update Strayload/);
  assert.equal(readScan(saved({ findings: [null, 5], items: ['x', null] }), 'a').items.length, 0);
  const text = saved();
  assert.equal(decode(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])), text);
  assert.equal(decode(Buffer.from(`\uFEFF${text}`)), text);
});

test('command line: writes a page, replaces only its own, saves nothing', (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'strayload-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cli = (...args) => {
    const r = spawnSync(process.execPath, [BIN, ...args], { cwd: home, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, SystemRoot: process.env.SystemRoot } });
    return [r.status, r.stdout + r.stderr];
  };
  const read = (f) => fs.readFileSync(path.join(home, f), 'utf8');
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { s: { command: 'npx', args: ['pkg'], env: { API_KEY: 'very-secret-value-1' } } } }));
  assert.equal(cli('report', '--for', 'Acme')[0], 0);
  const html = read('strayload-report.html');
  assert.ok(html.includes(MARK));
  assert.match(html, /not pinned/);
  assert.doesNotMatch(html, /very-secret/);
  assert.ok(!fs.existsSync(path.join(home, '.strayload')));
  assert.equal(cli('report')[0], 0);
  fs.writeFileSync(path.join(home, 'mine.html'), 'mine');
  assert.equal(cli('report', '--out', 'mine.html')[0], 1);
  assert.equal(read('mine.html'), 'mine');
  fs.writeFileSync(path.join(home, 'amy.json'), cli('scan', '--json', '--no-save')[1]);
  assert.match(cli('report', 'amy.json', '--out', 'two.html')[1], /from 1 scan/);
  assert.equal(cli('report', 'none.json')[0], 1);
  assert.equal(cli('report', 'mine.html')[0], 1);
  assert.equal(cli('report', '--out', 'no/such/x.html')[0], 1);
  assert.equal(cli('scan', '--for', 'x')[0], 1);
});
