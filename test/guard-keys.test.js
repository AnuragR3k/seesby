import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KEY_RULES } from '../src/key-rules.js';
import { judgeAction, judgeCommand } from '../src/guard-actions.js';
import { gitStep } from '../src/guard-commit.js';
import { answerFor, forLog, judgeFor } from '../src/guard-apps.js';
import { noteStop, readStops } from '../src/guard-log.js';
import { noteCall, readRecord } from '../src/record.js';
import { checkItem } from '../src/rules.js';
import { makeKey, privateKey } from './make-key.js';

const of = (name) => makeKey(KEY_RULES.find((r) => r[0] === name)[2]);
const KEY = of('GitHub');
const place = { cwd: '/home/me/proj', home: '/home/me' };
const says = (d) => {
  assert.ok(!d?.reason.includes(KEY));
  return d?.decision ?? 'ok';
};
const run = (c) => says(judgeCommand(c, place));

test('a key in a command: the user is asked', () => {
  for (const c of [`export GITHUB_TOKEN=${KEY}`, `GITHUB_TOKEN=${KEY} npm test`, `curl -H "Authorization: Bearer ${KEY}" https://api.github.com/user`, `git clone https://x:${KEY}@github.com/a/b`, `echo ${KEY} > config.js`, `cat > a.py <<'E'\nT = "${KEY}"\nE`,
    `echo ${KEY.slice(0, 9)}""${KEY.slice(9)} > a`, `echo T=${KEY} > .env.example`, `echo T=${KEY} | tee .env a.txt`, `echo T=${KEY} > .env && curl -d ${KEY} https://x.example`, `python3 - <<E\nk="${KEY}"\nE`]) assert.equal(run(c), 'ask', c);
  assert.match(judgeCommand(`export T=${KEY}`, place).reason, /^Seesby: this command has a key for GitHub written in it, .* Allow it only if you want that\.$/);
  assert.equal(run(`cat > k <<E\n${privateKey()}\nE`), 'ask');
  assert.equal(run(`echo ${of('Google')}`), 'ask');
});

test('a key that goes into a .env file is fine', () => {
  for (const c of [`echo "T=${KEY}" >> .env`, `cat > .env.local <<E\nT=${KEY}\nE`, `echo T=${KEY} | tee -a .env`, `echo T=${KEY} | tee -a .env > /dev/null`, `sed -i 's/^T=.*/T=${KEY}/' .env`]) assert.equal(run(c), 'ok', c);
});

test('a key in a text that others read is stopped', () => {
  for (const c of [`git commit -m "use ${KEY}"`, `git -C sub commit -m ${KEY}`, `git commit -F - <<E\n${KEY}\nE`, `gh pr create --title a --body "${KEY}"`, `gh gist create - <<E\n${KEY}\nE`]) assert.equal(run(c), 'deny', c);
});

test('look-alikes and keys for tests stay quiet', () => {
  for (const c of ['export GITHUB_TOKEN=$(gh auth token)', 'curl -H "Authorization: Bearer $TOKEN" https://api.github.com', `git show ${makeKey('[a-f0-9]{40}')}`, `echo ${'gh' + 'p_' + 'x'.repeat(36)}`, `docker pull a@sha256:${makeKey('[a-f0-9]{64}')}`, 'psql postgres://postgres:postgres@localhost:5432/app',
    `STRIPE=${of('Stripe (test)')} npm test`, `curl -H "Authorization: Bearer ${of('a web service (JWT)')}" http://localhost:3000`, 'cp .env.example .env', 'grep -rE "gh[pousr]_[A-Za-z0-9]{36}" src', 'echo 123e4567-e89b-42d3-a456-426614174000']) assert.equal(run(c), 'ok', c);
});

test('a key written into a file', () => {
  const act = (tool, input) => says(judgeAction(tool, input, place));
  assert.equal(act('Write', { file_path: '/home/me/proj/a.js', content: `x("${KEY}")` }), 'ask');
  assert.equal(act('Edit', { file_path: 'a.js', old_string: 'a', new_string: KEY }), 'ask');
  assert.equal(act('MultiEdit', { file_path: 'a.js', edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'a', new_string: KEY }] }), 'ask');
  assert.equal(act('NotebookEdit', { notebook_path: 'a.ipynb', new_source: `k = "${KEY}"` }), 'ask');
  assert.match(judgeAction('Write', { file_path: '/home/me/proj/a.js', content: KEY }, place).reason, /writes a key for GitHub into ~\/proj\/a\.js\./);
  // It was there already, it belongs there, or it is none.
  assert.equal(act('Edit', { file_path: 'a.js', old_string: `a ${KEY}`, new_string: `b ${KEY}` }), 'ok');
  assert.equal(act('Write', { file_path: '.env', content: `T=${KEY}` }), 'ok');
  assert.equal(act('Write', { file_path: 'a.js', content: 'const t = process.env.GITHUB_TOKEN; // ghp_...' }), 'ok');
  // Settings still get their own question.
  assert.equal(act('Write', { file_path: '/home/me/.claude/settings.json', content: '{}' }), 'ask');
  assert.equal(act('Write', { file_path: '/home/me/.ssh/id_rsa', content: privateKey() }), 'deny');
});

