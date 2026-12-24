// Google Antigravity: the app, the editor and the command line version "agy". Locations
// follow antigravity.google/docs. It shares ~/.gemini with Gemini CLI.
import path from 'node:path';
import { readJson, isDir, listDir, exists, coversHome, outside, add } from '../util.js';
import { makeItem, mcpServerItems, skillItems, skillItem, markdownItems, instructionItems, hookItems, namedOnly, keepAll } from '../inventory.js';
import { above } from '../instructions.js';
import { addPluginContents, inside } from './plugin.js';
import { withArgs } from './kiro.js';
import { oauthSecrets, programOf, verdict, wideFolders } from './allow.js';

const CLIENT = 'antigravity';
const FOLDERS = ['.agents', '.agent', '_agents', '_agent'];
const MANIFESTS = ['.antigravity-plugin/plugin.json', 'plugin.json', '.gemini-plugin/plugin.json'];
const NOTES = ['AGENTS.md', 'GEMINI.md'];
const MD = /\.md$/;
const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const list = (v) => (Array.isArray(v) ? v : []);
const strings = (v) => [v].flat().filter((x) => typeof x === 'string');

const settingsFile = (home) => path.join(home, '.gemini', 'antigravity-cli', 'settings.json');

/** Folders the command line version was told to trust. */
export function antigravityProjects(home) {
  return strings(object(readJson(settingsFile(home))).trustedWorkspaces).filter((p) => path.isAbsolute(p));
}

export function collectAntigravity({ home, projects, env }) {
  const out = { home, items: [], settings: [], sources: [], unreadable: [], listed: new Map() };
  const user = { client: CLIENT, scope: 'user', project: null };
  const gemini = path.join(home, '.gemini');
  const base = path.join(gemini, 'config');

  addSettings(out, settingsFile(home), user);
  add(out.items, instructionItems(gemini, NOTES, user));
  addFolder(out, base, base, user);
  add(out.items, markdownItems(path.join(base, 'global_workflows'), 'command', user, '', MD));
  for (const d of [path.join(gemini, 'antigravity-cli'), gemini]) add(out.items, skillItems(path.join(d, 'skills'), user));
  addSidecars(out, path.join(base, 'sidecars'), user);

  for (const dir of new Set(projects.filter(isDir).flatMap((p) => [p, ...above(p, true)]))) {
    if (dir === home) continue;
    const ctx = { client: CLIENT, scope: 'project', project: dir };
    // A repository can keep a folder for each person.
    const own = object(readJson(path.join(dir, '.gemini', 'config.json'))).personal_customization_dir;
    const person = env.USER ?? env.USERNAME;
    const theirs = typeof own === 'string' && (person || !own.includes('{user}')) ? inside(dir, own.replaceAll('{user}', () => person)) : null;
    for (const at of new Set([dir, ...(theirs ? [theirs] : [])])) for (const f of FOLDERS) addFolder(out, path.join(at, f), dir, ctx);
  }
  out.items = keepAll(out.items, (f) => path.relative(home, f).split(path.sep).join('/'));
  return out;
}

function load(out, file, ctx) {
  const cfg = readJson(file);
  if (!cfg) return null;
  out.sources.push(file);
  if (!cfg.__parseError) return object(cfg);
  out.unreadable.push({ ...ctx, source: file });
  return null;
}

/** top: where paths in the lists of further folders start. */
function addFolder(out, base, top, ctx) {
  if (!isDir(base)) return;
  const mcp = path.join(base, 'mcp_config.json');
  const servers = object(load(out, mcp, ctx)?.mcpServers);
  add(out.items, mcpServerItems(servers, { ...ctx, source: mcp }));
  const secrets = oauthSecrets(servers);
  if (secrets.length) out.settings.push({ ...ctx, source: mcp, data: verdict({ secrets }) });
  addHooks(out, path.join(base, 'hooks.json'), ctx, ctx.project ?? base);
  add(out.items, instructionItems(base, NOTES, ctx));
  for (const type of Object.keys(ADD)) {
    ADD[type](out, path.join(base, type), ctx);
    addListed(out, type, path.join(base, `${type}.json`), top, ctx);
  }
}

