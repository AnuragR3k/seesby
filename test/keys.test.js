import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEY_RULES } from '../src/key-rules.js';
import { findKeys, hideKeys, keyList, startOf } from '../src/keys.js';
import { redact } from '../src/rules.js';
import { makeKey, privateKey } from './make-key.js';

const shape = (name) => KEY_RULES.find((r) => r[0] === name)[2];

test('each kind of key is found, named and hidden', () => {
  for (const [name, , pattern, level] of KEY_RULES) {
    for (let n = 0; n < 20; n++) {
      const key = makeKey(pattern);
      assert.match(key, new RegExp(`^(?:${pattern})$`), name);
      for (const text of [key, `A="${key}"`, `x: ${key}, y`, `{\\"k\\":\\"${key}\\"}`, `a\\n${key}\\nb`, `https://x.example/?t%3D${key}&b=1`]) {
        const found = findKeys(text);
        // A few made-up keys have too little in them to look drawn by chance: counted in the next test.
        if (found.length) assert.ok(found.some((k) => k.level === level), name);
        if (found.length) assert.ok(!keyList(found).includes(key));
        for (const hide of [hideKeys, redact]) assert.ok(!hide(text).includes(key), `${name}: not hidden`);
      }
    }
  }
});

test('nearly every made-up key is found', () => {
  let missed = 0;
  for (const [, , pattern] of KEY_RULES) for (let n = 0; n < 50; n++) if (!findKeys(` ${makeKey(pattern)} `).length) missed++;
  assert.ok(missed < KEY_RULES.length * 50 * 0.01, `${missed} missed`);
});

test('private keys', () => {
  for (const kind of ['', 'RSA ', 'EC ', 'OPENSSH ']) {
    const pem = privateKey(kind);
    for (const text of [pem, pem.replaceAll('\n', '\\n'), `cat > k <<E\n${pem}\nE`, pem.slice(0, 200)]) {
      assert.equal(keyList(findKeys(text)), 'a private key');
      const line = pem.split('\n')[1].slice(0, 40);
      assert.ok(!hideKeys(text).includes(line) && !redact(text).includes(line));
    }
    assert.equal(hideKeys(`a ${pem} b`), 'a [REDACTED] b');
  }
  // Code that looks for one, and a public key.
  for (const s of ["grep -r -- '-----BEGIN PRIVATE KEY-----' src && echo found a private key in the source of this project", '-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----', privateKey().replaceAll('PRIVATE', 'PUBLIC')]) assert.deepEqual(findKeys(s), []);
});

test('database passwords, but not those of this computer', () => {
  const pw = makeKey('[A-Za-z0-9]{18}');
  for (const s of [`postgres://app:${pw}@db.acme.io:5432/x`, `mongodb+srv://app:${pw}@c0.ab1.mongodb.net`, `redis://:${pw}@cache.acme.io`]) {
    assert.equal(keyList(findKeys(s)), 'a database password');
    assert.ok(!redact(s).includes(pw));
  }
  for (const s of [`postgres://app:${pw}@localhost:5432/x`, `postgres://app:${pw}@db:5432/x`, `mysql://a:${pw}@127.0.0.1/x`, `postgres://a:${pw}@db.example.com/x`, 'postgres://user:password123@db.acme.io/x', 'postgres://u:${DB_PASSWORD}@db.acme.io/x', 'postgres://u:$DB_PASS1@db.acme.io/x', 'postgres://u:<your-password1>@db.acme.io']) assert.deepEqual(findKeys(s), [], s);
});

test('look-alikes stay quiet', () => {
  const hex = (n) => makeKey(`[a-f0-9]{${n}}`);
  const all = [
    hex(40), hex(64), hex(32), `sha256:${hex(64)}`, `git show ${hex(7)}`, `actions/checkout@${hex(40)}`, 'sha512-' + makeKey('[A-Za-z0-9+/]{86}') + '==',
    '3f2b8c1e-9d4a-4c7b-8e2f-1a6d5b9c0e73', 'npm_config_registry_and_some_other_long_name_here', 'process.env.GITHUB_TOKEN', '${GITHUB_TOKEN}', '$OPENAI_API_KEY', 'sk-ant-...', 'sk-...', 'ghp_', 'grep -rE "ghp_[A-Za-z0-9]{36}" .',
    'sk-learn-pipeline-with-a-very-long-name-of-many-words-in-it', 'risk-adjusted-return-on-capital-over-a-long-time-of-years', '--mask-image-with-something-long-enough-to-look-like-it',
    'AKIA' + 'IOSFODNN7' + 'EXAMPLE', 'ghp_' + 'x'.repeat(36), 'ghp_' + '1234567890'.repeat(4).slice(0, 36), 'sk-' + 'your-api-key-goes-here-please-1', 'sk-ant-' + 'api03-' + 'your-key-here'.repeat(8), 'ghp_' + 'abcdefghijklmnopqrstuvwxyz0123456789', 'gh' + 'p_' + 'abc123'.repeat(6),
    'glpat-' + 'some_long_function_name_here', 'glrt-' + 'a-class-name-of-many-words-in-css', 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  ];
  for (const s of all) assert.deepEqual(findKeys(s), [], s);
});

test('many keys, repeated, are named once and few by name', () => {
  const names = ['GitHub', 'npm', 'Groq', 'AWS', 'Render', 'Neon'];
  const text = names.map((n) => makeKey(shape(n))).join(' ');
  assert.equal(keyList(findKeys(`${text} ${text}`)).split(' for ').length, 4);
  assert.match(keyList(findKeys(`${text} ${text}`)), / and 3 more$/);
  assert.equal(keyList(findKeys(makeKey(shape('npm')))), 'a key for npm');
});

test('a key that was cut is not shown', () => {
  const key = makeKey(shape('GitHub'));
  assert.equal(startOf(`echo ${key}`, 20), 'echo ');
  assert.equal(startOf('echo a', 20), 'echo a');
});

test('long and hostile text stays fast', () => {
  const near = KEY_RULES.flatMap(([, has, pattern]) => {
    const key = makeKey(pattern);
    return [...has.split('|'), key, key.slice(0, -1), `${key}a`.repeat(3), `${key}_`, `${key}.`];
  });
  const slow = [];
  const whole = performance.now();
  for (const s of [...near, 'eyJ', 'eyJa.', '.eyJ', '-----BEGIN PRIVATE KEY-----', '-----BEGIN PRIVATE KEY-----a', '-----BEGIN ', 'redis://', 'redis://a:', 'redis://a:b1cdefgh@', 'a', '1', '-', ' ', '\\n']) {
    const text = s.repeat(Math.ceil(100_000 / s.length));
    const start = performance.now();
    findKeys(text);
    hideKeys(text);
    const ms = performance.now() - start;
    // Test Macs are slow and uneven. A pattern that goes wrong takes far longer than this.
    if (ms > 4000) slow.push([s.slice(0, 20), Math.round(ms)]);
  }
  assert.deepEqual(slow, []);
  assert.ok(performance.now() - whole < 60_000, `${Math.round(performance.now() - whole)} ms`);
});
