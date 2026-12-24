// The small TOML reader. Settings it misses are warnings nobody sees.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseToml } from '../src/toml.js';
import { scan } from '../src/scan.js';

const BAD = 'approval_policy = "never"\nsandbox_mode = "danger-full-access"\n[mcp_servers.x]\ncommand = "npx"\nargs = ["-y", "p"]\n';

function rulesFor(t, config) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seesby-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const cwd = path.join(root, 'proj');
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(cwd, '.codex'), { recursive: true });
  fs.writeFileSync(path.join(cwd, '.codex', 'config.toml'), config);
  return scan({ home, cwd, platform: 'linux', env: {}, saveState: false, allProjects: false }).findings.map((f) => f.rule);
}

test('toml: quotes, # and brackets inside a string end nothing', () => {
  for (const [text, value] of [
    ['"""Prefer "C#" here"""', 'Prefer "C#" here'],
    ["'''it's C# ['''", "it's C# ["],
    ['"""say "hi""""', 'say "hi"'],
    ['"""a\\"""b"""', 'a"""b'],
    ['"""\na \\\n   b\n"""', 'a b\n'],
    ['"a\\"#["', 'a"#['],
    ["'C:\\'", 'C:\\'],
    ['""', ''],
    ['""""""', ''],
    ['[\n"""\nsay "hi ]" now\n""", # ]"\n\'#\',\n]', ['say "hi ]" now\n', '#']],
    ['{ "a#=}" = "}", b.c = [1, { d = "]" }] }', { 'a#=}': '}', b: { c: [1, { d: ']' }] } }],
  ]) {
    for (const end of ['\n', '\r\n']) assert.deepEqual(parseToml(`x = ${text} # c\ny = 1\n`.replace(/\n/g, end)), { x: value, y: 1 }, text);
  }
});

test('toml: legal values nobody needs are no error', () => {
  const r = parseToml('a = 1979-05-27 07:32:00Z\nb = [1979-05-27, 07:32:00]\nc = -inf\nd = 0xff\ne = 1_000.5\nf = []\ng = {}\n"h.i" . \'j\' = 1\n"\\u006b" = 1');
  assert.deepEqual(r, { a: '1979-05-27 07:32:00Z', b: ['1979-05-27', '07:32:00'], c: '-inf', d: '0xff', e: 1000.5, f: [], g: {}, 'h.i': { j: 1 }, k: 1 });
});

test('toml: what cannot be read is an error, at once', () => {
  for (const text of ['a = [ """x', 'a = ["x', "a = ['x", 'a = [1,\n2', 'a = { b = 1', 'a = "x', 'a = "x\\\n"', 'a = """x', "a = '''x''", 'a =', 'a = "x" y', 'a = [1] ]', '["a]']) {
    assert.throws(() => parseToml(text), text);
  }
});

test('toml: a long file takes no longer than its length', () => {
  const start = Date.now();
  parseToml(`a = [\n${'"x", # c\n'.repeat(100_000)}]\nb = """\n${'"y" #\n'.repeat(100_000)}"""\n`);
  assert.throws(() => parseToml(`a = [${'\n1,'.repeat(200_000)}`));
  assert.ok(Date.now() - start < 5000);
});

test('toml: a string cannot hide the settings after it, and a broken file is reported', (t) => {
  const plain = rulesFor(t, BAD);
  assert.ok(plain.includes('SL001') && plain.includes('SL010'));
  assert.deepEqual(rulesFor(t, `developer_instructions = """Prefer "C#" here"""\n${BAD}`), plain);
  assert.deepEqual(rulesFor(t, `a = [ 'x\n${BAD}`), ['SL050']);
  assert.deepEqual(rulesFor(t, 'a = [ """x'), ['SL050']);
});
