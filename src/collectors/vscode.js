import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, isDir, listDir, exists, coversHome } from '../util.js';
import { mcpServerItems, skillItem, markdownItems, instructionItems, hookItems, makeItem } from '../inventory.js';
import { taskItems } from './tasks.js';
import { hookMap, addPlugin as addCopilotPlugin } from './copilot.js';

const CLIENT = 'vscode';
// Builds of VS Code. Names from any but the first get a prefix, as do profiles.
const BUILDS = [
  { app: 'Code', dot: '.vscode', prefix: '' },
  { app: 'Code - Insiders', dot: '.vscode-insiders', prefix: 'insiders/' },
  { app: 'VSCodium', dot: '.vscode-oss', prefix: 'vscodium/' },
];
const PROMPT = /\.prompt\.md$/;
const INSTRUCTIONS = /\.instructions\.md$/;
const AGENT = /\.(agent|chatmode)\.md$/;
const MARKDOWN = /(\.(agent|chatmode|prompt|instructions))?\.md$/;
// Settings that name more places to look, and what is there.
const LOCATIONS = {
  'chat.promptFilesLocations': { kind: 'command', ext: PROMPT },
  'chat.instructionsFilesLocations': { kind: 'instructions', ext: INSTRUCTIONS },
  'chat.agentFilesLocations': { kind: 'subagent', ext: AGENT },
  'chat.agentSkillsLocations': { kind: 'skill' },
  'chat.hookFilesLocations': { kind: 'hook' },
};
const WILD = /[*?[\]{}]/;
// Usual places, listed here or under Copilot, Claude Code and "Shared".
const USUAL = /^(~\/)?\.(github\/(prompts|instructions|agents|skills|hooks)|copilot\/(instructions|agents|skills|hooks)|claude\/(rules|agents|skills|settings(\.local)?\.json)|agents\/skills)\/?$/;

const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const under = (dir, p) => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

/** VS Code takes several plugin formats. Each has its own usual folders and hook file. */
function addPlugin(out, root, name, ctx) {
  const newest = /^https:\/\/agent-plugins\.org\//.test(object(readJson(path.join(root, 'plugin.json'))).$schema);
  const claude = ['.plugin/plugin.json', '.claude-plugin/plugin.json'];
  const at = newest ? 'com.github.copilot/' : '';
  const nested = newest || root.split(path.sep).includes('.claude') || claude.some((f) => exists(path.join(root, f)));
  addCopilotPlugin(out, root, name, ctx, true, {
    both: true,
    manifests: newest ? ['plugin.json'] : [...claude, 'plugin.json', '.github/plugin/plugin.json'],
    agents: [`${at}agents`], commands: [`${at}commands`], commandExt: /\.md$/, rules: [`${at}rules`], ruleExt: /(\.instructions\.md|\.mdc)$/,
    hookFiles: [nested ? `${at}hooks/hooks.json` : 'hooks.json'],
  });
}

/** Matching with wildcards, in steps that cannot blow up. p and s are text or lists. */
function wild(p, s, star, same) {
  let [i, j, back, mark] = [0, 0, -1, 0];
  while (j < s.length) {
    if (i < p.length && p[i] === star) [back, mark] = [i++, j];
    else if (i < p.length && same(p[i], s[j])) { i++; j++; }
    else if (back >= 0) [i, j] = [back + 1, ++mark];
    else return false;
  }
  while (p[i] === star) i++;
  return i === p.length;
}

/** Whether a path fits a pattern such as "docs/**\/*.prompt.md". Sets like {a,b} count as "*". */
const fits = (pattern, file) => wild(pattern.replace(/\{[^}]*\}|\[[^\]]*\]/g, '*').split('/'), file.split('/'), '**',
  (p, s) => wild(p, s, '*', (a, b) => a === b || a === '?'));

/** The folder where VS Code, or an editor made from it, keeps its data. */
function dataDir(app, { home, platform, env = {} }) {
  const base = platform === 'darwin' ? path.join(home, 'Library', 'Application Support')
    : platform === 'win32' ? env.APPDATA ?? path.join(home, 'AppData', 'Roaming')
      : env.XDG_CONFIG_HOME ?? path.join(home, '.config');
  return path.join(base, app);
}

/** What was opened in the editor: it keeps one small file per folder or workspace. */
function opened(app, ctx) {
  const dir = path.join(dataDir(app, ctx), 'User', 'workspaceStorage');
  const out = { folders: [], files: [] };
  for (const e of listDir(dir)) {
    const saved = object(readJson(path.join(dir, e.name, 'workspace.json')));
    try {
      if (saved.folder) out.folders.push(fileURLToPath(saved.folder)); // throws for another machine
      else if (saved.workspace) out.files.push(fileURLToPath(saved.workspace));
    } catch { /* not on this computer */ }
  }
  for (const file of out.files) {
    const { folders } = object(readJson(file));
    for (const f of Array.isArray(folders) ? folders : []) if (typeof f?.path === 'string') out.folders.push(path.resolve(path.dirname(file), f.path));
  }
  return { ...out, folders: out.folders.filter(isDir) };
}