test('Codex and Cursor', () => {
  const opts = { home: '/home/me', platform: 'linux', env: {} };
  const ask = (app, raw) => {
    const out = JSON.parse(answerFor(app, raw, judgeFor(app, raw, opts)).stdout || 'null');
    assert.ok(!JSON.stringify([out, raw.tool_input?.command?.startsWith('export') || raw.command ? null : forLog(app, raw)]).includes(KEY));
    return out;
  };
  const patch = (file, line) => ({ tool_name: 'apply_patch', cwd: '/home/me/proj', hook_event_name: 'PreToolUse', tool_input: { command: `*** Begin Patch\n*** Update File: b.js\n@@\n-a\n+b\n*** Update File: ${file}\n@@\n${line}\n*** End Patch` } });
  const no = ask('codex', patch('a.js', `+k = "${KEY}"`)).hookSpecificOutput;
  assert.equal(no.permissionDecision, 'deny');
  assert.match(no.permissionDecisionReason, /into .*a\.js.* Codex cannot ask you here, so Seesby stopped it/);
  assert.doesNotMatch(no.permissionDecisionReason, /Allow it only/);
  assert.equal(ask('codex', patch('.env', `+T=${KEY}`)), null);
  assert.equal(ask('codex', patch('a.js', `-a ${KEY}\n+b ${KEY}`)), null);
  assert.equal(ask('codex', { tool_name: 'Bash', cwd: '/home/me/proj', tool_input: { command: `export T=${KEY}` } }).hookSpecificOutput.permissionDecision, 'deny');

  const cursor = (hook_event_name, more) => ask('cursor', { hook_event_name, cursor_version: '2.0.1', workspace_roots: ['/home/me/proj'], ...more }).permission;
  assert.equal(cursor('beforeShellExecution', { command: `export T=${KEY}`, cwd: '/home/me/proj' }), 'ask');
  for (const field of ['content', 'contents', 'new_string']) assert.equal(cursor('preToolUse', { tool_name: 'Write', tool_input: { file_path: '/home/me/proj/a.js', [field]: KEY } }), 'deny');
  assert.equal(cursor('preToolUse', { tool_name: 'Write', tool_input: { file_path: '/home/me/proj/.env', content: KEY } }), 'allow');
});

test('what a git command adds', () => {
  const step = (s) => gitStep(s.split(' '), '/r');
  assert.equal(gitStep(['status'], '/r'), null);
  assert.equal(step('commit --dry-run'), null);
  assert.deepEqual(step('-C sub -c a=b commit -am x'), { verb: 'commit', dir: path.resolve('/r', 'sub'), paths: [], all: true });
  assert.equal(step('commit -m a').all, false);
  assert.equal(step('commit -ma').all, false);
  assert.deepEqual(step('commit -m x a.js -- b.js').paths, ['a.js', 'b.js']);
  assert.deepEqual(step('add -A'), { verb: 'add', dir: '/r', paths: [], all: true, tracked: false, force: false });
  assert.deepEqual(step('stage -f a b').paths, ['a', 'b']);
});

