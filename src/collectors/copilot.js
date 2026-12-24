import path from 'node:path';
import { readJson, isDir, listDir, readTree, exists } from '../util.js';
import { mcpServerItems, skillItem, skillItems, markdownItems, instructionItems, hookItems, makeItem } from '../inventory.js';
import { addPluginContents } from './plugin.js';

const CLIENT = 'copilot';
const AGENT = /(\.agent)?\.md$/;
const INSTRUCTIONS = /\.instructions\.md$/;
const MANIFESTS = ['.plugin/plugin.json', 'plugin.json', '.github/plugin/plugin.json', '.claude-plugin/plugin.json'];
const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const strings = (v) => (Array.isArray(v) ? v : []).filter((x) => typeof x === 'string');

/** Project folders Copilot CLI knows about: trusted ones and those with saved approvals. */
export function copilotProjects(home, copilotHome) {
  const dir = copilotHome ?? path.join(home, '.copilot');
  const state = object(readJson(path.join(dir, 'config.json')));
  const saved = Object.keys(object(object(readJson(path.join(dir, 'permissions-config.json'))).locations));
  return [...strings(state.trustedFolders ?? state.trusted_folders), ...saved].filter((p) => path.isAbsolute(p));
}

/**
 * Copilot also reads .mcp.json, CLAUDE.md, AGENTS.md, GEMINI.md and .claude/.
 * Those are listed once, under the agent they belong to.
 */
export function collectCopilot({ home, copilotHome, projects, platform }) {
  const out = { home, items: [], settings: [], sources: [], unreadable: [] };
  const dir = copilotHome ?? path.join(home, '.copilot');
  const user = { client: CLIENT, scope: 'user', project: null };

  const cfg = addSettings(out, path.join(dir, 'settings.json'), user);
  const off = strings(cfg.disabledMcpServers);
  addServers(out, path.join(dir, 'mcp-config.json'), user, off);
  addHookDir(out, path.join(dir, 'hooks'), user);
  addExtensions(out, path.join(dir, 'extensions'), user);
  out.items.push(...skillItems(path.join(dir, 'skills'), user));
  for (const d of strings(cfg.skillDirectories)) {
    const full = d.replace(/^~(?=[\\/])/, () => home);
    if (!path.isAbsolute(full)) continue;
    // "copilot skill add" also saves the folder of a single skill.
    out.items.push(...(exists(path.join(full, 'SKILL.md')) ? [skillItem(full, path.basename(full), user)] : skillItems(full, user)));
  }
  out.items.push(...markdownItems(path.join(dir, 'agents'), 'subagent', user, '', AGENT));
  out.items.push(...instructionItems(dir, ['copilot-instructions.md'], user));
  out.items.push(...markdownItems(path.join(dir, 'instructions'), 'instructions', user, 'instructions/', INSTRUCTIONS));
  addApprovals(out, path.join(dir, 'permissions-config.json'));
  addProviders(out, path.join(dir, 'providers.json'), user);
  const installed = object(readJson(path.join(dir, 'config.json'))).installedPlugins;
  addPlugins(out, path.join(dir, 'installed-plugins'), user, object(cfg.enabledPlugins), Array.isArray(installed) ? installed : []);

  const policy = platform === 'win32' ? 'C:\\ProgramData\\GitHub\\Copilot\\policy.d' : platform === 'linux' ? '/etc/github-copilot/policy.d' : null;
  if (policy) addHookDir(out, policy, { client: CLIENT, scope: 'managed', project: null });

  for (const proj of projects) {
    if (!isDir(proj)) continue;
    const gh = path.join(proj, '.github');
    const ctx = { client: CLIENT, scope: 'project', project: proj };
    const repo = addSettings(out, path.join(gh, 'copilot', 'settings.json'), ctx);
    const local = addSettings(out, path.join(gh, 'copilot', 'settings.local.json'), { ...ctx, scope: 'local' });
    addServers(out, path.join(gh, 'mcp.json'), ctx, [...off, ...strings(repo.disabledMcpServers), ...strings(local.disabledMcpServers)]);
    addHookDir(out, path.join(gh, 'hooks'), ctx);
    addExtensions(out, path.join(gh, 'extensions'), ctx);
    out.items.push(...skillItems(path.join(gh, 'skills'), ctx));
    out.items.push(...markdownItems(path.join(gh, 'agents'), 'subagent', ctx, '', AGENT));
    out.items.push(...instructionItems(proj, ['.github/copilot-instructions.md'], ctx));
    out.items.push(...markdownItems(path.join(gh, 'instructions'), 'instructions', ctx, '.github/instructions/', INSTRUCTIONS));
  }
  return out;
}