/** Folders opened in an editor, alone or as part of a workspace. */
export const editorProjects = (app, ctx) => opened(app, ctx).folders;
export const vscodeProjects = (ctx) => BUILDS.flatMap((b) => editorProjects(b.app, ctx));

/**
 * VS Code also reads the files of Copilot, Claude Code and .agents/skills.
 * Those are listed once, under the agent they belong to.
 */
export function collectVscode({ home, projects, folders, platform, env, allProjects }) {
  const out = { home, items: [], settings: [], sources: [], unreadable: [] };
  const user = { client: CLIENT, scope: 'user', project: null };
  const nearby = new Set(); // plugin folders in user settings, relative to each project
  const everywhere = []; // locations in user settings, which count in every project

  for (const { app, dot, prefix } of BUILDS) {
    const dir = path.join(dataDir(app, { home, platform, env }), 'User');
    const saved = object(readJson(path.join(dir, 'globalStorage', 'storage.json'))).userDataProfiles;
    const names = Object.fromEntries((Array.isArray(saved) ? saved : []).map((p) => [p?.location, p?.name]));
    const profiles = listDir(path.join(dir, 'profiles')).filter((e) => e.isDirectory())
      .map((e) => [path.join(dir, 'profiles', e.name), `${prefix}${typeof names[e.name] === 'string' ? names[e.name] : e.name}/`]);
    for (const [at, tag] of [[dir, prefix], ...profiles]) {
      addServers(out, path.join(at, 'mcp.json'), user, tag);
      const cfg = addSettings(out, path.join(at, 'settings.json'), user, tag);
      everywhere.push(...locations(cfg));
      addTasks(out, path.join(at, 'tasks.json'), user, tag);
      for (const [kind, ext] of [['command', PROMPT], ['instructions', INSTRUCTIONS], ['subagent', AGENT]]) {
        out.items.push(...inFolder(path.join(at, 'prompts'), kind, user, `${tag}${kind === 'instructions' ? 'prompts/' : ''}`, ext));
      }
      for (const [p, on] of Object.entries(object(cfg['chat.pluginLocations']))) {
        const root = p.trim().replace(/^~(?=[\\/])/, () => home);
        if (!root || on === false) continue;
        if (!path.isAbsolute(root)) nearby.add(root);
        else if (isDir(root)) addPlugin(out, root, `${prefix}${path.basename(root)}@local`, user);
      }
    }
    addInstalledPlugins(out, path.join(home, dot, 'agent-plugins'), user, prefix);
    addExtensions(out, path.join(home, dot, 'extensions'), user, prefix);
    for (const file of allProjects === false ? [] : opened(app, { home, platform, env }).files) {
      const cfg = load(out, file, { ...user, scope: 'project', project: path.dirname(file) });
      if (!cfg) continue;
      const ctx = { ...user, scope: 'project', project: path.dirname(file) };
      everywhere.push(...readSettings(out, object(cfg.settings), file, ctx));
      out.items.push(...taskItems(cfg.tasks, { ...ctx, source: file, home }));
    }
  }
  const personal = everywhere.filter((l) => /^~[\\/]/.test(l.at) || path.isAbsolute(l.at));
  for (const l of personal) addLocation(out, l, path.normalize(l.at.replace(/^~(?=[\\/])/, () => home)), user);

  for (const proj of projects) {
    if (!isDir(proj)) continue;
    const ctx = { client: CLIENT, scope: 'project', project: proj };
    addServers(out, path.join(proj, '.vscode', 'mcp.json'), ctx);
    const cfg = addSettings(out, path.join(proj, '.vscode', 'settings.json'), ctx);
    addTasks(out, path.join(proj, '.vscode', 'tasks.json'), ctx);
    out.items.push(...inFolder(path.join(proj, '.github', 'prompts'), 'command', ctx, '', PROMPT));
    for (const p of nearby) {
      const root = path.resolve(proj, p);
      if (isDir(root)) addPlugin(out, root, `${path.basename(root)}@local`, ctx);
    }
    const below = [{ dir: proj, files: new Set(listDir(proj).filter((e) => !e.isDirectory()).map((e) => e.name)) }, ...(folders?.get(proj) ?? [])];
    for (const l of [...everywhere.filter((x) => !personal.includes(x)), ...locations(cfg)]) {
      addLocation(out, l, path.resolve(proj, l.at.replace(/^~(?=[\\/])/, () => home)), ctx, below);
    }
  }
  // Before 0.3.0 only the servers of VS Code itself and of projects were known. See drift.js.
  const known = path.join(dataDir('Code', { home, platform, env }), 'User', 'mcp.json');
  for (const it of out.items) if (!it.track && it.source !== known && it.source !== path.join(it.project ?? home, '.vscode', 'mcp.json')) it.track = 'vscode';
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

function addTasks(out, file, ctx, prefix = '') {
  const cfg = load(out, file, ctx);
  if (cfg) out.items.push(...taskItems(cfg, { ...ctx, source: file, home: out.home }, prefix));
}

function addServers(out, file, ctx, prefix = '') {
  const cfg = load(out, file, ctx);
  if (cfg) listServers(out, cfg.servers ?? cfg.mcpServers, file, ctx, prefix);
}

function listServers(out, servers, source, ctx, prefix = '') {
  const named = Object.fromEntries(Object.entries(object(servers)).map(([k, v]) => [prefix + k, v]));
  out.items.push(...mcpServerItems(named, { ...ctx, source }));
}

function addSettings(out, file, ctx, prefix) {
  const cfg = load(out, file, ctx) ?? {};
  readSettings(out, cfg, file, ctx, prefix);
  return cfg;
}

/** Notes the settings that matter and returns the locations they name. */
function readSettings(out, cfg, source, ctx, prefix) {
  if (!Object.keys(cfg).length) return [];
  listServers(out, cfg['mcp.servers'] ?? object(cfg.mcp).servers, source, ctx, prefix); // where servers used to be
  const mine = ctx.scope === 'user'; // VS Code ignores these in a project
  const advanced = object(cfg['github.copilot.advanced']);
  const endpoints = {};
  for (const k of ['debug.overrideProxyUrl', 'debug.overrideCapiUrl']) {
    const url = cfg[`github.copilot.advanced.${k}`] ?? advanced[k];
    if (mine && typeof url === 'string' && url) endpoints[`github.copilot.advanced ${k}`] = url;
  }
  const box = object(cfg['chat.agent.sandbox.fileSystem.userConfiguredPaths']).readwritePaths;
  out.settings.push({
    ...ctx, source,
    data: {
      approveAll: mine && cfg['chat.tools.global.autoApprove'] === true,
      level: cfg['chat.permissions.default'],
      approvals: object(cfg['chat.defaultConfiguration']).approvals,
      trustOff: mine && cfg['security.workspace.trust.enabled'] === false,
      terminal: cfg['chat.tools.terminal.enableAutoApprove'] === false ? [] : allowed(cfg['chat.tools.terminal.autoApprove'], (v) => v === true || v?.approve === true),
      urls: allowed(cfg['chat.tools.urls.autoApprove'], (v) => v === true || v?.approveRequest === true),
      wide: (Array.isArray(box) ? box : []).filter((p) => typeof p === 'string' && coversHome(p, out.home)),
      endpoints,
    },
  });
  return locations(cfg);
}

const allowed = (map, yes) => Object.entries(object(map)).filter(([, v]) => yes(v)).map(([k]) => k.trim());

function locations(cfg) {
  return Object.entries(LOCATIONS).flatMap(([key, what]) => allowed(cfg[key], (v) => v === true || v === 'true')
    .filter((at) => at && !USUAL.test(at)).map((at) => ({ ...what, at })));
}

/** Instructions are also read from subfolders; prompts and agents are not. */
function inFolder(dir, kind, ctx, prefix, ext) {
  if (kind === 'instructions' || !isDir(dir)) return markdownItems(dir, kind, ctx, prefix, ext);
  return listDir(dir).filter((e) => !e.isDirectory()).flatMap((e) => markdownItems(path.join(dir, e.name), kind, ctx, prefix, ext));
}

/**
 * Lists what is in a place named by a setting. below: the folders of the project,
 * already searched with a limit, so that a setting naming "." cannot stall a scan.
 */
function addLocation(out, { kind, ext, at }, full, ctx, below) {
  const many = WILD.test(at);
  // Wildcards and full paths work for prompts and instructions only.
  if ((many || path.isAbsolute(at)) && !['command', 'instructions'].includes(kind)) return;
  const parts = full.split(path.sep);
  const base = path.normalize(many ? parts.slice(0, parts.findIndex((p) => WILD.test(p))).join(path.sep) || path.sep : full);
  const inProject = below && under(ctx.project, base);
  if (!inProject && (coversHome(base, out.home) || (ctx.project && under(base, ctx.project)))) return;
  const slashes = (p) => p.split(path.sep).join('/');
  const label = (p) => slashes(ctx.project ? path.relative(ctx.project, p) : p.replace(out.home + path.sep, ''));
  const wanted = (file) => !many || fits(slashes(full), slashes(file));

  if (kind === 'hook') {
    const files = base.endsWith('.json') ? [base] : listDir(base).filter((e) => e.name.endsWith('.json')).map((e) => path.join(base, e.name));
    for (const file of files) {
      const cfg = load(out, file, ctx);
      if (cfg?.hooks) out.items.push(...hookItems(hookMap(cfg.hooks), { ...ctx, source: file, home: out.home }, `${label(file).slice(0, -5)}/`));
    }
  } else if (kind === 'skill') {
    for (const dir of [base, ...listDir(base).map((e) => path.join(base, e.name))]) {
      if (exists(path.join(dir, 'SKILL.md'))) out.items.push(skillItem(dir, label(dir) || path.basename(dir), ctx));
    }
  } else if (!inProject) {
    const found = many ? markdownItems(base, kind, ctx, `${label(base)}/`, ext) : inFolder(base, kind, ctx, isDir(base) ? `${label(base)}/` : '', ext);
    out.items.push(...found.filter((it) => wanted(it.source)));
  } else {
    for (const { dir, files } of below) {
      const here = many || kind === 'instructions' ? under(base, dir) : dir === base;
      for (const name of files) {
        const file = path.join(dir, name);
        if ((here && wanted(file)) || file === base) out.items.push(...markdownItems(file, kind, ctx, label(dir) ? `${label(dir)}/` : '', ext));
      }
    }
  }
}

/** agent-plugins/installed.json lists what was installed from a marketplace. */
function addInstalledPlugins(out, dir, ctx, prefix) {
  const { installed } = load(out, path.join(dir, 'installed.json'), ctx) ?? {};
  for (const p of Array.isArray(installed) ? installed : []) {
    let root = null;
    try {
      root = typeof p?.relativePath === 'string' ? path.resolve(dir, p.relativePath) : fileURLToPath(p?.pluginUri);
    } catch { /* not on this computer */ }
    if (!root || !isDir(root)) continue;
    const name = `${typeof p.name === 'string' ? p.name : path.basename(root)}@${p.marketplace}`;
    addPlugin(out, root, prefix + name, ctx);
  }
}

/** Extensions that give agents tools, servers or text. The others are left out. */
function addExtensions(out, dir, ctx, prefix) {
  const gone = object(readJson(path.join(dir, '.obsolete'))); // removed, or replaced by an update
  for (const e of listDir(dir)) {
    const root = path.join(dir, e.name);
    const source = path.join(root, 'package.json');
    if (gone[e.name] || !isDir(root) || !exists(source)) continue;
    const pkg = object(readJson(source));
    const has = object(pkg.contributes);
    const list = (key) => (Array.isArray(has[key]) ? has[key] : []).filter((x) => x && typeof x === 'object');
    const files = [['chatSkills', 'skill'], ['chatInstructions', 'instructions'], ['chatPromptFiles', 'command'], ['chatAgents', 'subagent']]
      .flatMap(([key, kind]) => list(key).filter((x) => typeof x.path === 'string').map((x) => ({ kind, file: path.resolve(root, x.path) })))
      .filter((x) => under(root, x.file));
    const plugins = list('chatPlugins').filter((x) => typeof x.path === 'string').map((x) => path.resolve(root, x.path)).filter((p) => under(root, p) && isDir(p));
    const details = {
      tools: list('languageModelTools').map((t) => ({ name: String(t.name), text: String(t.modelDescription ?? '') })),
      servers: list('mcpServerDefinitionProviders').map((s) => String(s.id)),
    };
    if (!files.length && !plugins.length && !details.tools.length && !details.servers.length) continue;
    const id = `${prefix}extension/${pkg.publisher}.${pkg.name}`;
    // No version here: extensions update themselves often, and only what agents get matters.
    out.items.push(makeItem({ ...ctx, kind: 'plugin', name: id, source, hashInput: details, details }));
    for (const { kind, file } of files) {
      if (kind === 'skill') {
        const at = path.basename(file) === 'SKILL.md' ? path.dirname(file) : file;
        if (exists(path.join(at, 'SKILL.md'))) out.items.push(skillItem(at, `${id}/${path.basename(at)}`, ctx));
      } else if (kind === 'instructions') out.items.push(...instructionItems(path.dirname(file), [path.basename(file)], ctx, `${id}/`));
      else if (exists(file) && !isDir(file)) out.items.push(...markdownItems(file, kind, ctx, `${id}/`, MARKDOWN));
    }
    for (const p of plugins) addPlugin(out, p, `${id}/${path.basename(p)}`, ctx);
  }
}
