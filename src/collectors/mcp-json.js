import path from 'node:path';
import { readJson } from '../util.js';
import { mcpServerItems } from '../inventory.js';

/** User-level MCP config files for clients that keep a plain JSON server map. */
function userFiles(home, platform, env) {
  const appData = env.APPDATA ?? path.join(home, 'AppData', 'Roaming');
  const desktop = platform === 'darwin'
    ? path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')
    : platform === 'win32'
      ? path.join(appData, 'Claude', 'claude_desktop_config.json')
      : path.join(env.XDG_CONFIG_HOME ?? path.join(home, '.config'), 'Claude', 'claude_desktop_config.json');
  return [
    { client: 'claude-desktop', file: desktop, key: 'mcpServers' },
    { client: 'windsurf', file: path.join(home, '.codeium', 'windsurf', 'mcp_config.json'), key: 'mcpServers' },
  ];
}

export function collectMcpJson({ home, platform, env }) {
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
  return out;
}