/** One folder of each type. Antigravity looks one level deep. */
const ADD = {
  rules: (out, dir, ctx) => add(out.items, flat(dir, 'instructions', ctx, 'rules/')),
  workflows: (out, dir, ctx) => add(out.items, flat(dir, 'command', ctx)),
  skills: (out, dir, ctx) => add(out.items, exists(path.join(dir, 'SKILL.md')) ? [skillItem(dir, path.basename(dir), ctx)] : skillItems(dir, ctx)),
  agents: (out, dir, ctx) => {
    add(out.items, flat(dir, 'subagent', ctx));
    for (const d of [dir, ...listDir(dir).map((e) => path.join(dir, e.name))]) {
      add(out.items, markdownItems(path.join(d, 'agent.md'), 'subagent', ctx).filter((it) => exists(it.source)).map((it) => makeItem({ ...it, name: path.basename(d), hashInput: it.hash })));
    }
  },
  plugins: (out, dir, ctx) => {
    for (const d of [dir, ...listDir(dir).map((e) => path.join(dir, e.name))]) addPlugin(out, d, ctx);
  },
};

const KIND = { rules: 'instructions', workflows: 'command', skills: 'skill', agents: 'subagent', plugins: 'plugin' };

const flat = (dir, kind, ctx, prefix = '') => (isDir(dir) ? listDir(dir).filter((e) => !e.isDirectory() && e.name !== 'agent.md').map((e) => path.join(dir, e.name)) : [dir])
  .filter((f) => exists(f) && !isDir(f)).flatMap((f) => markdownItems(f, kind, ctx, prefix, MD));

/** skills.json, rules.json and so on name folders and files kept elsewhere. */
function addListed(out, type, file, top, ctx, seen = new Set()) {
  if (seen.has(file) || seen.size > 20) return;
  seen.add(file);
  const cfg = load(out, file, ctx);
  const kept = (p) => ctx.project && outside(ctx.project, p);
  /** Items in a folder or file. A list may name one many times. */
  const read = (t) => {
    if (!exists(t) || coversHome(t, out.home)) return []; // nothing, or far too much to read
    if (kept(t)) return [namedOnly(KIND[type], t, ctx)];
    const key = [type, ctx.project, t].join('|');
    if (!out.listed.has(key)) {
      const found = { ...out, items: [] };
      ADD[type](found, t, ctx);
      out.listed.set(key, found.items);
    }
    return out.listed.get(key);
  };
  const full = (p, from) => path.resolve(from, p.replace(/^~(?=$|[\\/])/, () => out.home));
  for (const e of list(cfg?.entries)) {
    if (typeof e?.path !== 'string') continue;
    const dir = full(e.path, top);
    const only = strings(e.include_only);
    const targets = only.length ? only.flatMap((n) => [path.join(dir, n), path.join(dir, `${n}.md`)]) : [dir];
    const off = strings(e.exclude).map((n) => n.replace(MD, ''));
    add(out.items, targets.flatMap(read).filter((it) => {
      const name = path.relative(dir, it.source).split(path.sep).join('/').replace(MD, '');
      return !off.some((n) => name.startsWith(n));
    }));
  }
  for (const e of list(cfg?.inherits)) {
    if (typeof e?.path !== 'string') continue;
    const other = full(e.path, top);
    if (kept(other)) {
      if (exists(other)) out.items.push(namedOnly(KIND[type], other, ctx));
      continue;
    }
    const dir = path.dirname(other);
    addListed(out, type, other, FOLDERS.includes(path.basename(dir)) ? path.dirname(dir) : dir, ctx, seen);
  }
}

/** { name: { enabled, Event: [...] } }, or { hooks: { Event: [...] } } in a plugin for many agents. */
function addHooks(out, file, ctx, cwd, prefix = '', pluginRoot = undefined) {
  const cfg = load(out, file, ctx);
  const groups = pluginRoot && cfg?.hooks ? { '': cfg.hooks } : object(cfg);
  for (const [name, hooks] of Object.entries(groups)) {
    if (object(hooks).enabled === false) continue;
    add(out.items, hookItems(withArgs(hooks), { ...ctx, source: file, home: out.home, cwd, pluginRoot }, prefix + (name && `${name}/`)));
  }
}

