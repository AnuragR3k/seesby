// Claude Desktop: servers, desktop extensions, and the plugins and skills it keeps
// for Cowork and its Code tab. Folder names are those the app itself uses.
import path from 'node:path';
import { readJson, readTree, isDir, listDir, exists, coversHome } from '../util.js';
import { makeItem, mcpServerItems, skillItem, keepAll } from '../inventory.js';
import { addPluginContents, expand, inside } from './plugin.js';

const CLIENT = 'claude-desktop';
const LAYOUT = { hookFiles: ['hooks/hooks.json'], mcpFiles: ['.mcp.json'] };
const MANIFEST = path.join('.claude-plugin', 'plugin.json');
const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const text = (v) => (typeof v === 'string' && v ? v : null);

function places(home, platform, env) {
  if (platform === 'darwin') return { base: path.join(home, 'Library', 'Application Support', 'Claude'), managed: '/Library/Application Support/Claude/org-plugins' };
  if (platform === 'win32') {
    return {
      base: path.join(env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), 'Claude'),
      local: path.join(env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local'), 'Claude-3p'),
      managed: path.join(env.ProgramFiles ?? 'C:\\Program Files', 'Claude', 'org-plugins'),
    };
  }
  return { base: path.join(env.XDG_CONFIG_HOME ?? path.join(home, '.config'), 'Claude'), managed: '/etc/claude-desktop/org-plugins' };
}

export function collectClaudeDesktop({ home, platform, env }) {
  const out = { home, items: [], settings: [], sources: [], unreadable: [] };
  const user = { client: CLIENT, scope: 'user', project: null };
  const { base, local, managed } = places(home, platform, env);

  // The "-3p" folder is used when a company runs the app with its own model provider.
  for (const dir of [base, local ?? `${base}-3p`]) {
    const file = path.join(dir, 'claude_desktop_config.json');
    const cfg = load(out, file, user);
    out.items.push(...mcpServerItems(cfg?.mcpServers, { ...user, source: file }));
    if (cfg) addPreferences(out, file, object(cfg.preferences), user);
    const own = out.items.length;
    addExtensions(out, dir, user, platform);
    addSynced(out, path.join(dir, 'rpm'), user);
    const sessions = path.join(dir, 'local-agent-mode-sessions');
    for (const folder of twoDown(sessions)) {
      if (path.basename(path.dirname(folder)) === 'skills-plugin') continue;
      addSynced(out, path.join(folder, 'rpm'), user);
      addSynced(out, path.join(folder, 'remote_cowork_plugins'), user);
      addInstalled(out, folder, user);
    }
    for (const folder of twoDown(path.join(sessions, 'skills-plugin'))) addSkills(out, folder, user);
    for (const it of out.items.slice(own)) it.track = 'desktop-apps';
  }
  const before = out.items.length;
  for (const e of listDir(managed)) addPlugin(out, path.join(managed, e.name), 'org', null, { ...user, scope: 'managed' });
  for (const it of out.items.slice(before)) it.track = 'desktop-apps';

  out.items = keepAll(out.items, (f) => (inside(base, f) ? path.relative(base, f) : f).split(path.sep).join('/'));
  return out;
}

const folders = (dir) => listDir(dir).map((e) => path.join(dir, e.name)).filter(isDir);
/** Account and organization folders. */
const twoDown = (dir) => folders(dir).flatMap(folders);

function load(out, file, ctx) {
  const cfg = readJson(file);
  if (!cfg) return null;
  out.sources.push(file);
  if (!cfg.__parseError) return object(cfg);
  out.unreadable.push({ ...ctx, source: file });
  return null;
}

function addPreferences(out, file, p, ctx) {
  // Kept per account. Which account is left out: the id is private.
  const bypass = p.bypassPermissionsModeEnabled === true || Object.values(object(p.bypassPermissionsOptInByAccount)).includes(true);
  // The app drops "/" and the home folder itself, but not a folder in between.
  const wide = (Array.isArray(p.localAgentModeTrustedFolders) ? p.localAgentModeTrustedFolders : [])
    .filter((f) => typeof f === 'string' && f !== '/' && coversHome(f, out.home) && path.resolve(f) !== path.resolve(out.home));
  out.settings.push({ ...ctx, source: file, data: { bypass, wide } });
}

