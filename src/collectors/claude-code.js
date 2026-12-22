import path from 'node:path';
import { readJson, exists, isDir, listDir } from '../util.js';
import { mcpServerItems, skillItems, markdownItems, instructionItems, hookItems, makeItem } from '../inventory.js';

const CLIENT = 'claude-code';

/** Project folders Claude Code knows about, from ~/.claude.json. */
export function claudeProjects(home) {
  const cfg = readJson(path.join(home, '.claude.json'));
  return cfg && cfg.projects && typeof cfg.projects === 'object' ? Object.keys(cfg.projects) : [];
}

export function collectClaudeCode({ home, projects, platform }) {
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
      if (Array.isArray(p.allowedTools) && p.allowedTools.length) {
        out.settings.push({
          client: CLIENT, scope: 'local', project: proj, source: mainCfgPath,
          data: { permissions: { allow: p.allowedTools } },
        });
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
    out.items.push(...instructionItems(proj, ['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md'], { client: CLIENT, scope: 'project', project: proj }));
  }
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
  out.items.push(...hookItems(data.hooks, { client: CLIENT, scope, project, source: file, home: out.home }));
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
        if (e.installPath && isDir(e.installPath)) addPluginContents(out, e.installPath, name, ctx);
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
      addPluginContents(out, root, name, ctx);
    }
  }
}

/** Everything a plugin ships: skills, commands, subagents, hooks, MCP servers. */
function addPluginContents(out, root, plugin, ctx) {
  const prefix = `${plugin}/`;
  out.items.push(...skillItems(path.join(root, 'skills'), ctx, prefix));
  out.items.push(...markdownItems(path.join(root, 'commands'), 'command', ctx, prefix));
  out.items.push(...markdownItems(path.join(root, 'agents'), 'subagent', ctx, prefix));

  const manifestFile = path.join(root, '.claude-plugin', 'plugin.json');
  const manifest = readJson(manifestFile);
  const addHooks = (hooks, source) => out.items.push(...hookItems(hooks, { ...ctx, source, home: out.home, pluginRoot: root }, prefix));
  const addServers = (servers, source) => {
    const named = Object.fromEntries(Object.entries(servers ?? {}).map(([k, v]) => [prefix + k, v]));
    out.items.push(...mcpServerItems(named, { ...ctx, source }));
  };
  const load = (file, add) => {
    const cfg = readJson(file);
    if (!cfg) return;
    out.sources.push(file);
    if (cfg.__parseError) out.unreadable.push({ ...ctx, source: file });
    else add(cfg);
  };
  load(path.join(root, 'hooks', 'hooks.json'), (c) => addHooks(c.hooks ?? c, path.join(root, 'hooks', 'hooks.json')));
  load(path.join(root, '.mcp.json'), (c) => addServers(c.mcpServers ?? c, path.join(root, '.mcp.json')));

  // The manifest may also hold these inline, or point at another file.
  for (const [key, add] of [['hooks', addHooks], ['mcpServers', addServers]]) {
    const v = manifest?.[key];
    if (typeof v === 'string') load(path.join(root, v), (c) => add(c[key] ?? c, path.join(root, v)));
    else if (v && typeof v === 'object' && !Array.isArray(v)) add(v, manifestFile);
  }
}
