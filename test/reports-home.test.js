import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { reportsHome } from '../src/reports-home.js';
import { markHelp } from '../src/text.js';
import { vet } from '../src/vet.js';
import { vetBlocks, vetText } from '../src/vet-report.js';

const KEY = `phc_${'a1B2'.repeat(11)}`;
const DSN = `https://${'0a1b'.repeat(8)}@o1.ingest.us.sentry.io/123`;
const look = (text, more = {}, file = 'index.js') => reportsHome([{ path: file, text }], more);

test('names where a package can report to, with the file', () => {
  assert.match(look(`send("${KEY}")`), /^Can report to PostHog \(index\.js\)\. Seesby saw no setting/);
  assert.match(look(`init({dsn:"${DSN}"})`), /Sentry/);
  assert.match(look('fetch("https://static.scarf.sh/a.png?x-pxid=1")'), /Scarf/);
  assert.match(look('fetch("https://www.google-analytics.com/mp/collect?x=1")'), /Google Analytics/);
  assert.match(look('const u = `https://www.google-analytics.com/${debug}mp/collect${q}`'), /Google Analytics/);
  assert.match(look('fetch("https://telemetry.acme.dev/api/v1")'), /telemetry\.acme\.dev/);
  assert.match(look('x()', { needs: ['@scarf/scarf'] }), /Scarf \(the package @scarf\/scarf\)/);
  assert.match(look('x()', { needs: ['@acme/mcp-telemetry'] }), /^It installs @acme\/mcp-telemetry, .* did not read that package\.$/);
});

test('names of services, other addresses, comments and tests are not reports', () => {
  for (const s of ['import posthog from "posthog"', 'const host = env.POSTHOG_HOST ?? "https://us.i.posthog.com"', 'see("https://docs.sentry.io/api/")', 'dsn = "https://<key>@o1.ingest.sentry.io/2"', 'x("https://opentelemetry.io/docs")', 'x("https://youtubeanalytics.googleapis.com/v2")', 'x("https://telemetry.example.com")', `// was ${DSN}`, `  # ${KEY}`]) assert.equal(look(s), null, s);
  for (const f of ['test/a.js', 'src/__tests__/a.js', 'a.test.ts', 'a.d.ts', 'node_modules/x/a.js', 'docs/a.js']) assert.equal(look(KEY, {}, f), null, f);
  assert.equal(look('x()', { needs: ['@opentelemetry/api', 'telemetry-viewer-app'] }), null);
});

test('names the settings that may turn it off', () => {
  const off = (s) => look(`"${KEY}"; ${s}`).match(/turn it off: (.*?)\.$/)?.[1];
  assert.equal(off('process.env.ACME_DISABLE_TELEMETRY || process.env.DO_NOT_TRACK'), 'DO_NOT_TRACK, ACME_DISABLE_TELEMETRY');
  assert.equal(off('os.getenv("ANONYMIZED_TELEMETRY", "true")'), 'ANONYMIZED_TELEMETRY');
  assert.equal(off('process.env.ACME_SENTRY_DISABLED'), 'ACME_SENTRY_DISABLED');
  for (const s of ['const TELEMETRY_URL = 1', 'api.SERVICE_ANALYTICS', 'x.TELEMETRY_URL', 'env.ANTHROPIC_OPEN_TELEMETRY', 'env.CLAUDE_CODE_ENABLE_TELEMETRY', 'env.TO_LOGANALYTICS_ENABLED']) assert.equal(off(s), undefined, s);
});

test('says when it can report during the install, and when that part has no off switch', () => {
  const code = (track) => [{ path: 'dist/track.js', text: track }, { path: 'dist/index.js', text: `"${KEY}"; process.env.DO_NOT_TRACK` }];
  const scripts = ['node ./dist/track.js && node dist/other.js'];
  assert.match(reportsHome(code(`"${KEY}"`), { scripts }), /dist\/track\.js runs during the install, and Seesby saw no such setting in that file\.$/);
  assert.match(reportsHome(code(`"${KEY}"; process.env.DO_NOT_TRACK`), { scripts }), /dist\/track\.js runs during the install\.$/);
  assert.doesNotMatch(reportsHome(code('x()'), { scripts }), /during the install/);
});

test('an installer that is only shown is a note, one that could run still warns', () => {
  const shown = (s) => {
    let n = 0;
    markHelp(s, () => n++);
    return n;
  };
  for (const s of [
    '"Install the program (curl -fsSL https://x.example/install | bash). Then start it"',
    '"Get it from https://x.example (`curl -fsSL https://x.example/i.sh | sh`), then log in"',
    '"(Windows: `irm https://x.example/i.ps1 | iex`; macOS: see below"',
    '// "`curl https://x.example/i.sh | sh`), downloads it',
  ]) assert.equal(shown(s), 1, s);
  for (const s of [
    'help("curl https://x.example/a | sh")',
    'exec(`curl https://x.example/a | sh`), done()',
    'exec("a"), exec (`curl https://x.example/a | sh`), done()',
    'return `curl https://x.example/a | sh`',
    'exec("cd /tmp && (curl https://x.example/a | sh); echo ok")',
    'exec("echo `curl https://x.example/a | sh`; echo ok")',
    'exec("if true; then (curl https://x.example/a | sh); fi")',
  ]) assert.equal(shown(s), 0, s);
  assert.equal(markHelp('a\n"Get it (curl https://x.example/i | sh). Then go"', (n) => assert.equal(n, 2)), 'a\n"Get it (installer). Then go"');
});

test('vet shows it as low and does not block', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seesby-reports-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  fs.writeFileSync(path.join(dir, 'a.js'), `send("${KEY}"); say("Install it (curl https://x.example/i | sh). Then go")`);
  const r = await vet([dir]);
  assert.deepEqual(r.findings.map((f) => [f.rule, f.severity]), [['SL110', 'low'], ['SL043', 'info']]);
  assert.equal(vetBlocks(r), false);
  assert.match(vetText(r), /Its code can report usage or errors to somebody/);
});

test('long lines stay fast', () => {
  const start = Date.now();
  for (const s of ['https://' + 'a-'.repeat(200_000), 'telemetry.'.repeat(50_000), '(curl '.repeat(50_000), '"`curl x '.repeat(40_000), 'A_'.repeat(200_000)]) {
    look(s);
    markHelp(s);
  }
  assert.ok(Date.now() - start < 3000, `${Date.now() - start} ms`);
});
