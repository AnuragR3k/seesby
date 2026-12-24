import path from 'node:path';
import { readJson, exists, isDir, listDir } from '../util.js';
import { mcpServerItems, skillItems, markdownItems, instructionItems, hookItems, keepAll, makeItem } from '../inventory.js';
import { above, nearbyItems, linkedItems } from '../instructions.js';
import { addPluginContents } from './plugin.js';

const CLIENT = 'claude-code';
const HOPS = 4; // how deep Claude Code follows @path links
// Settings other than hooks that make Claude Code run a command.
const COMMANDS = ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport', 'gcpAuthRefresh', 'otelHeadersHelper', 'statusLine', 'subagentStatusLine', 'fileSuggestion', 'policyHelper'];
const FILES = ['CLAUDE.md', 'CLAUDE.local.md'];

/** Project folders Claude Code knows about, from ~/.claude.json. */
export function claudeProjects(home) {
  const cfg = readJson(path.join(home, '.claude.json'));
  return cfg && cfg.projects && typeof cfg.projects === 'object' ? Object.keys(cfg.projects) : [];
}

export function collectClaudeCode({ home, projects, platform, folders }) {
  const out = { home, items: [], settings: [], sources: [], unreadable: [] };
  const seen = (f) => { if (exists(f)) out.sources.push(f); return f; };

  // ~/.claude.json: user-scope servers and per-project "local" servers.
  const mainCfgPath = seen(path.join(home, '.claude.json'));
  const mainCfg = readJson(mainCfgPath);
  if (mainCfg?.__parseError) out.unreadable.push({ client: CLIENT, scope: 'user', source: mainCfgPath });
  else if (mainCfg) {
    out.items.push(...mcpServerItems(mainCfg.mcpServers, { client: CLIENT, scope: 'user', source: mainCfgPath }));
    for (const [proj, p] of Object.entries(mainCfg.projects ?? {})) {
      if (!p || typeof p !== 'object') continue;
      out.items.push(...mcpServerItems(p.mcpServers, { client: CLIENT, scope: 'local', project: proj, source: mainCfgPath }));
      const allow = Array.isArray(p.allowedTools) && p.allowedTools.length ? p.allowedTools : null;
      const off = Object.fromEntries(['disabledMcpServers', 'disabledMcpjsonServers'].filter((k) => Array.isArray(p[k]) && p[k].length).map((k) => [k, p[k]]));
      if (allow || Object.keys(off).length) {
        out.settings.push({ client: CLIENT, scope: 'local', project: proj, source: mainCfgPath, data: { ...(allow ? { permissions: { allow } } : {}), ...off } });
      }
    }
  }

  // User settings, skills, commands, subagents, plugins.
  const claudeDir = path.join(home, '.claude');
  addSettings(out, path.join(claudeDir, 'settings.json'), 'user', null);
  addSettings(out, path.join(claudeDir, 'settings.local.json'), 'user', null);
  addDirs(out, claudeDir, 'user', null);
  out.items.push(...instructionItems(claudeDir, ['CLAUDE.md'], { client: CLIENT, scope: 'user' }));
  addPlugins(out, claudeDir);

  // Managed (admin) settings.
  const managed = platform === 'darwin'
    ? '/Library/Application Support/ClaudeCode/managed-settings.json'
    : platform === 'win32'
      ? 'C:\\ProgramData\\ClaudeCode\\managed-settings.json'
      : '/etc/claude-code/managed-settings.json';
  addSettings(out, managed, 'managed', null);

  // Project files.
  for (const proj of projects) {
    if (!isDir(proj)) continue;
    const mcpJson = path.join(proj, '.mcp.json');
    const cfg = readJson(mcpJson);
    if (cfg) {
      seen(mcpJson);
      if (cfg.__parseError) out.unreadable.push({ client: CLIENT, scope: 'project', project: proj, source: mcpJson });
      else {
        out.items.push(...mcpServerItems(cfg.mcpServers, { client: CLIENT, scope: 'project', project: proj, source: mcpJson }));
      }
    }
    addSettings(out, path.join(proj, '.claude', 'settings.json'), 'project', proj);
    addSettings(out, path.join(proj, '.claude', 'settings.local.json'), 'local', proj);
    addDirs(out, path.join(proj, '.claude'), 'project', proj);
    out.items.push(...instructionItems(proj, [...FILES, '.claude/CLAUDE.md'], { client: CLIENT, scope: 'project', project: proj }));
    out.items.push(...nearbyItems(proj, FILES, CLIENT, folders));
  }
  // It also reads .mcp.json in every folder above the one it is started in.
  const more = new Set([home, ...projects.flatMap((p) => above(p, false))]);
  for (const dir of more) {
    if (projects.includes(dir)) continue;
    const file = path.join(dir, '.mcp.json');
    const cfg = readJson(file);
    if (!cfg) continue;
    seen(file);
    if (cfg.__parseError) out.unreadable.push({ client: CLIENT, scope: 'project', project: dir, source: file });
    else out.items.push(...mcpServerItems(cfg.mcpServers, { client: CLIENT, scope: 'project', project: dir, source: file }).map((i) => ({ ...i, track: 'mcp-above' })));
  }
  // A plugin may name one server in two files. Which one runs is not certain, so both count.
  const isPluginServer = (i) => i.kind === 'mcp-server' && i.details.pluginRoot;
  const servers = keepAll(out.items.filter(isPluginServer), (f) => path.basename(f)).map((i) => (i.name.endsWith(i.details.called) ? i : { ...i, track: 'mcp-above' }));
  out.items = [...out.items.filter((i) => !isPluginServer(i)), ...servers];
  out.items.push(...linkedItems(out.items.filter((i) => i.kind === 'instructions'), { home, hops: HOPS }));
  return out;
}

