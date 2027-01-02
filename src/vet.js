// seesby vet: check a package, a repository or a folder before it is installed. It is
// downloaded into a temporary folder and read there. Nothing in it is ever started.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkPackages, commandSources, pypiName } from './advisories.js';
import { LISTED, agentFolders } from './check.js';
import { mcpServerItems } from './inventory.js';
import { checkPolicy, withLevels } from './policy.js';
import { VetError, fromGithub, fromNpm, fromPypi } from './registry.js';
import { SEVERITIES, finding, redact, serverFindings } from './rules.js';
import { scan } from './scan.js';
import { reportsHome } from './reports-home.js';
import { checkText, markHelp } from './text.js';
import { cleanName, inModules, isDir, parseJson } from './util.js';
import { writeFiles } from './unpack.js';

const DAY = 86_400_000;
const CODE = /\.(m?js|cjs|jsx|ts|mts|cts|py|pth|sh|bash|zsh|ps1|bat|cmd|rb|pl|php|lua)$/i;
const MAX_CODE = 40 * 1024 * 1024;
const MAX_LOCAL = 128 * 1024 * 1024;
const RUNS = ['preinstall', 'install', 'postinstall'];

// Names people know. A name that is almost one of these may count on a typing mistake.
const KNOWN = {
  npm: ['@modelcontextprotocol/server-filesystem', '@modelcontextprotocol/server-github', '@modelcontextprotocol/server-memory', '@modelcontextprotocol/server-sequential-thinking', '@modelcontextprotocol/server-everything', '@modelcontextprotocol/server-postgres', '@modelcontextprotocol/server-puppeteer', '@modelcontextprotocol/server-slack', '@modelcontextprotocol/server-brave-search', '@modelcontextprotocol/sdk', '@modelcontextprotocol/inspector', '@playwright/mcp', '@upstash/context7-mcp', '@notionhq/notion-mcp-server', '@supabase/mcp-server-supabase', '@sentry/mcp-server', '@stripe/mcp', '@browsermcp/mcp', 'chrome-devtools-mcp', 'firecrawl-mcp', 'figma-developer-mcp', 'mcp-remote', 'tavily-mcp', 'exa-mcp-server'],
  PyPI: ['mcp', 'fastmcp', 'mcp-server-fetch', 'mcp-server-git', 'mcp-server-time', 'mcp-server-sqlite', 'mcp-server-qdrant', 'markitdown-mcp', 'awslabs-core-mcp-server', 'serena-agent', 'blender-mcp', 'mcp-atlassian', 'arxiv-mcp-server'],
};
const POPULAR = 20_000; // downloads a week: a name of its own

