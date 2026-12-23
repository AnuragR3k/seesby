import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scan, defaultStatePath } from '../src/scan.js';
import { changedParts, itemParts } from '../src/parts.js';
import { toJson } from '../src/report.js';

function fixture(t) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'strayload-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const proj = path.join(home, 'proj');
  fs.mkdirSync(proj);
  const write = (rel, data) => {
    const f = path.join(home, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data));
  };
  const run = () => scan({ home, cwd: proj, platform: 'linux', env: {} });
  const changes = () => run().findings.filter((f) => f.rule === 'SL030').map((f) => f.detail.replace(/^Changed since \S+\.\s?/, ''));
  return { home, write, run, changes };
}

test('a changed MCP server says which part changed, and never a value', (t) => {
  const { home, write, run, changes } = fixture(t);
  const base = { command: 'npx', args: ['pkg@1.0.0', '--token', 'arg-secret-1'], env: { TOKEN: 'env-secret-1', GONE: 'x' }, headers: { Authorization: 'head-secret-1' } };
  const server = (more) => write('.claude.json', { mcpServers: { s: { ...base, ...more } } });
  server({});
  run();
  server({ args: ['pkg@1.0.1', '--token', 'arg-secret-1'] });
  assert.deepEqual(changes(), ['What: arguments.']);
  server({ args: ['pkg@1.0.0', '--token', 'arg-secret-2'] });
  assert.deepEqual(changes(), ['What: arguments.']);
  server({ command: 'node', env: { TOKEN: 'env-secret-2', NODE_OPTIONS: 'y' }, headers: { Authorization: 'head-secret-2' } });
  assert.deepEqual(changes(), ['What: command, env TOKEN, env NODE_OPTIONS (new), header Authorization, env GONE (gone).']);
  const saved = fs.readFileSync(defaultStatePath(home), 'utf8');
  assert.doesNotMatch(saved + toJson(run()), /-secret-/);
  const { parts } = Object.values(JSON.parse(saved).items)[0];
  assert.equal(parts['env TOKEN'].length, 4);
  server({ url: 'https://a.example/x' });
  assert.deepEqual(changes(), ['What: address, type.']);
});

test('a changed skill names its files, or folders when there are many', (t) => {
  const { write, home, run, changes } = fixture(t);
  write('.claude/skills/a/SKILL.md', 'one');
  write('.claude/skills/a/scripts/x.py', 'one');
  write('.claude/skills/a/old.txt', 'one');
  for (let i = 0; i < 250; i++) write(`.claude/skills/b/data/${i}.txt`, 'one');
  write('.claude/skills/b/SKILL.md', 'one');
  run();
  write('.claude/skills/a/scripts/x.py', 'two');
  write('.claude/skills/a/__proto__', 'new');
  fs.rmSync(path.join(home, '.claude/skills/a/old.txt'));
  write('.claude/skills/b/data/7.txt', 'two');
  assert.deepEqual(changes().sort(), ['What: file __proto__ (new), file scripts/x.py, file old.txt (gone).', 'What: folder data.']);
  for (let i = 0; i < 9; i++) write(`.claude/skills/a/n${i}${process.platform === 'win32' ? '' : '\x1b[31m'}`, 'x');
  assert.ok(changes().some((c) => / and \d+ more\.$/.test(c) && !c.includes('\x1b')));
});

test('a changed hook tells its command from its script', (t) => {
  const { home, write, run, changes } = fixture(t);
  const hook = (command, matcher) => write('.claude/settings.json', { hooks: { PreToolUse: [{ matcher, hooks: [{ type: 'command', command }] }] } });
  const file = path.join(home, 'x.sh');
  write('x.sh', 'one');
  hook(`bash ${file}`, 'Edit');
  run();
  write('x.sh', 'two');
  assert.deepEqual(changes(), ['Script: x.sh.']);
  write('x.sh', 'one');
  hook(`bash ${file} --now`, '*');
  assert.deepEqual(changes(), ['What: command, when it runs.']);
});

test('a scan saved by 0.6.0 has no parts: the change is reported, then named', (t) => {
  const { home, write, run, changes } = fixture(t);
  const server = (v) => write('.claude.json', { mcpServers: { s: { command: 'npx', args: [v] } } });
  server('pkg@1.0.0');
  run();
  const file = defaultStatePath(home);
  const old = JSON.parse(fs.readFileSync(file));
  for (const it of Object.values(old.items)) delete it.parts;
  fs.writeFileSync(file, JSON.stringify(old));
  server('pkg@1.0.1');
  assert.deepEqual(changes(), ['']);
  server('pkg@1.0.0'); // back to what was approved, which saves the parts
  assert.deepEqual(changes(), []);
  server('pkg@1.0.1');
  assert.deepEqual(changes(), ['What: arguments.']);
});

test('parts that are missing or damaged name nothing', () => {
  const now = itemParts({ kind: 'mcp-server', details: { command: 'x' } });
  for (const old of [undefined, null, 5, 'x']) assert.deepEqual(changedParts(old, now), []);
  assert.deepEqual(changedParts(now, null), []);
  assert.equal(itemParts({ kind: 'instructions', details: {} }), null);
});
