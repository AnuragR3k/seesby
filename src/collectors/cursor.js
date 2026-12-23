import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, isDir, listDir, exists } from '../util.js';
import { mcpServerItems, skillItems, markdownItems, instructionItems, hookItems, makeItem } from '../inventory.js';
import { above } from '../instructions.js';
import { addPluginContents } from './plugin.js';

const CLIENT = 'cursor';
const MARKDOWN = /\.(mdc?|markdown)$/;
const MANIFESTS = ['.cursor-plugin/plugin.json', '.claude-plugin/plugin.json', 'plugin.json'];
const PARTS = ['skills', 'agents', 'commands', 'rules', 'hooks', 'SKILL.md', '.mcp.json', 'mcp.json'];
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
export function collectCursor({ home, projects, folders, platform, cursorConfig }) {
  const out = { home, items: [], settings: [], sources: [], unreadable: [] };
  const dir = path.join(home, '.cursor');
  const user = { client: CLIENT, scope: 'user', project: null };

  addServers(out, path.join(dir, 'mcp.json'), user);
  addHooks(out, path.join(dir, 'hooks.json'), user, dir);
  addFolders(out, dir, user);
  addPlugins(out, path.join(dir, 'plugins'), user);
  // The command line version keeps these two in another folder if one is set.
  const configs = [...new Set([dir, cursorConfig || dir])];
  for (const d of configs) addPermissions(out, path.join(d, 'permissions.json'), user);
  addCli(out, path.join(configs.at(-1), 'cli-config.json'), user);
  out.items.push(...markdownItems(path.join(dir, 'rules'), 'instructions', user, 'rules/'));
  const own = addSandbox(out, path.join(dir, 'sandbox.json'), user);

  const managed = platform === 'win32' ? 'C:\\ProgramData\\Cursor' : platform === 'darwin' ? '/Library/Application Support/Cursor' : '/etc/cursor';
  addHooks(out, path.join(managed, 'hooks.json'), { ...user, scope: 'managed' }, managed);
  const team = path.join(dir, 'managed', 'active-team-hooks');
  addHooks(out, path.join(team, 'hooks.json'), { ...user, scope: 'managed' }, team, 'team/');

  // Started in a subfolder, Cursor uses the settings at the top of the repository.
  const roots = projects.map((p) => above(p, true).at(-1)).filter((p) => p && p !== home);
  for (const proj of new Set([...projects, ...roots])) {
    if (!isDir(proj)) continue;
    const ctx = { client: CLIENT, scope: 'project', project: proj };
    const at = path.join(proj, '.cursor');
    addServers(out, path.join(at, 'mcp.json'), ctx, switchedOff(dir, proj));
    addHooks(out, path.join(at, 'hooks.json'), ctx, proj);
    addWorktreeSetup(out, path.join(at, 'worktrees.json'), ctx, at);
    addFolders(out, at, ctx);
    addPermissions(out, path.join(at, 'permissions.json'), ctx);
    addCli(out, path.join(at, 'cli.json'), ctx);
    addSandbox(out, path.join(at, 'sandbox.json'), ctx, own);
    out.items.push(...instructionItems(proj, ['.cursorrules'], ctx));
    out.items.push(...markdownItems(path.join(at, 'rules'), 'instructions', ctx, 'rules/'));
    // Rules, skills and subagents also count in the .cursor folder of any folder
    // below the project, and rules in those above it.
    for (const { dir: d } of folders?.get(proj) ?? []) {
      const parent = path.dirname(d);
      if (path.basename(parent) !== '.cursor' || parent === at) continue;
      const near = { ...ctx, project: path.dirname(parent) };
      if (path.basename(d) === 'skills') out.items.push(...skillItems(d, near));
      if (path.basename(d) === 'agents') out.items.push(...markdownItems(d, 'subagent', near, '', MARKDOWN));
      if (path.basename(d) === 'rules') out.items.push(...markdownItems(d, 'instructions', near, 'rules/'));
    }
    for (const d of above(proj)) {
      if (d !== home) out.items.push(...markdownItems(path.join(d, '.cursor', 'rules'), 'instructions', { ...ctx, project: d }, 'rules/'));
    }
  }
  // 0.1.0 only knew servers and project rules. See drift.js.
  const own010 = new Set(projects);
  for (const it of out.items) {
    const known = it.kind === 'mcp-server' && !it.details.plugin && (!it.project || own010.has(it.project))
      || it.kind === 'instructions' && own010.has(it.project);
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

function addServers(out, file, ctx, off = []) {
  const cfg = load(out, file, ctx);
  if (!cfg) return;
  const servers = Object.entries(object(cfg.mcpServers)).map(([name, s]) => [name, off.includes(name) ? { ...object(s), disabled: true } : s]);
  out.items.push(...mcpServerItems(Object.fromEntries(servers), { ...ctx, source: file }));
}

/** Project servers switched off with "agent mcp disable". */
function switchedOff(dir, proj) {
  const folder = proj.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '');
  return strings(readJson(path.join(dir, 'projects', folder, 'mcp-disabled.json')));
}

/** cwd: the folder these hooks run in, which their script paths start from. */
function addHooks(out, file, ctx, cwd, prefix = '') {
  const cfg = load(out, file, ctx);
  if (cfg) out.items.push(...hookItems(cfg.hooks, { ...ctx, source: file, home: out.home, cwd }, prefix));
}

/** Commands a repository runs each time Cursor makes a worktree of it. */
function addWorktreeSetup(out, file, ctx, dir) {
  const cfg = load(out, file, ctx);
  if (!cfg) return;
  // One string is a script next to this file, or for "setup-worktree" also a command.
  const command = (s) => (exists(path.join(dir, s)) ? `"${path.join(dir, s)}"` : s);
  const hooks = Object.fromEntries(['setup-worktree', 'setup-worktree-unix', 'setup-worktree-windows'].filter((k) => cfg[k]).map((k) => [
    k, (typeof cfg[k] === 'string' ? [command(cfg[k])] : strings(cfg[k])).map((c) => ({ command: c })),
  ]));
  out.items.push(...hookItems(hooks, { ...ctx, source: file, home: out.home }));
}

function addFolders(out, dir, ctx) {
  out.items.push(...skillItems(path.join(dir, 'skills'), ctx));
  out.items.push(...markdownItems(path.join(dir, 'agents'), 'subagent', ctx, '', MARKDOWN));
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
  const inner = (tool) => allow.map((r) => r.match(new RegExp(`^\\s*${tool}\\s*\\((.*)\\)\\s*$`, 's'))?.[1]).filter((x) => x != null);
  const mine = ctx.scope === 'user'; // a project file can only hold permissions
  const box = object(cfg.sandbox);
  out.settings.push({ ...ctx, source: file, data: { terminal: inner('(?:Shell|Bash)'), mcp: inner('Mcp'), mode: mine ? cfg.approvalMode : null, openNet: mine && box.mode === 'enabled' && box.networkAccess === 'allow_all' ? 'sandbox.networkAccess is "allow_all"' : null } });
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
  // Cursor ignores a project that asks for no sandbox.
  out.settings.push({ ...ctx, source: file, data: { sandbox: ctx.scope === 'user' ? cfg.type : null, openNet: net === 'allow' && object(own.networkPolicy).default !== 'deny' ? 'networkPolicy.default is "allow"' : null, wide } });
  return cfg;
}

/** plugins/local/<plugin>/, or plugins/cache/<marketplace>/<plugin>/<version>/. */
function addPlugins(out, base, ctx) {
  const local = path.join(base, 'local');
  for (const e of listDir(local)) {
    const root = path.join(local, e.name);
    if (!e.name.startsWith('.') && isDir(root) && staysIn(local, root)) addPlugin(out, root, e.name, 'local', ctx);
  }
  const cache = path.join(base, 'cache');
  for (const market of listDir(cache)) {
    for (const e of listDir(path.join(cache, market.name))) {
      const dir = path.join(cache, market.name, e.name);
      // Older versions stay behind after an update.
      const versions = [dir, ...listDir(dir).map((v) => path.join(dir, v.name))].filter(isPlugin);
      const newest = versions.map((d) => [fs.statSync(d).mtimeMs, d]).sort((a, b) => b[0] - a[0])[0]?.[1];
      if (newest) addPlugin(out, newest, e.name, market.name, ctx);
    }
  }
}

/** A plugin works without a manifest: Cursor then goes by its folder names. */
const isPlugin = (dir) => [...MANIFESTS, ...PARTS].some((f) => exists(path.join(dir, f)));

/** Cursor skips a link that leaves the folder. */
function staysIn(dir, p) {
  try {
    return fs.realpathSync(p).startsWith(fs.realpathSync(dir) + path.sep);
  } catch {
    return false;
  }
}

function addPlugin(out, root, folder, market, ctx) {
  if (!isPlugin(root)) return;
  const manifestFile = MANIFESTS.map((f) => path.join(root, f)).find(exists) ?? root;
  const manifest = (manifestFile !== root && load(out, manifestFile, ctx)) || {};
  const name = `${typeof manifest.name === 'string' ? manifest.name : folder}@${market}`;
  const details = { version: manifest.version ?? null, installPath: root };
  out.items.push(makeItem({ ...ctx, kind: 'plugin', name, source: manifestFile, hashInput: details, details }));
  const before = out.items.length;
  addPluginContents(out, root, name, ctx, manifest, manifestFile, {
    dirs: true, cwd: true, manifestFirst: true, agentExt: MARKDOWN,
    commands: ['commands'], commandExt: /\.(mdc?|markdown|txt)$/, rules: ['rules'], ruleExt: MARKDOWN,
    hookFiles: ['hooks/hooks.json'], mcpFiles: ['.mcp.json', 'mcp.json'],
    vars: { CURSOR_PLUGIN_ROOT: root, CLAUDE_PLUGIN_ROOT: root },
  });
  for (const it of out.items.slice(before)) it.details.plugin = name;
}
