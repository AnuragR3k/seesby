import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computerId, serverUrl } from '../src/send.js';

const BIN = fileURLToPath(new URL('../bin/seesby.js', import.meta.url));

function temp(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seesby-team-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}
const listen = async (t, server) => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections?.(); });
  return `http://127.0.0.1:${server.address().port}`;
};
const cli = (home, args, env = {}, input) => new Promise((resolve) => {
  const p = execFile(process.execPath, [BIN, ...args], { cwd: home, env: { ...process.env, HOME: home, USERPROFILE: home, SEESBY_KEY: '', ...env } }, (e, out, err) => resolve({ code: e?.code ?? 0, out: out + err }));
  p.stdin.end(input ?? '');
});

test('where a scan may be sent', (t) => {
  assert.equal(serverUrl('https://a.example/team/').href, 'https://a.example/team/api/scans');
  assert.equal(serverUrl('http://localhost:7447').href, 'http://localhost:7447/api/scans');
  for (const bad of ['http://a.example', 'http://localhost.evil.example', 'ftp://a.example', 'a.example', '', 'https://me:pw@a.example']) assert.throws(() => serverUrl(bad), /address/, bad);
  const file = path.join(temp(t), 'x', 'computer.json');
  assert.equal(computerId(file), computerId(file));
});

test('a server that answers nonsense does not take the rules away', async (t) => {
  let reply = [200, '{}'];
  const at = await listen(t, http.createServer((q, r) => { r.writeHead(reply[0], { Location: 'http://127.0.0.1:1/' }); r.end(reply[1]); }));
  const home = temp(t);
  const kept = path.join(home, '.seesby', 'team-rules.json');
  const good = JSON.stringify({ from: 'x', policy: '{"block":["a"]}', catalog: null });
  fs.mkdirSync(path.dirname(kept));
  fs.writeFileSync(kept, good);
  for (reply of [[200, '{}'], [200, '<html>'], [200, '{"rules":5}'], [200, '{"rules":{"policy":"{"}}'], [404, 'x'], [302, ''], [200, `{"rules":null,"x":"${'x'.repeat(3e6)}"}`]]) {
    const r = await cli(home, ['send', at], { SEESBY_KEY: 'topsecretkey' });
    assert.equal(r.code, 1, reply[1]);
    assert.doesNotMatch(r.out, /topsecretkey|\.js:\d/);
    assert.equal(fs.readFileSync(kept, 'utf8'), good);
  }
});

test('a scan is sent without its keys, and the rules are kept and used', async (t) => {
  const got = [];
  let rules = { policy: '{"block":["npm:bad-mcp"],"message":"Ask Ada."}', catalog: null };
  const at = await listen(t, http.createServer(async (q, r) => {
    let b = '';
    for await (const d of q) b += d;
    got.push({ at: `${q.method} ${q.url}`, key: q.headers.authorization, body: b });
    r.end(JSON.stringify(q.method === 'GET' ? { rules } : { ok: true }));
  }));
  const home = temp(t);
  const secret = 'sk-ant-api03-verysecretvalue1234567890';
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { x: { command: 'npx', args: ['-y', 'bad-mcp', '--token', secret], env: { API_KEY: secret } } } }));
  const send = () => cli(home, ['send', at, '--name', 'mine'], { SEESBY_KEY: 'k' });
  const first = await send();
  assert.equal(first.code, 0, first.out);
  assert.match(first.out, /Got your company's rules.*\n.*Sent the scan of "mine"/);
  assert.deepEqual(got.map((g) => `${g.at} ${g.key}`), ['GET /api/rules Bearer k', 'POST /api/scans Bearer k']);
  const body = JSON.parse(got[1].body);
  assert.equal(body.name, 'mine');
  assert.match(body.rules, /^[0-9a-f]{64}$/);
  assert.ok(body.scan.findings.some((f) => f.rule === 'SL091'));
  assert.ok(!got[1].body.includes(secret));
  assert.doesNotMatch((await send()).out, /Got your/);

  const kept = path.join(home, '.seesby', 'team-rules.json');
  const ask = JSON.stringify({ tool_name: 'mcp__x__y', cwd: home });
  assert.match((await cli(home, ['scan', '--no-save'])).out, /Ask Ada/);
  assert.match((await cli(home, ['guard'], {}, ask)).out, /"deny".*blocked/);
  fs.writeFileSync(kept, '{');
  assert.equal((await cli(home, ['guard'], {}, ask)).code, 2); // damaged rules never let a tool pass
  assert.equal((await cli(home, ['scan'])).code, 1);
  rules = null;
  assert.match((await send()).out, /Sent the scan/);
  assert.ok(!fs.existsSync(kept));
});
