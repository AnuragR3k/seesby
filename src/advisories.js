// scan --advisories: ask osv.dev whether a package an agent runs is known to be
// malicious or to have a security hole. Only package names and versions are sent.
import { finding } from './rules.js';
import { cleanName } from './util.js';

const OSV = 'https://api.osv.dev/v1/query';
const MAX_REPLY = 16 * 1024 * 1024;
const MAX_PAGES = 5;
const AT_ONCE = 6;

// Programs that download a package and run it. pick, also, skip: options that take a
// value; flags: options that do not. After any other option it is not clear which word
// is the package, and a wrong guess would clear the wrong one.
const NPM = {
  ecosystem: 'npm', pick: ['-p', '--package'], also: [],
  skip: ['-c', '--call', '-w', '--workspace', '--prefix', '--cache', '--loglevel', '--tag', '--node-options', '--shell', '--script-shell', '-C', '--dir', '--filter', '--reporter', '--allow-build'],
  flags: ['-y', '--yes', '-q', '--quiet', '-s', '--silent', '-d', '--verbose', '--offline', '--prefer-offline', '--prefer-online', '--ignore-scripts', '--ignore-existing', '--bun', '--workspaces', '-ws', '--include-workspace-root', '--force', '-f'],
};
const PYPI = {
  ecosystem: 'PyPI', pick: ['--from', '--spec'], also: ['--with', '-w'],
  skip: ['-p', '--python', '--directory', '--project', '--cache-dir', '-c', '--constraints', '-b', '--build-constraints', '--overrides', '--env-file', '--prerelease', '--resolution', '--fork-strategy', '--exclude-newer', '--exclude-newer-package', '--refresh-package', '-P', '--upgrade-package', '--reinstall-package', '--no-binary-package', '--no-build-package', '--link-mode', '--python-preference', '--python-platform', '--torch-backend', '--color', '--index-strategy', '--keyring-provider', '--backend'],
  flags: ['-q', '--quiet', '-v', '--verbose', '--refresh', '--reinstall', '-U', '--upgrade', '--isolated', '-n', '--offline', '--native-tls', '--system-certs', '--managed-python', '--compile-bytecode'],
};
const RUNNERS = [
  [['npx'], NPM], [['bunx'], NPM], [['pnpx'], NPM], [['npm', 'exec'], NPM], [['npm', 'x'], NPM], [['pnpm', 'dlx'], NPM], [['yarn', 'dlx'], NPM], [['bun', 'x'], NPM],
  [['uvx'], PYPI], [['uv', 'tool', 'run'], PYPI], [['pipx', 'run'], PYPI],
];
export const program = (w) => w.split(/[\\/]/).pop().replace(/\.(cmd|exe)$/i, '').toLowerCase();
// Settings that make the same name mean a package somewhere else.
const ELSEWHERE = /^(npm_config_(.*registry|userconfig|globalconfig)|YARN_(NPM_)?REGISTRY.*|BUN_CONFIG_REGISTRY|UV_(DEFAULT_INDEX|INDEX|INDEX_URL|EXTRA_INDEX_URL|FIND_LINKS|CONFIG_FILE)|PIP_(INDEX_URL|EXTRA_INDEX_URL|FIND_LINKS|CONFIG_FILE))$/i;
const PUBLIC = /^https:\/\/(registry\.npmjs\.org|registry\.yarnpkg\.com|pypi\.org\/simple)\/?$/;
const elsewhere = ([k, v]) => ELSEWHERE.test(k) && !PUBLIC.test(v);