function addSettings(out, file, scope, project) {
  const data = readJson(file);
  if (!data) return;
  out.sources.push(file);
  if (data.__parseError) {
    out.unreadable.push({ client: CLIENT, scope, project, source: file });
    return;
  }
  out.settings.push({ client: CLIENT, scope, project, source: file, data });
  const ctx = { client: CLIENT, scope, project, source: file, home: out.home };
  out.items.push(...hookItems(data.hooks, ctx));
  for (const key of COMMANDS) {
    const command = typeof data[key] === 'string' ? data[key] : data[key]?.command ?? data[key]?.path;
    if (typeof command === 'string' && command.trim()) out.items.push(...hookItems({ [key]: [{ command }] }, ctx).map((i) => ({ ...i, track: 'command-settings' })));
  }
}

function addDirs(out, base, scope, project) {
  const ctx = { client: CLIENT, scope, project };
  out.items.push(...skillItems(path.join(base, 'skills'), ctx));
  out.items.push(...markdownItems(path.join(base, 'commands'), 'command', ctx));
  out.items.push(...markdownItems(path.join(base, 'agents'), 'subagent', ctx));
  out.items.push(...markdownItems(path.join(base, 'rules'), 'instructions', ctx, 'rules/'));
}

function addPlugins(out, claudeDir) {
  const base = path.join(claudeDir, 'plugins');

  // Plugins installed from a marketplace.
  const file = path.join(base, 'installed_plugins.json');
  const data = readJson(file);
  if (data?.__parseError) out.unreadable.push({ client: CLIENT, scope: 'user', source: file });
  else if (data) {
    out.sources.push(file);
    for (const [name, entries] of Object.entries(data.plugins ?? data)) {
      for (const e of Array.isArray(entries) ? entries : [entries]) {
        if (!e || typeof e !== 'object') continue;
        const details = { version: e.version ?? null, gitCommitSha: e.gitCommitSha ?? null, installPath: e.installPath ?? null };
        const scope = e.scope === 'project' || e.scope === 'local' ? e.scope : 'user';
        const ctx = { client: CLIENT, scope, project: e.projectPath ?? null };
        out.items.push(makeItem({ ...ctx, kind: 'plugin', name, source: file, hashInput: details, details }));
        if (e.installPath && isDir(e.installPath)) addContents(out, path.resolve(e.installPath), name, ctx);
      }
    }
  }

  // Plugins synced from the user's Claude account: synced/<account>/<plugin>/.
  const synced = path.join(base, 'synced');
  for (const account of listDir(synced)) {
    if (!account.isDirectory()) continue;
    for (const e of listDir(path.join(synced, account.name))) {
      if (!e.isDirectory()) continue;
      const root = path.join(synced, account.name, e.name);
      const manifestFile = path.join(root, '.claude-plugin', 'plugin.json');
      if (!exists(manifestFile)) continue;
      const manifest = readJson(manifestFile);
      const ctx = { client: CLIENT, scope: 'user', project: null };
      if (manifest?.__parseError) out.unreadable.push({ ...ctx, source: manifestFile });
      else out.sources.push(manifestFile);
      const name = `${typeof manifest?.name === 'string' ? manifest.name : e.name}@synced`;
      const details = { version: manifest?.version ?? null, installPath: root };
      out.items.push(makeItem({ ...ctx, kind: 'plugin', name, source: manifestFile, hashInput: details, details }));
      addContents(out, root, name, ctx);
    }
  }
}

const LAYOUT = { hookFiles: ['hooks/hooks.json'], mcpFiles: ['.mcp.json'] };

function addContents(out, root, name, ctx) {
  const file = path.join(root, '.claude-plugin', 'plugin.json');
  addPluginContents(out, root, name, ctx, readJson(file), file, LAYOUT);
}