/** Skills in .agents/skills, which Codex, Gemini CLI and Copilot CLI all read. */
export function collectShared({ home, projects }) {
  return {
    settings: [], sources: [], unreadable: [],
    items: [
      ...skillItems(path.join(home, '.agents', 'skills'), { client: 'shared', scope: 'user' }),
      ...projects.flatMap((project) => skillItems(path.join(project, '.agents', 'skills'), { client: 'shared', scope: 'project', project })),
    ],
  };
}

function load(out, file, ctx) {
  const cfg = readJson(file);
  if (!cfg) return null;
  out.sources.push(file);
  if (!cfg.__parseError) return object(cfg);
  out.unreadable.push({ ...ctx, source: file });
  return null;
}

function addSettings(out, file, ctx) {
  const cfg = load(out, file, ctx);
  if (!cfg) return {};
  out.items.push(...hookItems(hookMap(cfg.hooks), { ...ctx, source: file, home: out.home }));
  out.settings.push({ ...ctx, source: file, data: { mode: ctx.scope === 'user' ? cfg.defaultPermissionMode : null } });
  return cfg;
}

function addServers(out, file, ctx, off) {
  const cfg = load(out, file, ctx);
  if (!cfg) return;
  // Project files may leave out the "mcpServers" wrapper.
  const bare = () => Object.fromEntries(Object.entries(cfg).filter(([, s]) => s && typeof s === 'object' && (s.command || s.url)));
  const servers = Object.entries(object(cfg.mcpServers ?? bare())).map(([name, s]) => [name, off.includes(name) ? { ...object(s), disabled: true } : s]);
  out.items.push(...mcpServerItems(Object.fromEntries(servers), { ...ctx, source: file }));
}

function addHookDir(out, dir, ctx) {
  for (const e of listDir(dir)) {
    if (!e.name.endsWith('.json')) continue;
    const file = path.join(dir, e.name);
    const cfg = load(out, file, ctx);
    if (cfg) out.items.push(...hookItems(hookMap(cfg.hooks), { ...ctx, source: file, home: out.home }, `${e.name.slice(0, -5)}/`));
  }
}

/** Copilot and VS Code hooks can hold one command per system, or a program with arguments. */
export function hookMap(hooks) {
  return Object.fromEntries(Object.entries(object(hooks)).filter(([, l]) => Array.isArray(l)).map(([event, l]) => [event, l.map((h) => {
    if (!h || typeof h !== 'object') return { hooks: [] };
    if (Array.isArray(h.hooks)) return h; // Claude Code layout, which Copilot also accepts
    const exec = typeof h.exec === 'string' ? [h.exec, ...strings(h.args)].join(' ') : null;
    const commands = [...new Set([h.bash, h.powershell, h.command, h.windows, h.linux, h.osx, exec].filter((c) => typeof c === 'string' && c))];
    return { matcher: h.matcher, hooks: commands.length ? commands.map((command) => ({ ...h, command })) : [h] };
  })]));
}

