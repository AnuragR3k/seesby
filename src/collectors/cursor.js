import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, isDir, listDir, exists } from '../util.js';
import { mcpServerItems, skillItems, markdownItems, instructionItems, hookItems, makeItem } from '../inventory.js';
import { addPluginContents } from './plugin.js';

const CLIENT = 'cursor';
const MARKDOWN = /\.(mdc?|markdown)$/;
const MANIFESTS = ['.cursor-plugin/plugin.json', 'plugin.json'];
const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const strings = (v) => (Array.isArray(v) ? v : []).filter((x) => typeof x === 'string');

/** Folders opened in Cursor. Like VS Code, it keeps one small file per folder. */
export function cursorProjects(home, platform, env = {}) {
  const base = platform === 'darwin' ? path.join(home, 'Library', 'Application Support')
    : platform === 'win32' ? env.APPDATA ?? path.join(home, 'AppData', 'Roaming')
      : env.XDG_CONFIG_HOME ?? path.join(home, '.config');
  const dir = path.join(base, 'Cursor', 'User', 'workspaceStorage');
  return listDir(dir).flatMap((e) => {
    const url = object(readJson(path.join(dir, e.name, 'workspace.json'))).folder;
    try {
      const folder = fileURLToPath(url); // throws for folders on another machine
      return isDir(folder) ? [folder] : [];
    } catch {
      return [];
    }
  });
}

/**
 * Cursor also reads AGENTS.md, .agents/skills, and the hooks, skills and
 * subagents of Claude Code. Those are listed once, under the agent they belong to.
 */