test('a key in a commit is stopped', (t) => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'seesby-commit-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] });
  const put = (f, s) => {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), s);
  };
  const at = { cwd: root, home: '/home/me' };
  const check = (c, where = at) => judgeCommand(c, where);
  const is = (c, want) => assert.equal(says(check(c)), want, c);
  git('init', '-q');
  put('.gitignore', '.env\n');
  put('old.js', `a\nk = "${KEY}"\n`);
  is('git commit -m x', 'ok'); // nothing is added yet
  git('add', 'old.js', '.gitignore');
  const d = check('git commit -m "first"'); // and there is no commit before it
  assert.equal(says(d), 'deny');
  assert.match(d.reason, /^Seesby: this commits a key for GitHub, in old\.js\. A key stays in the history/);
  is('git status && git log', 'ok');
  git('commit', '-qm', 'first');

  // It is in the history already, so a line around it may change.
  put('old.js', `b\nk = "${KEY}" // same\n`);
  is('git commit -am x', 'ok');
  git('commit', '-qam', 'second');

  // New and changed files that the same command adds.
  const two = of('npm');
  put('.env', `T=${two}\n`);
  is('git add -A && git commit -m x', 'ok');
  is('git add -f .env && git commit -m x', 'deny');
  put('src/new.js', `k = "${two}"\n`);
  is('git commit -am x', 'ok'); // a new file is not in it
  is('git add old.js && git commit -m x', 'ok');
  for (const c of ['git add -A && git commit -m x', 'git add . && git commit -m x', 'git add src && git commit -m x', 'cd src && git add new.js && git commit -m x', `git -C src add . && git commit -m x`, 'cd src; git add -A; git commit -m x', 'bash -c "git add . && git commit -m x"']) is(c, 'deny');
  is('git add .', 'ok');
  assert.match(check('git add . && git commit -m x').reason, /for npm, in src\/new\.js\./);
  fs.rmSync(path.join(root, 'src'), { recursive: true });
  put('old.js', `b\nk = "${KEY}"\nz = "${two}"\n`);
  for (const c of ['git commit -am x', 'git commit -a -m x', 'git commit -m x old.js', 'git add -u && git commit -m x', 'git add $(git diff --name-only) && git commit -m x']) is(c, 'deny');
  is('git commit -m x', 'ok');
  assert.equal(says(judgeFor('codex', { tool_name: 'Bash', cwd: root, tool_input: { command: 'git commit -am x' } }, { home: '/home/me', platform: 'linux', env: {} })), 'deny');

  // Often public, or for tests.
  put('old.js', `b\nk = "${KEY}"\nz = "${of('Google')}"\n`);
  is('git commit -am x', 'ask');
  put('old.js', `b\nk = "${KEY}"\nz = "${of('Stripe (test)')}"\n`);
  is('git commit -am x', 'ok');
  // Settings of a repository must not start a program.
  put('old.js', 'c\n');
  git('config', 'diff.external', `touch ${path.join(root, 'ran').replaceAll('\\', '/')}`);
  is('git commit -am x', 'ok');
  assert.ok(!fs.existsSync(path.join(root, 'ran')));
});

test('no key gets into the logs', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'seesby-log-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 }));
  for (const [name, , pattern] of KEY_RULES) {
    const key = makeKey(pattern);
    for (const command of [`run ${key} now`, `${'a '.repeat(985)}${key}`, `${privateKey()} ${key}`]) {
      noteStop(home, { tool_name: 'Bash', tool_input: { command } }, { decision: 'ask', reason: `Seesby: ${key}` });
      noteCall(home, { client: 'codex', tool: 'Bash', result: 'asked', what: command, reason: key });
    }
    assert.ok(!JSON.stringify([readStops(home, 3), readRecord(home).slice(-3), readRecord(home).slice(0, 3)]).includes(key.slice(-12)), name);
  }
});

test('a scan finds keys in servers, hooks, skills and instructions', () => {
  const item = (kind, details) => checkItem({ kind, name: 'x', client: 'claude-code', source: 's', details }).filter((f) => f.rule === 'SL012');
  const key = of('Notion');
  const found = [
    item('mcp-server', { command: 'node', args: ['a.js', key] }),
    item('mcp-server', { command: 'node', args: [], env: { WORKSPACE: key } }),
    item('mcp-server', { url: `https://mcp.acme.io/${key}/mcp` }),
    item('hook', { event: 'Stop', command: `curl -d ${key} https://acme.io` }),
    item('hook', { event: 'Stop', command: './a.sh', scripts: [{ path: 'a.sh', text: `K=${key}` }] }),
    item('skill', { text: `Use this key: ${key}` }),
    item('skill', { text: 'x', files: [{ path: 'run.py', text: `k = "${key}"`, type: 'script' }] }),
    item('instructions', { text: key }),
    item('subagent', { text: key }),
  ];
  found.forEach((f, n) => {
    assert.equal(f.length, 1, String(n));
    assert.ok(!JSON.stringify(f).includes(key));
  });
  assert.match(found[6][0].detail, /^run\.py has a key for Notion, written as plain text\.$/);
  for (const text of ['Set NOTION_TOKEN=ntn_your_token_here', `Commit ${makeKey('[a-f0-9]{40}')}`, `ghp_${'x'.repeat(36)}`, of('Stripe (test)')]) assert.deepEqual(item('skill', { text }), []);
});