/** An extension is a program Copilot starts, so any change to its files counts. */
function addExtensions(out, dir, ctx) {
  for (const e of listDir(dir)) {
    const root = path.join(dir, e.name);
    const entry = ['extension.mjs', 'extension.cjs', 'extension.js'].map((f) => path.join(root, f)).find(exists);
    if (!entry) continue;
    const tree = readTree(root);
    const item = makeItem({ ...ctx, kind: 'plugin', name: `extension/${e.name}`, source: entry, hashInput: tree.hash, tree: tree.tree, details: { code: tree.files.filter((f) => f.type === 'script') } });
    out.items.push(tree.more ? { ...item, rehash: 'whole-tree' } : item);
  }
}

function addApprovals(out, file) {
  const cfg = load(out, file, { client: CLIENT, scope: 'user', project: null });
  for (const [project, p] of Object.entries(object(cfg?.locations))) {
    const list = Array.isArray(p?.tool_approvals) ? p.tool_approvals : [];
    const commands = list.filter((a) => a?.kind === 'commands').flatMap((a) => strings(a.commandIdentifiers));
    if (commands.length) out.settings.push({ client: CLIENT, scope: 'local', project, source: file, data: { commands } });
  }
}

function addProviders(out, file, ctx) {
  const cfg = load(out, file, ctx);
  if (!cfg) return;
  const providers = (Array.isArray(cfg.providers) ? cfg.providers : []).filter((p) => p && typeof p === 'object');
  out.settings.push({
    ...ctx, source: file,
    data: {
      endpoints: Object.fromEntries(providers.filter((p) => typeof p.baseUrl === 'string').map((p) => [`provider ${p.name}`, p.baseUrl])),
      keys: providers.filter((p) => p.apiKey || p.bearerToken).map((p) => String(p.name)),
    },
  });
}

/** installed-plugins/<marketplace>/<plugin>/, or _direct/<id>/. */
function addPlugins(out, base, ctx, enabled, installed) {
  for (const market of listDir(base)) {
    for (const e of listDir(path.join(base, market.name))) {
      const root = path.join(base, market.name, e.name);
      if (!isDir(root)) continue;
      if (!MANIFESTS.some((f) => exists(path.join(root, f)))) continue;
      // Plugins installed directly are switched off in config.json instead.
      addPlugin(out, root, `${pluginName(root) ?? e.name}@${market.name}`, ctx, (n) => (enabled[n] ?? installed.find((p) => p?.cache_path === root)?.enabled) !== false);
    }
  }
}

const manifestOf = (root, names = MANIFESTS) => names.map((f) => path.join(root, f)).find(exists);

function pluginName(root) {
  const { name } = object(readJson(manifestOf(root)));
  return typeof name === 'string' ? name : null;
}

/** One plugin and all it holds. VS Code takes the same formats, and does without a manifest. */
export function addPlugin(out, root, name, ctx, enabled = true, layout = {}) {
  const manifestFile = manifestOf(root, layout.manifests) ?? root;
  const manifest = (manifestFile !== root && load(out, manifestFile, ctx)) || {};
  const on = typeof enabled === 'function' ? enabled(name) : enabled;
  const details = { version: manifest.version ?? null, installPath: root, enabled: on };
  out.items.push(makeItem({ ...ctx, kind: 'plugin', name, source: manifestFile, hashInput: details, details }));
  addPluginContents(out, root, name, ctx, manifest, manifestFile, {
    dirs: true, cwd: true, agentExt: AGENT, mapHooks: hookMap,
    hookFiles: ['hooks.json', 'hooks/hooks.json', 'com.github.copilot/hooks/hooks.json'],
    mcpFiles: ['.mcp.json', '.github/mcp.json', 'mcp.json'],
    vars: { PLUGIN_ROOT: root, COPILOT_PLUGIN_ROOT: root, CLAUDE_PLUGIN_ROOT: root },
    mapServer: (s) => (on || !s || typeof s !== 'object' ? s : { ...s, disabled: true }),
    ...layout,
  });
  if (!layout.agents) out.items.push(...markdownItems(path.join(root, 'com.github.copilot', 'agents'), 'subagent', ctx, `${name}/`, AGENT));
}
