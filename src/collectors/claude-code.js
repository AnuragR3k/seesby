import path from 'node:path';
import { readJson, exists, isDir } from '../util.js';
import { mcpServerItems, skillItems, markdownItems, hookItems, makeItem } from '../inventory.js';

const CLIENT = 'claude-code';

/** Project folders Claude Code knows about, from ~/.claude.json. */
export function claudeProjects(home) {
  const cfg = readJson(path.join(home, '.claude.json'));
  return cfg && cfg.projects && typeof cfg.projects === 'object' ? Object.keys(cfg.projects) : [];
}

export function collectClaudeCode({ home, projects, platform }) {
  const out = { items: [], settings: [], sources: [], unreadable: [] };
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
  out.items.push(...hookItems(data.hooks, { client: CLIENT, scope, project, source: file }));
}

function addDirs(out, base, scope, project) {
  const ctx = { client: CLIENT, scope, project };
  out.items.push(...skillItems(path.join(base, 'skills'), ctx));
  out.items.push(...markdownItems(path.join(base, 'commands'), 'command', ctx));
  out.items.push(...markdownItems(path.join(base, 'agents'), 'subagent', ctx));
}

function addPlugins(out, claudeDir) {
  const file = path.join(claudeDir, 'plugins', 'installed_plugins.json');
  const data = readJson(file);
  if (data?.__parseError) out.unreadable.push({ client: CLIENT, scope: 'user', source: file });
  if (!data || data.__parseError) return;
  out.sources.push(file);
  const plugins = data.plugins ?? data;
  for (const [name, entries] of Object.entries(plugins)) {
    for (const e of Array.isArray(entries) ? entries : [entries]) {
      if (!e || typeof e !== 'object') continue;
      const details = { version: e.version ?? null, gitCommitSha: e.gitCommitSha ?? null, installPath: e.installPath ?? null };
      const scope = e.scope === 'project' || e.scope === 'local' ? e.scope : 'user';
      out.items.push(makeItem({
        client: CLIENT, scope, project: e.projectPath ?? null, kind: 'plugin', name, source: file,
        hashInput: details, details,
      }));
      // Skills and hooks shipped inside the plugin.
      if (e.installPath && isDir(e.installPath)) {
        const ctx = { client: CLIENT, scope, project: e.projectPath ?? null };
        for (const s of skillItems(path.join(e.installPath, 'skills'), ctx)) {
          s.name = `${name}/${s.name}`;
          s.id += `|${name}`;
          out.items.push(s);
        }
        const hooksFile = path.join(e.installPath, 'hooks', 'hooks.json');
        const hooks = readJson(hooksFile);
        if (hooks && !hooks.__parseError) {
          for (const h of hookItems(hooks.hooks ?? hooks, { ...ctx, source: hooksFile })) {
            h.name = `${name}/${h.name}`;
            h.id += `|${name}`;
            out.items.push(h);
          }
        }
      }
    }
  }
}
