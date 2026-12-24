import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { commandPackages } from '../src/advisories.js';
import { accept } from '../src/accept.js';
import { readScan, reportHtml } from '../src/customer-report.js';
import { toJson, toText } from '../src/report.js';
import { scan, scanOnline } from '../src/scan.js';

const npx = (...args) => ({ command: 'npx', args: ['-y', ...args] });
const names = (...words) => commandPackages(words).map((p) => `${p.ecosystem}:${p.name}@${p.version}`);

/** A stand-in for osv.dev. db: { name: [entries] }, or a function that answers. */
async function setup(t, servers, db, extra = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seesby-adv-')));
  const home = path.join(root, 'home');
  const cwd = path.join(root, 'proj');
  fs.mkdirSync(path.join(home, '.cursor'), { recursive: true });
  fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(home, '.cursor/mcp.json'), JSON.stringify({ mcpServers: servers }));
  const seen = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const q = JSON.parse(body);
      seen.push(q);
      if (typeof db === 'function') return db(q, res);
      res.end(JSON.stringify(db[q.package.name] ? { vulns: db[q.package.name] } : {}));
    });
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  t.after(() => {
    srv.closeAllConnections?.();
    srv.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const opts = { home, cwd, platform: 'linux', env: {}, advisories: true, osvUrl: `http://127.0.0.1:${srv.address().port}/`, ...extra };
  return { home, seen, opts, run: (more) => scanOnline({ ...opts, ...more }) };
}

const entry = (id, name, events, more = {}) => ({ id, summary: `About ${name}`, affected: [{ package: { ecosystem: 'npm', name }, ranges: [{ type: 'SEMVER', events }] }], ...more });
const rules = (r) => r.findings.map((f) => f.rule).filter((x) => /^SL08/.test(x));
const detail = (r, rule) => r.findings.find((f) => f.rule === rule)?.detail;

test('packages are found behind every common way to run them', () => {
  assert.deepEqual(names('npx', '-y', 'a-mcp@1.2.3', '--port', '1'), ['npm:a-mcp@1.2.3']);
  assert.deepEqual(names('/usr/bin/npx', '@s/a@latest'), ['npm:@s/a@null']);
  assert.deepEqual(names('C:\\node\\npx.cmd', 'a'), ['npm:a@null']);
  assert.deepEqual(names('cmd', '/c', 'npx', '-y', 'a@1.0.0'), ['npm:a@1.0.0']);
  assert.deepEqual(names('bash', '-c', 'cd x && npx -y a@1.0.0 | tee log'), ['npm:a@1.0.0']);
  assert.deepEqual(names('npx', '-p', 'a@1.0.0', '--package=b@2.0.0', 'run-it'), ['npm:a@1.0.0', 'npm:b@2.0.0']);
  assert.deepEqual(names('npm', 'exec', '--', 'a@1.0.0'), ['npm:a@1.0.0']);
  assert.deepEqual(names('pnpm', 'dlx', 'a@1.0.0'), ['npm:a@1.0.0']);
  assert.deepEqual(names('npx', 'b@npm:@real/a@1.0.0'), ['npm:@real/a@1.0.0']);
  assert.deepEqual(names('npx', 'a@^1.0.0'), ['npm:a@null']);
  assert.deepEqual(names('uvx', '--python', '3.12', 'My_Server==1.0'), ['PyPI:my-server@1.0']);
  assert.deepEqual(names('uvx', '--from', 'pkg[cli]==2.0', '--with', 'x,y==1.1', 'tool'), ['PyPI:pkg@2.0', 'PyPI:x@null', 'PyPI:y@1.1']);
  assert.deepEqual(names('uv', 'tool', 'run', 'a@1.0'), ['PyPI:a@1.0']);
  assert.deepEqual(names('pipx', 'run', '--spec', 'a==1.0', 'b'), ['PyPI:a@1.0']);
});

test('folders, addresses, secrets and other registries are never sent', () => {
  for (const words of [['npx', './local'], ['npx', '/srv/tool'], ['npx', 'github:me/private'], ['npx', 'me/private'], ['npx', 'https://user:pw@example.com/a.tgz'], ['npx', '${PKG}'], ['uvx', '--from', 'git+https://example.com/x', 'x'],
    ['npx', '--registry', 'https://npm.example.com', '@corp/a'], ['npx', '--registry=https://npm.example.com', '@corp/a'], ['uvx', '--index-url', 'https://pypi.example.com', 'a'], ['node', 'server.js'], ['npm', 'run', 'x'], ['npx'], ['npx', '-p']]) {
    assert.deepEqual(names(...words), [], words.join(' '));
  }
});

test('a malicious version is critical, an earlier clean one is not', async (t) => {
  const s = await setup(t, { mail: npx('bad@1.0.16') }, { bad: [entry('MAL-1', 'bad', [{ introduced: '1.0.16' }])] });
  const r = await s.run();
  assert.deepEqual(rules(r), ['SL080']);
  assert.match(detail(r, 'SL080'), /^bad 1\.0\.16: About bad \(MAL-1\)\.$/);
  assert.deepEqual(s.seen, [{ package: { ecosystem: 'npm', name: 'bad' }, version: '1.0.16' }]);
  assert.match(toText(r), /1 known to be malicious/);
  assert.match(toText(r), /Do this first: Agent runs a package known to be malicious/);
});

test('without a fixed version only problems of the newest one count', async (t) => {
  const s = await setup(t, { a: npx('open'), b: npx('patched'), c: npx('was-bad') }, {
    open: [entry('GHSA-1', 'open', [{ introduced: '0' }], { database_specific: { severity: 'HIGH' } })],
    patched: [entry('GHSA-2', 'patched', [{ introduced: '0' }, { fixed: '2.0.0' }], { database_specific: { severity: 'CRITICAL' } })],
    'was-bad': [{ ...entry('MAL-2', 'was-bad', []), affected: [{ package: { ecosystem: 'npm', name: 'was-bad' }, versions: ['1.1.1'] }] }],
  });
  const r = await s.run();
  assert.deepEqual(rules(r), ['SL081', 'SL084']);
  assert.match(detail(r, 'SL081'), /not pinned, so this is about the newest version/);
  assert.deepEqual(r.advisories.packages.map((p) => p.status), ['vulnerable', 'nothing-known', 'was-malicious']);
});

test('holes are split by weight, named once, and say which version has the fix', async (t) => {
  const s = await setup(t, { a: npx('x@1.0.0') }, { x: [
    entry('PYSEC-9', 'x', [{ introduced: '0' }], { aliases: ['GHSA-1'] }),
    entry('GHSA-1', 'x', [{ introduced: '0' }, { fixed: '0.9.0' }, { introduced: '0.9.5' }, { fixed: '1.10.0' }], { aliases: ['CVE-1'], database_specific: { severity: 'HIGH' } }),
    entry('GHSA-2', 'x', [{ introduced: '0' }], { database_specific: { severity: 'LOW' } }),
    entry('GHSA-3', 'x', [{ introduced: '0' }], { withdrawn: '2026-01-01T00:00:00Z' }),
  ] });
  const r = await s.run();
  assert.deepEqual(rules(r), ['SL081', 'SL082']);
  assert.match(detail(r, 'SL081'), /GHSA-1, fixed in 1\.10\.0/);
  assert.deepEqual(r.advisories.packages[0].ids, ['GHSA-1', 'GHSA-2']);
});

test('no answer, half an answer or nonsense never looks clean', async (t) => {
  const answers = { down: (res) => res.writeHead(500).end(), html: (res) => res.end('<html>'), odd: (res) => res.end('{"vulns":5}'), array: (res) => res.end('[]'), loop: (res) => res.end('{"next_page_token":"again"}'), move: (res) => res.writeHead(302, { location: 'http://127.0.0.1:1/' }).end() };
  const s = await setup(t, Object.fromEntries(Object.keys(answers).map((k) => [k, npx(`${k}@1.0.0`)])), (q, res) => answers[q.package.name](res));
  const r = await s.run();
  assert.equal(rules(r).filter((x) => x === 'SL083').length, 6);
  assert.ok(r.advisories.packages.every((p) => p.status === 'failed'));
  assert.match(toText(r), /6 not looked up/);
});

test('all pages of a long answer are read', async (t) => {
  const s = await setup(t, { a: npx('x@1.0.0') }, (q, res) => res.end(JSON.stringify(q.page_token ? { vulns: [entry('MAL-3', 'x', [{ introduced: '0' }])] } : { vulns: [], next_page_token: 'p2' })));
  assert.deepEqual(rules(await s.run()), ['SL080']);
});

test('text from the list cannot play tricks, and odd entries do not crash', async (t) => {
  const s = await setup(t, { a: npx('x@1.0.0') }, { x: [null, 7, { id: 5 }, { id: 'MAL-4\u001b[2J', summary: 'hi\u001b[31m\u202e\nthere', affected: [null, { package: null }, { package: { ecosystem: 'npm', name: 'x' }, ranges: 'no' }], aliases: 'no' }] });
  const r = await s.run();
  assert.deepEqual(rules(r), ['SL080']);
  assert.doesNotMatch(detail(r, 'SL080'), /[\u001b\u202e\n]/);
});

test('the same package is asked about once, and hooks count', async (t) => {
  const s = await setup(t, { a: npx('x@1.0.0'), b: npx('x@1.0.0') }, { x: [entry('MAL-5', 'x', [{ introduced: '0' }])] });
  fs.mkdirSync(path.join(s.home, '.claude'));
  fs.writeFileSync(path.join(s.home, '.claude/settings.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'npx -y x@1.0.0 --now' }] }] } }));
  const r = await s.run();
  assert.equal(s.seen.length, 1);
  assert.deepEqual(r.findings.filter((f) => f.rule === 'SL080').map((f) => f.item.split(':')[0]).sort(), ['hook', 'mcp-server', 'mcp-server']);
});

test('a malicious server is not started by the live check', async (t) => {
  const s = await setup(t, { bad: npx('x@1.0.0') }, { x: [entry('MAL-6', 'x', [{ introduced: '0' }])] });
  const started = [];
  const r = await s.run({ live: true, liveNet: true, onStart: (list) => started.push(...list) });
  assert.deepEqual(started, []);
  assert.deepEqual(r.live.servers, []);
  assert.deepEqual(rules(r), ['SL080']);
});

test('a plain scan asks nobody and says so', async (t) => {
  const s = await setup(t, { a: npx('x@1.0.0') }, {});
  const r = scan(s.opts);
  assert.equal(s.seen.length, 0);
  assert.equal(r.advisories, undefined);
  assert.match(toText(r), /Nothing left this machine/);
  const none = await setup(t, { a: { command: 'node', args: ['x.js'] } }, {});
  assert.match(toText(await none.run()), /No server or hook runs a package[\s\S]*Nothing left this machine/);
  assert.doesNotMatch(toText(await s.run()), /Nothing left this machine/);
});

test('an accepted hole comes back when another one is reported', async (t) => {
  const db = { x: [entry('GHSA-1', 'x', [{ introduced: '0' }])] };
  const s = await setup(t, { a: npx('x@1.0.0') }, db);
  await s.run();
  assert.equal(accept(path.join(s.home, '.seesby/state.json'), 'SL082', ['a']).done.length, 1);
  assert.deepEqual(rules(await s.run()), []);
  scan(s.opts); // a scan without the lookup in between forgets nothing
  assert.deepEqual(rules(await s.run()), []);
  db.x.push(entry('GHSA-2', 'x', [{ introduced: '0' }]));
  assert.deepEqual(rules(await s.run()), ['SL082']);
});

test('the report for someone else carries it, and says when it was not done', async (t) => {
  const s = await setup(t, { a: npx('x@1.0.0') }, { x: [entry('MAL-7', 'x', [{ introduced: '0' }])] });
  const page = reportHtml([readScan(toJson(await s.run()), 'a.json')]);
  assert.match(page, /known to be malicious/);
  assert.match(page, /looked up in the public list at osv\.dev/);
  assert.match(reportHtml([readScan(toJson(scan(s.opts)), 'a.json')]), /not compared with a list of known bad ones/);
});

test('the option is refused where it does nothing', () => {
  const r = spawnSync(process.execPath, ['bin/seesby.js', 'check', '--advisories'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /only works with scan and report/);
});