/** Desktop extensions (.mcpb, formerly .dxt): one local server each. */
function addExtensions(out, base, ctx, platform) {
  for (const dir of folders(path.join(base, 'Claude Extensions'))) {
    const file = path.join(dir, 'manifest.json');
    const manifest = load(out, file, ctx);
    if (!manifest) continue;
    const id = path.basename(dir);
    const enabled = load(out, path.join(base, 'Claude Extensions Settings', `${id}.json`), ctx)?.isEnabled !== false;
    const { hash, big, files, tree } = readTree(dir, { modules: true });
    const code = files.filter((f) => f.type === 'script');
    out.items.push({
      ...makeItem({ ...ctx, kind: 'plugin', name: id, source: file, hashInput: hash, big, tree, details: { version: manifest.version ?? null, installPath: dir, enabled, code } }),
      ...(files.some((f) => /(^|\/)node_modules\//.test(f.path)) || isDir(path.join(dir, 'node_modules')) ? { rehash: 'extension-modules' } : {}), // 0.6.0 left these out
    });

    const { platform_overrides: overrides, ...config } = object(object(manifest.server).mcp_config);
    // Values the person typed in stay as ${user_config.name}: they may be secrets.
    const server = expand({ ...config, ...object(object(overrides)[platform]) }, { __dirname: dir, pathSeparator: path.sep, '/': path.sep, HOME: out.home });
    if (text(server.command)) out.items.push(...mcpServerItems({ [`${id}/${text(manifest.name) ?? id}`]: { ...server, disabled: !enabled } }, { ...ctx, source: file }));
  }
}

/** Plugins from the person's Claude account: <folder>/<plugin id>/, named in manifest.json. */
function addSynced(out, base, ctx) {
  if (!isDir(base)) return;
  const list = load(out, path.join(base, 'manifest.json'), ctx)?.plugins;
  const about = new Map((Array.isArray(list) ? list : []).filter((p) => text(p?.id)).map((p) => [p.id, p]));
  for (const dir of folders(base)) {
    const entry = about.get(path.basename(dir));
    addPlugin(out, dir, text(entry?.marketplaceName) ?? 'synced', text(entry?.name), ctx);
  }
}

/** Plugins added inside Cowork, kept the way Claude Code keeps them. */
function addInstalled(out, folder, ctx) {
  const base = path.join(folder, 'cowork_plugins');
  const cfg = load(out, path.join(base, 'installed_plugins.json'), ctx);
  if (!cfg) return;
  const on = object(load(out, path.join(folder, 'cowork_settings.json'), ctx)?.enabledPlugins);
  for (const [name, entries] of Object.entries(object(cfg.plugins ?? cfg))) {
    for (const e of [entries].flat()) {
      if (!text(e?.installPath)) continue;
      // Cowork writes the path as its virtual machine sees it.
      const rel = e.installPath.split(/[\\/]cowork_plugins[\\/]/)[1];
      const dir = rel ? inside(base, rel) : e.installPath;
      const at = name.lastIndexOf('@');
      if (dir && isDir(dir)) addPlugin(out, dir, at > 0 ? name.slice(at + 1) : 'cowork', at > 0 ? name.slice(0, at) : name, ctx, on[name] !== false);
    }
  }
}

function addPlugin(out, root, market, listed, ctx, enabled = true) {
  const file = [MANIFEST, 'plugin.json'].map((f) => path.join(root, f)).find(exists);
  if (!file && !['skills', 'commands', 'agents', 'hooks', '.mcp.json'].some((f) => exists(path.join(root, f)))) return;
  const manifest = (file && load(out, file, ctx)) || {};
  const name = `${text(manifest.name) ?? listed ?? path.basename(root)}@${market}`;
  const details = { version: manifest.version ?? null, installPath: root, enabled };
  out.items.push(makeItem({ ...ctx, kind: 'plugin', name, source: file ?? root, hashInput: details, details }));
  addPluginContents(out, root, name, ctx, manifest, file, enabled ? LAYOUT : { ...LAYOUT, mapServer: (s) => ({ ...object(s), disabled: true }) });
}

/** Skills from Settings, your own and Anthropic's. */
function addSkills(out, folder, ctx) {
  const list = load(out, path.join(folder, 'manifest.json'), ctx)?.skills;
  const off = new Set((Array.isArray(list) ? list : []).filter((s) => s?.enabled === false).map((s) => s.name));
  for (const dir of folders(path.join(folder, 'skills'))) {
    const name = path.basename(dir);
    if (!off.has(name) && exists(path.join(dir, 'SKILL.md'))) out.items.push(skillItem(dir, name, ctx));
  }
}