export function collectCursor({ home, projects, folders, platform }) {
  const out = { home, items: [], settings: [], sources: [], unreadable: [] };
  const dir = path.join(home, '.cursor');
  const user = { client: CLIENT, scope: 'user', project: null };

  addServers(out, path.join(dir, 'mcp.json'), user);
  addHooks(out, path.join(dir, 'hooks.json'), user, dir);
  addFolders(out, dir, user);
  addPlugins(out, path.join(dir, 'plugins'), user);
  addPermissions(out, path.join(dir, 'permissions.json'), user);
  addCli(out, path.join(dir, 'cli-config.json'), user);
  const own = addSandbox(out, path.join(dir, 'sandbox.json'), user);

  const managed = platform === 'win32' ? 'C:\\ProgramData\\Cursor' : platform === 'darwin' ? '/Library/Application Support/Cursor' : '/etc/cursor';
  addHooks(out, path.join(managed, 'hooks.json'), { ...user, scope: 'managed' }, managed);

  for (const proj of projects) {
    if (!isDir(proj)) continue;
    const ctx = { client: CLIENT, scope: 'project', project: proj };
    const at = path.join(proj, '.cursor');
    addServers(out, path.join(at, 'mcp.json'), ctx);
    addHooks(out, path.join(at, 'hooks.json'), ctx, proj);
    addWorktreeSetup(out, path.join(at, 'worktrees.json'), ctx, at);
    addFolders(out, at, ctx);
    addPermissions(out, path.join(at, 'permissions.json'), ctx);
    addCli(out, path.join(at, 'cli.json'), ctx);
    addSandbox(out, path.join(at, 'sandbox.json'), ctx, own);
    out.items.push(...instructionItems(proj, ['.cursorrules'], ctx));
    out.items.push(...markdownItems(path.join(at, 'rules'), 'instructions', ctx, 'rules/'));
    // Skills may also sit in the .cursor folder of any folder below the project.
    for (const f of folders?.get(proj) ?? []) {
      const parent = path.dirname(f.dir);
      if (path.basename(f.dir) !== 'skills' || path.basename(parent) !== '.cursor' || parent === at) continue;
      out.items.push(...skillItems(f.dir, { ...ctx, project: path.dirname(parent) }));
    }
  }
  // 0.1.0 only knew servers and project rules. See drift.js.
  for (const it of out.items) {
    const known = it.scope === 'project' && it.kind === 'instructions' || it.kind === 'mcp-server' && !it.details.plugin;
    if (!known) it.track = 'cursor';
  }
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

function addServers(out, file, ctx) {
  const cfg = load(out, file, ctx);
  if (cfg) out.items.push(...mcpServerItems(cfg.mcpServers, { ...ctx, source: file }));
}

/** cwd: the folder these hooks run in, which their script paths start from. */
function addHooks(out, file, ctx, cwd) {
  const cfg = load(out, file, ctx);
  if (cfg) out.items.push(...hookItems(cfg.hooks, { ...ctx, source: file, home: out.home, cwd }));
}

/** Commands a repository runs each time Cursor makes a worktree of it. */
function addWorktreeSetup(out, file, ctx, dir) {
  const cfg = load(out, file, ctx);
  if (!cfg) return;
  const hooks = Object.fromEntries(['setup-worktree', 'setup-worktree-unix', 'setup-worktree-windows'].filter((k) => cfg[k]).map((k) => [
    k, (typeof cfg[k] === 'string' ? [path.join(dir, cfg[k])] : strings(cfg[k])).map((command) => ({ command: typeof cfg[k] === 'string' ? `"${command}"` : command })),
  ]));
  out.items.push(...hookItems(hooks, { ...ctx, source: file, home: out.home }));
}

function addFolders(out, dir, ctx) {
  out.items.push(...skillItems(path.join(dir, 'skills'), ctx));
  out.items.push(...markdownItems(path.join(dir, 'agents'), 'subagent', ctx));
  out.items.push(...markdownItems(path.join(dir, 'commands'), 'command', ctx));
}

function addPermissions(out, file, ctx) {
  const cfg = load(out, file, ctx);
  if (cfg) out.settings.push({ ...ctx, source: file, data: { terminal: strings(cfg.terminalAllowlist), mcp: strings(cfg.mcpAllowlist) } });
}

/** Settings of cursor-agent, the command line version. */
function addCli(out, file, ctx) {
  const cfg = load(out, file, ctx);
  if (!cfg) return;
  const allow = strings(object(cfg.permissions).allow);
  const inner = (tool) => allow.map((r) => r.match(new RegExp(`^${tool}\\((.*)\\)$`, 's'))?.[1]).filter((x) => x != null);
  // A project file can only hold permissions.
  out.settings.push({ ...ctx, source: file, data: { terminal: inner('Shell'), mcp: inner('Mcp'), mode: ctx.scope === 'user' ? cfg.approvalMode : null } });
}

/** own: the person's own sandbox.json. Its "deny" wins over a project's "allow". */
function addSandbox(out, file, ctx, own = {}) {
  const cfg = load(out, file, ctx);
  if (!cfg) return {};
  const net = object(cfg.networkPolicy).default;
  const wide = strings(cfg.additionalReadwritePaths).filter((p) => {
    const full = p.replace(/^~(?=$|[\\/])/, () => out.home);
    return path.isAbsolute(full) && (out.home + path.sep).startsWith(path.resolve(full).replace(/[\\/]$/, '') + path.sep);
  });
  out.settings.push({ ...ctx, source: file, data: { sandbox: cfg.type, openNet: net === 'allow' && object(own.networkPolicy).default !== 'deny', wide } });
  return cfg;
}

/** plugins/local/<plugin>/, or plugins/cache/<marketplace>/<plugin>/<version>/. */
function addPlugins(out, base, ctx) {
  const local = path.join(base, 'local');
  for (const e of listDir(local)) {
    const root = path.join(local, e.name);
    if (isDir(root) && staysIn(local, root)) addPlugin(out, root, e.name, 'local', ctx);
  }
  const cache = path.join(base, 'cache');
  for (const market of listDir(cache)) {
    for (const e of listDir(path.join(cache, market.name))) {
      const dir = path.join(cache, market.name, e.name);
      // Older versions stay behind after an update.
      const versions = [dir, ...listDir(dir).map((v) => path.join(dir, v.name))].filter((d) => MANIFESTS.some((m) => exists(path.join(d, m))));
      const newest = versions.map((d) => [fs.statSync(d).mtimeMs, d]).sort((a, b) => b[0] - a[0])[0]?.[1];
      if (newest) addPlugin(out, newest, e.name, market.name, ctx);
    }
  }
}

/** Cursor skips a link that leaves the folder. */
function staysIn(dir, p) {
  try {
    return fs.realpathSync(p).startsWith(fs.realpathSync(dir) + path.sep);
  } catch {
    return false;
  }
}

function addPlugin(out, root, folder, market, ctx) {
  const manifestFile = MANIFESTS.map((f) => path.join(root, f)).find(exists);
  if (!manifestFile) return;
  const manifest = load(out, manifestFile, ctx) ?? {};
  const name = `${typeof manifest.name === 'string' ? manifest.name : folder}@${market}`;
  const details = { version: manifest.version ?? null, installPath: root };
  out.items.push(makeItem({ ...ctx, kind: 'plugin', name, source: manifestFile, hashInput: details, details }));
  const before = out.items.length;
  // The open plugin format, with plugin.json at the top, only has skills and servers.
  const full = manifestFile.includes('.cursor-plugin');
  addPluginContents(out, root, name, ctx, manifest, manifestFile, {
    dirs: true, cwd: true, replace: true, agentExt: MARKDOWN, full,
    commands: ['commands'], commandExt: /\.(mdc?|markdown|txt)$/, rules: ['rules'], ruleExt: MARKDOWN,
    hookFiles: ['hooks/hooks.json'], mcpFiles: ['mcp.json'],
    vars: { CURSOR_PLUGIN_ROOT: root },
  });
  for (const it of out.items.slice(before)) it.details.plugin = name;
}