/** The words of a command. One of them may be a command itself, as in: bash -c "npx a". */
export function splitWords(words) {
  const whole = [...NPM.pick, ...PYPI.pick, ...PYPI.also];
  return words.flatMap((w, i) => {
    if (!/[\s"']/.test(w) || (whole.includes(words[i - 1]) && !/["']/.test(w))) return [w];
    return splitWords((w.match(/(?:"[^"]*"|'[^']*'|[^\s;&|"'])+/g) ?? []).map((x) => x.replace(/["']/g, '')));
  }).filter(Boolean);
}

/** The packages one command downloads and runs: [{ ecosystem, name, version }], version null when not fixed. */
export const commandPackages = (words, env) => commandSources(words, env).filter(Boolean);

/** The same, with null for each source that is not for sure a name in the public registry. */
export function commandSources(words, env = {}) {
  const all = splitWords(words);
  const found = all.flatMap((_, i) => RUNNERS.flatMap(([names, how]) => {
    const args = program(all[i]) === names[0] && argsAfter(all.slice(i + 1), names.slice(1), how);
    return args ? runnerPackages(args, how) : [];
  }));
  const moved = [...Object.entries(env), ...all.map((w) => w.split(/=(.*)/s)).filter(([, v]) => v !== undefined)].some(elsewhere);
  return moved ? found.map(() => null) : found;
}

/** What follows "npm exec", with options that stand between the two. Null if this is another command. */
function argsAfter(words, names, how) {
  const before = [];
  let i = 0;
  for (const name of names) {
    for (; words[i]?.startsWith('-'); i++) {
      before.push(words[i]);
      if (how.skip.includes(words[i])) before.push(words[++i]);
    }
    if (words[i++] !== name) return null;
  }
  return [...before, ...words.slice(i)].filter((w) => w !== undefined);
}

function runnerPackages(args, how) {
  const picked = [];
  const extra = [];
  let first = null;
  for (let i = 0; i < args.length && first === null; i++) {
    if (args[i] === '--') {
      first = args[i + 1] ?? null;
      break;
    }
    const [flag, inline] = args[i].startsWith('-') ? args[i].split(/=(.*)/s) : [null];
    if (!flag) first = args[i];
    else if (/^--(@[^:]+:)?registry$/.test(flag)) {
      if (!PUBLIC.test(inline ?? args[++i])) return [null];
    } else if (how.pick.includes(flag)) picked.push(inline ?? args[++i]);
    else if (how.also.includes(flag)) extra.push(...(inline ?? args[++i] ?? '').split(','));
    else if (how.skip.includes(flag)) i += inline === undefined ? 1 : 0;
    else if (!how.flags.includes(flag) && !/^--no(-(install|cache|config|progress|env-file|index|python-downloads|build|binary|sources))?$/.test(flag)) return [null];
  }
  return [...(picked.length ? picked : [first]), ...extra].map((s) => parseSpec(s, how.ecosystem));
}

/** "pkg@1.2.3" and the like. Null for folders, addresses and anything else that is not a registry name. */
function parseSpec(spec, ecosystem) {
  if (!spec) return null;
  if (ecosystem === 'npm') {
    const alias = spec.match(/^.+@npm:(.+)$/);
    const m = (alias ? alias[1] : spec).match(/^((?:@[a-z0-9~-][\w.~-]*\/)?[a-z0-9~-][\w.~-]*)(?:@([^:/]*))?$/i); // not pkg@https://...
    return m && { ecosystem, name: m[1], version: /^v?\d+\.\d+\.\d+([-+][\w.+-]+)?$/.test(m[2] ?? '') ? m[2].replace(/^v/, '') : null };
  }
  const m = spec.match(/^([a-z0-9][\w.-]*)(?:\[[^\]]*\])?\s*(?:(==|@)\s*([\w.+!-]+)|[<>=!~,@][^:/]*)?$/i);
  return m && { ecosystem, name: pypiName(m[1]), version: /^\d/.test(m[3] ?? '') ? m[3] : null };
}

export const pypiName = (s) => s.toLowerCase().replace(/[-_.]+/g, '-');

const itemPackages = (it) => {
  const d = it.details;
  if (it.kind === 'mcp-server' && d.command) return commandPackages([d.command, ...d.args], d.env);
  return it.kind === 'hook' && d.command ? commandPackages([d.command]) : [];
};
const keyOf = (p) => `${p.ecosystem}:${p.name}@${p.version ?? ''}`;

/**
 * Ask about every package the items run. onAsk(packages) is called first.
 * Returns { findings: [[finding, item]], summary: [{ ecosystem, name, version, status, ids }] }.
 */
export async function checkPackages(items, { url = OSV, timeout = 15000, onAsk } = {}) {
  const used = items.map((item) => [item, new Map(itemPackages(item).map((p) => [keyOf(p), p]))]);
  const packages = [...new Map(used.flatMap(([, m]) => [...m])).values()].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
  if (packages.length) onAsk?.(packages);

  const results = new Map();
  const queue = [...packages];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let p = queue.shift(); p; p = queue.shift()) results.set(keyOf(p), judge(p, await ask(p, url, timeout)));
  }));

  const findings = used.flatMap(([item, m]) => [...m.keys()].flatMap((k) => results.get(k).say.map(([rule, detail]) => [finding(rule, item, detail), item])));
  const summary = packages.map((p) => ({ ...p, status: results.get(keyOf(p)).status, ids: results.get(keyOf(p)).ids }));
  return { findings, summary };
}

/** Everything osv.dev knows about a package, or null when it could not be asked. */
async function ask({ ecosystem, name, version }, url, timeout) {
  const vulns = [];
  let token;
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const body = JSON.stringify({ package: { ecosystem, name }, ...(version ? { version } : {}), ...(token ? { page_token: token } : {}) });
      const reply = await post(url, body, timeout);
      if (reply.vulns !== undefined && !Array.isArray(reply.vulns)) return null;
      vulns.push(...(reply.vulns ?? []).filter((v) => v && typeof v.id === 'string' && !v.withdrawn));
      token = reply.next_page_token;
      if (!token) return vulns;
    }
  } catch { /* offline, or not an answer */ }
  return null; // half an answer must not look like a clean one
}

