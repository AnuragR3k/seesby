import path from 'node:path';
import { readJson, isDir } from '../util.js';
import { mcpServerItems, instructionItems, markdownItems } from '../inventory.js';

/** User-level MCP config files for clients that keep a plain JSON server map. */
function userFiles(home, platform, env) {
  const appData = env.APPDATA ?? path.join(home, 'AppData', 'Roaming');
  const desktop = platform === 'darwin'
    ? path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
    : platform === 'win32'
      ? path.join(appData, 'Claude', 'claude_desktop_config.json')
      : path.join(env.XDG_CONFIG_HOME ?? path.join(home, '.config'), 'Claude', 'claude_desktop_config.json');
  const vscodeUser = platform === 'darwin'
    ? path.join(home, 'Library', 'Application Support', 'Code', 'User', 'mcp.json')
    : platform === 'win32'
      ? path.join(appData, 'Code', 'User', 'mcp.json')
      : path.join(env.XDG_CONFIG_HOME ?? path.join(home, '.config'), 'Code', 'User', 'mcp.json');
  return [
    { client: 'claude-desktop', file: desktop, key: 'mcpServers' },
    { client: 'cursor', file: path.join(home, '.cursor', 'mcp.json'), key: 'mcpServers' },
    { client: 'windsurf', file: path.join(home, '.codeium', 'windsurf', 'mcp_config.json'), key: 'mcpServers' },
    { client: 'vscode', file: vscodeUser, key: 'servers' },
  ];
}

function projectFiles(proj) {
  return [
    { client: 'cursor', file: path.join(proj, '.cursor', 'mcp.json'), key: 'mcpServers' },
    { client: 'vscode', file: path.join(proj, '.vscode', 'mcp.json'), key: 'servers' },
  ];
}

export function collectMcpJson({ home, projects, platform, env }) {
  const out = { items: [], settings: [], sources: [], unreadable: [] };
  const add = ({ client, file, key }, scope, project) => {
    const cfg = readJson(file);
    if (!cfg) return;
    out.sources.push(file);
    if (cfg.__parseError) {
      out.unreadable.push({ client, scope, project, source: file });
      return;
    }
    out.items.push(...mcpServerItems(cfg[key] ?? cfg.mcpServers, { client, scope, project, source: file }));
  };
  for (const f of userFiles(home, platform, env)) add(f, 'user', null);
  for (const proj of projects) {
    if (!isDir(proj)) continue;
    for (const f of projectFiles(proj)) add(f, 'project', proj);
    const cursor = { client: 'cursor', scope: 'project', project: proj };
    out.items.push(...instructionItems(proj, ['.cursorrules'], cursor));
    out.items.push(...markdownItems(path.join(proj, '.cursor', 'rules'), 'instructions', cursor, 'rules/'));
  }
  return out;
}
