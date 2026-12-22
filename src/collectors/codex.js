import path from 'node:path';
import { readText, readJson, isDir } from '../util.js';
import { parseToml } from '../toml.js';
import { mcpServerItems, skillItems, instructionItems, hookItems, makeItem } from '../inventory.js';

const CLIENT = 'codex';

function readToml(file) {
  const text = readText(file);
  if (text == null) return null;
  try {
    return parseToml(text);
  } catch {
    return { __parseError: true };
  }
}

/** Project folders Codex knows about, from [projects."<path>"] tables. */
export function codexProjects(home, codexHome) {
  const cfg = readToml(path.join(codexHome ?? path.join(home, '.codex'), 'config.toml'));
  return cfg && cfg.projects && typeof cfg.projects === 'object' ? Object.keys(cfg.projects) : [];
}

export function collectCodex({ home, projects, codexHome }) {
  const out = { items: [], settings: [], sources: [], unreadable: [] };
  const dir = codexHome ?? path.join(home, '.codex');

  addConfig(out, path.join(dir, 'config.toml'), 'user', null);

  const hooksFile = path.join(dir, 'hooks.json');
  const hooks = readJson(hooksFile);
  if (hooks?.__parseError) out.unreadable.push({ client: CLIENT, scope: 'user', source: hooksFile });
  else if (hooks) {
    out.sources.push(hooksFile);
    out.items.push(...hookItems(hooks.hooks ?? hooks, { client: CLIENT, scope: 'user', source: hooksFile, home }));
  }
  out.items.push(...skillItems(path.join(dir, 'skills'), { client: CLIENT, scope: 'user' }));
  out.items.push(...instructionItems(dir, ['AGENTS.md', 'AGENTS.override.md'], { client: CLIENT, scope: 'user' }));

  for (const proj of projects) {
    if (!isDir(proj)) continue;
    addConfig(out, path.join(proj, '.codex', 'config.toml'), 'project', proj);
    out.items.push(...skillItems(path.join(proj, '.codex', 'skills'), { client: CLIENT, scope: 'project', project: proj }));
    out.items.push(...instructionItems(proj, ['AGENTS.md', 'AGENTS.override.md'], { client: CLIENT, scope: 'project', project: proj }));
  }
  return out;
}

function addConfig(out, file, scope, project) {
  const cfg = readToml(file);
  if (!cfg) return;
  out.sources.push(file);
  if (cfg.__parseError) {
    out.unreadable.push({ client: CLIENT, scope, project, source: file });
    return;
  }

  out.items.push(...mcpServerItems(cfg.mcp_servers, { client: CLIENT, scope, project, source: file }));

  for (const [name, p] of Object.entries(cfg.plugins ?? {})) {
    const details = { enabled: p?.enabled !== false };
    out.items.push(makeItem({ client: CLIENT, scope, project, kind: 'plugin', name, source: file, hashInput: details, details }));
  }

  const data = {
    approval_policy: cfg.approval_policy ?? null,
    sandbox_mode: cfg.sandbox_mode ?? null,
    sandbox_workspace_write: cfg.sandbox_workspace_write ?? null,
    profiles: {},
    projects: {},
    endpoints: {},
  };
  if (typeof cfg.openai_base_url === 'string') data.endpoints.openai_base_url = cfg.openai_base_url;
  for (const [name, p] of Object.entries(cfg.model_providers ?? {})) {
    if (typeof p?.base_url === 'string') data.endpoints[`model_providers.${name}.base_url`] = p.base_url;
  }
  for (const [name, p] of Object.entries(cfg.profiles ?? {})) {
    data.profiles[name] = { approval_policy: p?.approval_policy ?? null, sandbox_mode: p?.sandbox_mode ?? null };
  }
  for (const [name, p] of Object.entries(cfg.projects ?? {})) {
    data.projects[name] = { trust_level: p?.trust_level ?? null };
  }
  out.settings.push({ client: CLIENT, scope, project, source: file, data });
}
