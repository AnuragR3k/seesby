import path from 'node:path';
import { readJson, isDir } from '../util.js';
import { readToml } from '../toml.js';
import { mcpServerItems, skillItems, instructionItems, hookItems, makeItem } from '../inventory.js';
import { nearbyItems } from '../instructions.js';

const CLIENT = 'codex';
const FILES = ['AGENTS.md', 'AGENTS.override.md'];

/** Project folders Codex knows about, from [projects."<path>"] tables. */
export function codexProjects(home, codexHome) {
  const cfg = readToml(path.join(codexHome ?? path.join(home, '.codex'), 'config.toml'));
  return cfg && cfg.projects && typeof cfg.projects === 'object' ? Object.keys(cfg.projects) : [];
}

export function collectCodex({ home, projects, codexHome, folders }) {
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
  out.items.push(...instructionItems(dir, FILES, { client: CLIENT, scope: 'user' }));

  // Other file names the user told Codex to read.
  const names = readToml(path.join(dir, 'config.toml'))?.project_doc_fallback_filenames;
  const extra = (Array.isArray(names) ? names : []).filter((n) => typeof n === 'string' && n && !/[\\/]/.test(n) && !FILES.includes(n));

  for (const proj of projects) {
    if (!isDir(proj)) continue;
    const ctx = { client: CLIENT, scope: 'project', project: proj };
    addConfig(out, path.join(proj, '.codex', 'config.toml'), 'project', proj);
    out.items.push(...skillItems(path.join(proj, '.codex', 'skills'), { client: CLIENT, scope: 'project', project: proj }));
    out.items.push(...instructionItems(proj, FILES, ctx), ...instructionItems(proj, extra, { ...ctx, found: 'fallback' }));
    out.items.push(...nearbyItems(proj, [...FILES, ...extra], CLIENT, folders, { onlyRepo: true }));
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