function addPlugin(out, root, ctx) {
  const file = MANIFESTS.map((f) => path.join(root, f)).find(exists);
  if (!file) return;
  const cfg = load(out, file, ctx) ?? {};
  const name = typeof cfg.name === 'string' && cfg.name ? cfg.name : path.basename(root);
  const details = { version: cfg.version ?? null, installPath: root };
  out.items.push(makeItem({ ...ctx, kind: 'plugin', name, source: file, hashInput: details, details }));
  const standard = typeof cfg.$schema === 'string' && cfg.$schema.includes('agent-plugins.org');
  addPluginContents(out, root, name, ctx, { skills: cfg.skills }, file, {
    dirs: true, both: true, commands: [], agentExt: MD, rules: ['rules'], ruleExt: MD, hookFiles: [],
    mcpFiles: standard ? ['mcp.json'] : ['mcp_config.json'], vars: { PLUGIN_ROOT: root },
  });
  addHooks(out, path.join(root, 'hooks.json'), ctx, root, `${name}/`, root);
  if (!ctx.project) addSidecars(out, path.join(root, 'sidecars'), ctx, `${name}/`);
}

/** Programs the app keeps running in the background, listed like hooks. */
function addSidecars(out, dir, ctx, prefix = '') {
  for (const e of listDir(dir)) {
    const file = path.join(dir, e.name, 'sidecar.json');
    const cfg = load(out, file, ctx);
    const program = cfg && [cfg.command, cfg.builtin].find((x) => typeof x === 'string' && x);
    if (!program) continue;
    const command = [program, ...strings(cfg.args ?? [])].join(' ');
    add(out.items, hookItems({ sidecar: [{ command }] }, { ...ctx, source: file, home: out.home, cwd: path.dirname(file) }, `${prefix}${e.name}/`));
    const grants = strings(object(cfg.agent_permissions).access_grants ?? []);
    if (grants.length) out.settings.push({ ...ctx, source: file, data: judge({ allow: grants }, out.home) });
  }
}

function addSettings(out, file, ctx) {
  const cfg = load(out, file, ctx);
  if (!cfg) return;
  const data = cfg.toolPermission === 'strict' ? verdict() : judge(object(cfg.permissions), out.home);
  if (cfg.toolPermission === 'always-proceed') data.all.push('toolPermission is "always-proceed"');
  out.settings.push({ ...ctx, source: file, data });
  for (const key of ['statusLine', 'title']) {
    const { command, enabled } = object(cfg[key]);
    if (typeof command === 'string' && enabled !== false) add(out.items, hookItems({ [key]: [{ command }] }, { ...ctx, source: file, home: out.home }));
  }
}

/** Rules look like "command(git)". "deny" and "ask" win over "allow". */
function judge({ allow, ask, deny }, home) {
  const read = (v) => strings(v ?? []).map((rule) => ({ rule, parts: rule.trim().match(/^(\w+)\((.*)\)$/s) })).filter((r) => r.parts)
    .map(({ rule, parts: [, action, target] }) => ({ rule, action: action === 'unsandboxed' ? 'command' : action, target: target.trim() }));
  const any = (t) => /^(\*|regex:\s*\(?\.[*+]\)?)$/.test(t);
  const stopped = new Set([...read(ask), ...read(deny)].flatMap((r) => [`${r.action} ${r.target}`, ...(any(r.target) ? [r.action] : [])]));
  const rules = read(allow).filter((r) => !stopped.has(r.action) && !stopped.has(`${r.action} ${r.target}`));
  const wide = (action) => rules.filter((r) => r.action === action && any(r.target)).map((r) => r.rule);
  // "command(python3)" allows python3 with anything after it.
  const program = (t) => (t.startsWith('regex:') ? programOf(t.slice(6).trim().replace(/(\(\s?\.[*+]\)\??|\s\.[*+])$/, ' *')) : t);
  return verdict({
    shell: wide('command'),
    programs: rules.filter((r) => r.action === 'command' && !any(r.target)).map((r) => ({ rule: r.rule, program: program(r.target) })).filter((r) => r.program),
    tools: wide('mcp').map((r) => `Allow rule "${r}": every tool of every server`),
    sites: [...wide('read_url'), ...wide('execute_url')],
    wide: rules.filter((r) => r.action === 'write_file' && wideFolders([r.target], home).length).map((r) => r.rule),
  });
}
