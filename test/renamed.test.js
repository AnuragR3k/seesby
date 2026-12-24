// Seesby was called Strayload until 0.8.0. What people have from then keeps working.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { defaultStatePath, scan } from '../src/scan.js';
import { OLD_MARK, readScan } from '../src/customer-report.js';

const BIN = fileURLToPath(new URL('../bin/seesby.js', import.meta.url));

function home(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seesby-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const addServer = (dir, name) => {
  const file = path.join(dir, '.cursor', 'mcp.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const d = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { mcpServers: {} };
  d.mcpServers[name] = { command: 'node', args: [`${name}.js`] };
  fs.writeFileSync(file, JSON.stringify(d));
};

test('approvals saved under the old name still count', (t) => {
  const dir = home(t);
  const opts = { home: dir, cwd: dir, env: {}, platform: 'linux' };
  const old = path.join(dir, '.strayload', 'state.json');
  addServer(dir, 'first');
  scan({ ...opts, statePath: old });
  addServer(dir, 'second');
  assert.equal(defaultStatePath(dir), old);
  const r = scan(opts);
  assert.equal(r.drift.baseline, false);
  assert.equal(r.drift.added, 1);
  assert.ok(!fs.existsSync(path.join(dir, '.seesby')));
});

test('a new user gets a file under the new name, and it wins over an old one', (t) => {
  const dir = home(t);
  const file = path.join(dir, '.seesby', 'state.json');
  assert.equal(defaultStatePath(dir), file);
  scan({ home: dir, cwd: dir, env: {}, platform: 'linux' });
  assert.ok(fs.existsSync(file));
  fs.mkdirSync(path.join(dir, '.strayload'));
  fs.writeFileSync(path.join(dir, '.strayload', 'state.json'), '{}');
  assert.equal(defaultStatePath(dir), file);
});

test('report reads scan files made under the old name, and replaces an old report', (t) => {
  const dir = home(t);
  const saved = JSON.stringify({ tool: 'strayload', scannedAt: '2026-12-20T10:00:00Z', home: '/home/zed', projects: [], items: [], findings: [] });
  assert.ok(readScan(saved, 'amy'));
  fs.writeFileSync(path.join(dir, 'amy.json'), saved);
  fs.writeFileSync(path.join(dir, 'r.html'), `<!doctype html>\n${OLD_MARK}\nold`);
  const r = spawnSync(process.execPath, [BIN, 'report', 'amy.json', '--out', 'r.html'], { cwd: dir, encoding: 'utf8', env: { ...process.env, HOME: dir, USERPROFILE: dir } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(path.join(dir, 'r.html'), 'utf8'), /Made with Seesby/);
});