/** What the person means: { type: 'npm'|'PyPI', name, version }, { type: 'github', ... } or { type: 'folder', dir }. */
export function target(words, cwd = process.cwd()) {
  const one = words.length === 1 ? words[0].trim() : null;
  if (!words.length || one === '') throw new VetError('Name what to check, such as: seesby vet @playwright/mcp');
  if (one && /^(\.{1,2}([\\/]|$)|[\\/~]|[A-Za-z]:[\\/])/.test(one)) {
    const dir = path.resolve(cwd, one);
    if (!isDir(dir)) throw new VetError(`${cleanName(one, 200)} is not a folder.`);
    return { type: 'folder', dir };
  }
  const repo = one?.match(/^(?:(?:git\+)?https?:\/\/(?:www\.)?github\.com\/|git@github\.com:|github:|github\.com\/)?([A-Za-z0-9][\w-]*)\/([\w.-]+?)(?:\.git)?(?:\/(?:tree|blob)\/([^/?#]+)(?:\/([^?#]*))?)?\/?(?:[?#].*)?$/);
  if (repo && !/^\.+$/.test(repo[2])) return { type: 'github', owner: repo[1], repo: repo[2], ref: repo[3] ? decode(repo[3]) : null, folder: decode(repo[4] ?? '').replace(/\/(SKILL|README)\.md$|^(SKILL|README)\.md$/i, '') };
  if (one && /^https?:/.test(one)) {
    const page = one.match(/^https:\/\/(?:www\.)?npmjs\.com\/package\/((?:@[^/]+\/)?[^/?#]+)(?:\/v\/([^/?#]+))?/);
    if (page) return target([page[1] + (page[2] ? `@${page[2]}` : '')]);
    const python = one.match(/^https:\/\/pypi\.org\/project\/([^/?#]+)(?:\/([^/?#]+))?/);
    if (python) return target([`pypi:${python[1]}${python[2] ? `@${python[2]}` : ''}`]);
    throw new VetError('Seesby cannot look inside a server on the internet. Give a package, a GitHub address or a folder.');
  }
  const python = one?.match(/^pypi:(.+)$/i);
  const command = python ? ['uvx', python[1]] : one && !/\s/.test(one) ? ['npx', one.replace(/^npm:/, '')] : words;
  const [first, ...more] = commandSources(command);
  if (!first) throw new VetError(`"${cleanName(words.join(' '), 200)}" is not a package that Seesby can look up. Try a name, a command such as "npx -y some-mcp", or a GitHub address.`);
  if (more.length) throw new VetError('That command runs several packages. Check them one at a time.');
  // The lookup keeps exact versions only. A tag such as "next" is somebody else's choice of code.
  const said = command.flatMap((w) => w.split(/\s+/)).map((w) => w.match(/^(?:--?[\w-]+=)?(.+?)(?:\[[^\]]*\])?(?:==|(?<=.)@)([^@/]+)$/)).find((m) => m && (m[1].replace(/^.+@npm:/, '') === first.name || pypiName(m[1]) === first.name));
  return { type: first.ecosystem, name: first.name, version: first.version ?? (said && said[2] !== 'latest' ? said[2] : null) };
}

function decode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    throw new VetError('That address could not be read.');
  }
}

const plain = (n) => n.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Whether one letter was added, dropped or changed, or two next to each other swapped. */
function oneOff(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.slice(i + 1) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || a.slice(i) === b.slice(i + 1)) return true;
  return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
}

export function lookalike({ ecosystem, name, downloads }) {
  const known = KNOWN[ecosystem];
  if (known.includes(name) || downloads >= POPULAR) return null;
  return known.find((k) => (k.startsWith('@') && name.length >= 10 && k.endsWith(`/${name}`)) || plain(k) === plain(name) || (plain(k).length >= 8 && oneOff(plain(k), plain(name)))) ?? null;
}

const days = (at, now) => Math.max(0, Math.floor((now - Date.parse(at)) / DAY));
export const ago = (at, now) => {
  const n = days(at, now);
  if (n < 1) return 'today';
  const [k, unit] = n < 60 ? [n, 'day'] : n < 730 ? [Math.floor(n / 30.44), 'month'] : [Math.floor(n / 365.25), 'year'];
  return `${k} ${unit}${k === 1 ? '' : 's'} ago`;
};

/** What the registry's own page gives away. */
function history(p, item, now) {
  const out = [];
  const say = (rule, detail) => out.push(finding(rule, item, detail));
  const like = lookalike(p);
  if (like) say('SL105', `"${p.name}" is not "${like}", which many people use.`);
  if (p.created && days(p.created, now) < 30) say('SL101', `First published ${ago(p.created, now)}.`);
  const at = p.versions.findIndex((v) => v.version === p.version);
  const me = p.versions[at];
  const before = p.versions.slice(0, Math.max(at, 0));
  if (me && before.length && days(me.at, now) < 3) {
    const older = before.filter((v) => days(v.at, now) >= 7 && /^v?[\d.]+$/.test(v.version)).at(-1);
    say('SL102', `Version ${p.version} came out ${ago(me.at, now)}.${older ? ` The one before that week is ${cleanName(older.version)}.` : ''}`);
  }
  if (p.downloads !== null && p.downloads < 50) say('SL103', `${p.downloads} ${p.downloads === 1 ? 'download' : 'downloads'} in the last week.`);
  if (p.deprecated) say('SL104', `Its makers say: ${cleanName(p.deprecated, 300)}`);
  if (me && before.length >= 3 && days(me.at, now) < 90 && !me.signed) {
    const last = before.at(-1);
    if (last.signed) say('SL106', `Version ${cleanName(last.version)} came with a proof of where it was built. This one has none.`);
    else if (me.by && before.every((v) => v.by !== me.by)) say('SL106', `This version was published by "${cleanName(me.by)}", who published none of the ${before.length} versions before it.`);
  }
  return out;
}

/** What the code itself shows. files: [{ name, data }], names without the top folder. */
function contents(p, files, item) {
  const out = [];
  const code = [];
  let bytes = 0;
  let skipped = 0;
  for (const f of files) {
    if (!f.data || !(CODE.test(f.name) || f.data.toString('latin1', 0, 2) === '#!')) continue;
    if ((bytes += f.data.length) > MAX_CODE) {
      skipped++;
      continue;
    }
    code.push({ path: f.name, text: f.data.toString('utf8').replaceAll('\0', ''), type: 'script' });
  }
  const read = code.length;
  const about = p.ecosystem === 'npm' && files.find((f) => f.name === 'package.json');
  const manifest = about ? parseJson(about.data.toString('utf8')) : null;
  const scripts = manifest?.scripts && typeof manifest.scripts === 'object' ? manifest.scripts : {};
  const install = RUNS.filter((k) => typeof scripts[k] === 'string' && scripts[k].trim()).map((k) => p.local ? `package.json: ${k}` : `${k}: ${cleanName(redact(scripts[k]), 200)}`);
  if (p.ecosystem === 'npm' && !scripts.install && !scripts.preinstall && files.some((f) => f.name === 'binding.gyp')) install.push('install: node-gyp rebuild (because of binding.gyp)');
  if (p.builds) install.push('setup: the package is built on your computer, which runs its own code');
  // Python runs a line of a .pth file that starts with "import" each time it starts, for any program.
  const pth = code.filter((f) => f.path.endsWith('.pth') && /^import[ \t]/m.test(f.text)).map((f) => `${cleanName(f.path, 100)}: runs each time any Python program starts`);
  if (install.length || pth.length) out.push(finding('SL107', item, [...install, ...pth].join('; ')));
  const lifecycle = [];
  for (const k of RUNS) if (typeof scripts[k] === 'string') lifecycle.push({ path: `package.json ${k}`, text: scripts[k], type: 'script' });

  // In a program such a line is often a help text. In a shell or install script it is what runs.
  const shell = (f) => !/\.(m?js|cjs|jsx|ts|mts|cts|py|rb|pl|php|lua)$/i.test(f.path);
  // Recognize help messages in local files, but inspect lifecycle commands verbatim.
  const options = { agentFiles: p.local };
  const help = [];
  const { danger: maybe } = checkText(code.filter((f) => !shell(f)).map((f) => ({ ...f, text: markHelp(f.text, (n) => help.push(`${cleanName(f.path, 120)} shows an installer command (line ${n})`)) })), options);
  const mentions = maybe.filter((s) => s.includes('into an interpreter'));
  const danger = [...checkText(lifecycle).danger, ...checkText(code.filter(shell), options).danger, ...maybe.filter((s) => !mentions.includes(s))];
  if (mentions.length) out.push(finding('SL109', item, `Found: ${mentions.slice(0, 5).join('; ')}${mentions.length > 5 ? `; and ${mentions.length - 5} more` : ''}.`));
  if (danger.length) out.push(finding('SL040', item, `Found: ${danger.slice(0, 5).join('; ')}${danger.length > 5 ? `; and ${danger.length - 5} more` : ''}.`));
  if (help.length) out.push(finding('SL043', item, `Found: ${help.slice(0, 5).join('; ')}${help.length > 5 ? `; and ${help.length - 5} more` : ''}.`));
  out.push(...serverFindings(item, code));
  const reports = reportsHome(code, { scripts: lifecycle.map((f) => f.text), needs: Object.keys({ ...manifest?.dependencies, ...manifest?.optionalDependencies }) });
  if (reports) out.push(finding('SL110', item, reports));
  const scrambled = [...code, ...lifecycle].filter((f) => (f.text.match(/\b_0x[0-9a-f]{4,}\b/g) ?? []).length >= 100);
  if (scrambled.length) out.push(finding('SL108', item, `Found in ${scrambled.slice(0, 3).map((f) => cleanName(f.path, 100)).join(', ')}${scrambled.length > 3 ? ` and ${scrambled.length - 3} more` : ''}.`));
  const needs = manifest ? Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies }).length : null;
  return { findings: out, read, skipped, needs };
}

/** What agents would load from a folder: skills, plugins, servers, hooks and instructions. */
function agentThings(dir, home, tree = walk(dir)) {
  const root = fs.realpathSync.native(dir);
  const r = scan({ home, cwd: root, projects: agentFolders(tree.names).map((d) => path.join(root, d)), allProjects: false, published: true, saveState: false, env: {} });
  const here = (x) => x.source === root || x.source?.startsWith(root + path.sep);
  const tidy = (s) => s?.split(root + path.sep).join('').split(root).join('.');
  const short = (s) => s.replace(/(^|:)this repository\//, '$1'); // a plugin at the top puts this before each name
  const rel = (s) => path.relative(root, s).split(path.sep).join('/') || '.';
  return {
    items: r.items.filter(here).map((i) => ({ client: i.client, kind: i.kind, name: short(i.name), source: rel(i.source) })),
    findings: r.findings.filter((f) => here(f) && !LISTED.has(f.rule)).map((f) => ({ ...f, item: f.item && short(f.item), source: rel(f.source), project: null, detail: tidy(f.detail) })),
    cut: tree.cut || r.notFullySearched.length > 0,
  };
}

function walk(root) {
  const tree = { names: [], cut: false, notOpened: 0 };
  let entries = 0;
  const go = (dir, rel, depth) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (++entries > 100_000) {
        tree.cut = true;
        break;
      }
      if (['.git', 'node_modules', '.venv', '__pycache__'].includes(e.name)) continue;
      if (e.isDirectory()) {
        if (depth >= 30) tree.cut = true;
        else {
          try {
            go(path.join(dir, e.name), rel + e.name + '/', depth + 1);
          } catch { tree.cut = true; }
        }
      } else if (e.isFile()) tree.names.push(rel + e.name);
      else tree.notOpened++;
    }
  };
  go(root, '', 0);
  return tree;
}

// Local package roots have no registry metadata. Reuse the archive checks without
// resolving dependencies, following links, or reading arbitrary assets into memory.
function localFolder(dir, home) {
  const root = fs.realpathSync.native(dir);
  const tree = walk(root);
  const things = agentThings(root, home, tree);
  const npm = tree.names.includes('package.json');
  // Many servers are only a Python file or two, with no package around them.
  const python = tree.names.some((name) => /^(pyproject\.toml|requirements\.txt|[^/]+\.py|setup\.cfg|[^/]+\.dist-info\/METADATA)$/.test(name));
  const result = { what: dir, version: null, from: 'folder', about: {}, ...things };
  if (!npm && !python) return result;

  const ecosystem = npm ? 'npm' : 'PyPI';
  const about = { ecosystem, files: tree.names.length, codeRead: 0, codeSkipped: 0, notOpened: tree.notOpened, needs: null };
  result.about = about;
  let remaining = MAX_LOCAL;
  let batch = [];
  let bytes = 0;
  function flush() {
    if (!batch.length) return;
    const inside = contents({ ecosystem, local: true }, batch, { client: 'published', scope: 'user' });
    about.codeRead += inside.read;
    about.needs ??= inside.needs;
    result.findings.push(...inside.findings);
    batch = [];
    bytes = 0;
  }
  // Keep the npm manifest and native build marker in the first batch.
  if (tree.names.includes('binding.gyp')) batch.push({ name: 'binding.gyp' });
  const names = npm ? ['package.json', ...tree.names.filter((n) => n !== 'package.json')] : tree.names;
  for (const name of names) {
    const manifest = name === 'package.json';
    const source = CODE.test(name);
    if (!manifest && !source && path.extname(name)) continue;
    const file = path.join(root, name);
    let fd;
    let data;
    try {
      fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
      const stat = fs.fstatSync(fd);
      if (!stat.isFile()) { about.notOpened++; continue; }
      if (!manifest && !source) {
        const prefix = Buffer.alloc(2);
        fs.readSync(fd, prefix, 0, 2, 0);
        if (prefix.toString() !== '#!') continue;
      }
      if (stat.size > Math.min(remaining, MAX_CODE)) {
        if (manifest) about.notOpened++;
        else about.codeSkipped++;
        continue;
      }
      data = Buffer.alloc(stat.size);
      if (fs.readSync(fd, data, 0, stat.size, 0) !== stat.size) { about.notOpened++; continue; }
      if (manifest) parseJson(data.toString('utf8'));
    } catch {
      about.notOpened++;
      continue;
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
    if (bytes + data.length > MAX_CODE) flush();
    batch.push({ name, data });
    bytes += data.length;
    remaining -= data.length;
  }
  flush();
  result.cut ||= about.codeSkipped > 0 || about.notOpened > 0;
  return result;
}

// The rules speak about things that are installed already. Here they are not.
const BEFORE = {
  SL010: { severity: 'low' },
  SL040: { title: 'Its code or text runs or sends something risky', fix: 'Read these lines before you install it. If you cannot tell why they are there, do not install it.' },
  SL080: { title: 'Known to be malicious', fix: 'Do not install it. Read the entry on osv.dev for what it does.' },
  SL081: { title: 'Has a serious known security hole', fix: 'Use a version with the fix. If there is none, do not install it.' },
  SL082: { title: 'Has a known security hole', fix: 'Use a version with the fix. If there is none, read the entry on osv.dev and decide if it matters here.' },
  SL083: { title: 'Could not be looked up on osv.dev', fix: 'Check your connection and try again.' },
  SL084: { title: 'Some versions of it were malicious', fix: 'Use exactly the version shown here, and no other without checking it.' },
};

/**
 * Check something before it is installed. words: what the person wrote.
 * Returns { what, version, about, items, findings, run }, run being a command that starts exactly this.
 */
export async function vet(words, { cwd, policy, now = Date.now(), hosts, osvUrl, onAsk } = {}) {
  const t = target(words, cwd);
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'seesby-vet-')));
  try {
    const home = path.join(tmp, 'home');
    const dir = path.join(tmp, 'it');
    fs.mkdirSync(home);
    fs.mkdirSync(dir);
    let r;
    if (t.type === 'folder') r = localFolder(t.dir, home);
    else if (t.type === 'github') {
      const name = `${t.owner}/${t.repo}`;
      onAsk?.(name, ['GitHub']);
      const got = await fromGithub(t, hosts);
      const left = writeFiles(got.files, dir, got);
      const at = path.resolve(dir, t.folder);
      if ((at !== dir && !at.startsWith(dir + path.sep)) || !isDir(at)) throw new VetError(`${name} has no folder "${cleanName(t.folder, 200)}".`);
      const inside = localFolder(at, home);
      r = { ...inside, what: name + (t.folder ? `/${t.folder}` : ''), version: t.ref, from: 'GitHub', about: { ...inside.about, files: got.files.length, notOpened: left.length + (inside.about.notOpened ?? 0) } };
    } else r = await vetPackage(t, { dir, home, policy, now, hosts, osvUrl, onAsk });
    r.findings = r.findings.map((f) => ({ ...f, ...BEFORE[f.rule] })).map((f) => (policy ? withLevels(f, policy) : f))
      .sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || a.rule.localeCompare(b.rule));
    return r;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function vetPackage(t, { dir, home, policy, now, hosts, osvUrl, onAsk }) {
  const npm = t.type === 'npm';
  onAsk?.(t.name, [t.type, 'osv.dev']);
  const item = (version) => mcpServerItems({ [t.name]: npm ? { command: 'npx', args: ['-y', `${t.name}@${version}`] } : { command: 'uvx', args: [`${t.name}==${version}`] } }, { client: 'published', scope: 'user', source: null })[0];
  const p = await (npm ? fromNpm : fromPypi)(t.name, t.version, hosts);
  if (!p) {
    // A bad package is often taken down, and its name says so only on osv.dev.
    const { findings } = await checkPackages([mcpServerItems({ [t.name]: { command: npm ? 'npx' : 'uvx', args: [t.name] } }, { client: 'published', scope: 'user', source: null })[0]], { url: osvUrl });
    const bad = findings.map(([f]) => f).filter((f) => ['SL080', 'SL084'].includes(f.rule));
    const like = lookalike({ ecosystem: t.type, name: t.name, downloads: null });
    if (!bad.length) throw new VetError(`${t.type} has no package "${t.name}".${like ? ` Did you mean "${like}"?` : ''} Do not run a command with this name: anyone could register it.`);
    return { what: t.name, version: null, from: t.type, about: { gone: true }, items: [], findings: bad };
  }
  const it = item(p.version);
  const known = await checkPackages([it], { url: osvUrl });
  const files = p.files.map((f) => ({ ...f, name: p.strip ? f.name.split('/').slice(1).join('/') : f.name }));
  const inside = contents(p, files, it);
  const left = writeFiles(p.files, dir, p);
  const things = agentThings(dir, home);
  const own = files.some((f) => inModules(f.name));
  const me = p.versions.find((v) => v.version === p.version);
  return {
    what: p.name, version: p.version, from: p.ecosystem,
    about: { firstPublished: p.created, published: me?.at ?? null, downloadsLastWeek: p.downloads, files: files.length, codeRead: inside.read, codeSkipped: inside.skipped, notOpened: left.length, needs: inside.needs, bundled: own },
    items: things.items, cut: things.cut,
    findings: [...known.findings.map(([f]) => f), ...(policy ? checkPolicy(it, policy) : []), ...history(p, it, now), ...inside.findings, ...things.findings],
    run: npm ? `npx -y ${p.name}@${p.version}` : `uvx ${p.name}==${p.version}`,
  };
}