async function post(url, body, timeout) {
  for (let left = 1; ; left--) {
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body, redirect: 'error', signal: AbortSignal.timeout(timeout) });
      if (!res.ok) throw new Error(String(res.status));
      const chunks = [];
      let size = 0;
      for await (const c of res.body) {
        if ((size += c.length) > MAX_REPLY) throw new Error('too long');
        chunks.push(c);
      }
      const reply = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!reply || typeof reply !== 'object' || Array.isArray(reply)) throw new Error('not an answer');
      return reply;
    } catch (e) {
      if (!left) throw e;
    }
  }
}

const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const isMalicious = (v) => v.id.startsWith('MAL-') || (Array.isArray(v.database_specific?.cwe_ids) && v.database_specific.cwe_ids.includes('CWE-506'));
const isSerious = (v) => /^(critical|high)$/i.test(v.database_specific?.severity ?? '');

/** The ranges of versions an entry lists for this package. */
function rangesFor(v, p) {
  const same = (n) => (p.ecosystem === 'npm' ? n === p.name : String(n).toLowerCase().replace(/[-_.]+/g, '-') === p.name);
  return list(v.affected).filter((a) => a.package?.ecosystem === p.ecosystem && same(a.package.name)).flatMap((a) => list(a.ranges)).filter((r) => r.type !== 'GIT').map((r) => list(r.events));
}

/** Whether the newest version is still affected, as far as the entry says. */
const stillOpen = (v, p) => rangesFor(v, p).some((events) => events.filter((e) => e.introduced !== undefined).length > events.filter((e) => e.fixed !== undefined || e.last_affected !== undefined).length);

function newer(a, b) {
  const [x, y] = [a, b].map((s) => String(s).split(/[.+-]/).map((n) => parseInt(n, 10) || 0));
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}
const fixedIn = (v, p) => rangesFor(v, p).flat().map((e) => e.fixed).filter((f) => typeof f === 'string' && (!p.version || newer(f, p.version))).sort((a, b) => (newer(a, b) ? 1 : -1))[0];

/** One problem often has several entries that name each other. The best described one is kept. */
function withoutTwins(vulns) {
  const out = [];
  const rank = (v) => (isMalicious(v) ? 0 : v.database_specific?.severity ? 1 : 2);
  const names = (v) => [v.id, ...(Array.isArray(v.aliases) ? v.aliases : [])];
  for (const v of [...vulns].sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id))) {
    if (!out.some((o) => names(o).some((n) => names(v).includes(n)))) out.push(v);
  }
  return out;
}

function judge(p, answer) {
  const what = cleanName(`${p.name}${p.version ? ` ${p.version}` : ''}`, 200);
  if (!answer) return { status: 'failed', ids: [], say: [['SL083', `${what}: osv.dev did not give a full answer.`]] };
  const vulns = withoutTwins(answer);
  const now = (v) => p.version || stillOpen(v, p);
  const bad = vulns.filter((v) => isMalicious(v) && now(v));
  const once = vulns.filter((v) => isMalicious(v) && !now(v));
  const holes = vulns.filter((v) => !isMalicious(v) && now(v));
  const line = (v) => {
    const fixed = fixedIn(v, p);
    return `${cleanName(typeof v.summary === 'string' && v.summary ? v.summary.trim() : 'no summary', 160)} (${cleanName(v.id)}${fixed ? `, fixed in ${cleanName(fixed)}` : ''})`;
  };
  const say = (vs, note = '') => `${what}: ${vs.slice(0, 3).map(line).join('; ')}${vs.length > 3 ? `; and ${vs.length - 3} more` : ''}.${note}`;
  const newest = p.version ? '' : ' It is not pinned, so this is about the newest version.';
  const [serious, other] = [holes.filter(isSerious), holes.filter((v) => !isSerious(v))];
  return {
    status: bad.length ? 'malicious' : holes.length ? 'vulnerable' : once.length ? 'was-malicious' : 'nothing-known',
    ids: [...bad, ...once, ...holes].map((v) => v.id),
    say: [
      ...(bad.length ? [['SL080', say(bad, newest)]] : []),
      ...(serious.length ? [['SL081', say(serious, newest)]] : []),
      ...(other.length ? [['SL082', say(other, newest)]] : []),
      ...(once.length ? [['SL084', say(once)]] : []),
    ],
  };
}
