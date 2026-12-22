import path from 'node:path';
import { sha256, stableStringify, hashDir, readText, listDir, isDir } from './util.js';

/**
 * Inventory item shape:
 * { id, client, scope, project, kind, name, source, hash, details }
 *  - kind: mcp-server | skill | command | subagent | plugin | hook
 *  - scope: user | project | local | managed
 *  - details: kind-specific fields used by rules (never shown raw)
 */
export function makeItem({ client, scope, project = null, kind, name, source, hashInput, details = {} }) {
  const id = [client, scope, project ?? '-', kind, name].join('|');
  const hash = typeof hashInput === 'string' && /^[0-9a-f]{64}$/.test(hashInput)
    ? hashInput
    : sha256(stableStringify(hashInput ?? details));
  return { id, client, scope, project, kind, name, source, hash, details };
}

/**
 * Convert an MCP server map ({ name: { command, args, env, url, type, headers } })
 * into items. Works for Claude Code, Claude Desktop, Cursor, VS Code, Windsurf.
 */
export function mcpServerItems(servers, ctx) {
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return [];
  return Object.entries(servers).map(([name, cfg]) => {
    cfg = cfg && typeof cfg === 'object' ? cfg : {};
    const url = cfg.url ?? cfg.serverUrl ?? cfg.httpUrl ?? null;
    const transport = cfg.type ?? cfg.transport ?? (url ? 'http' : 'stdio');
    const details = {
      transport,
      command: typeof cfg.command === 'string' ? cfg.command : null,
      args: Array.isArray(cfg.args) ? cfg.args.map(String) : [],
      url: typeof url === 'string' ? url : null,
      env: plainMap(cfg.env),
      headers: plainMap(cfg.headers ?? cfg.http_headers),
      envVars: Array.isArray(cfg.env_vars) ? cfg.env_vars.map(String) : [],
      disabled: cfg.disabled === true || cfg.enabled === false,
    };
    return makeItem({ ...ctx, kind: 'mcp-server', name, hashInput: details, details });
  });
}

function plainMap(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return {};
  const out = {};
  for (const [k, v] of Object.entries(m)) out[k] = String(v);
  return out;
}

/** Skills live in <dir>/<name>/SKILL.md. */
export function skillItems(dir, ctx, prefix = '', depth = 0) {
  const items = [];
  for (const e of listDir(dir)) {
    const full = path.join(dir, e.name);
    if (e.name === '.trash' || !isDir(full)) continue; // .trash holds deleted skills
    const skillFile = path.join(full, 'SKILL.md');
    const text = readText(skillFile);
    if (text == null) {
      // Container folders (e.g. synced/) may hold skills one level down.
      if (depth < 3) items.push(...skillItems(full, ctx, prefix + e.name + '/', depth + 1));
      continue;
    }
    items.push(makeItem({
      ...ctx, kind: 'skill', name: prefix + e.name, source: skillFile,
      hashInput: hashDir(full), details: { dir: full, text: text.slice(0, 200_000) },
    }));
  }
  return items;
}

/** Markdown-file entries such as slash commands or subagents. */
export function markdownItems(dir, kind, ctx, namePrefix = '') {
  const items = [];
  const walk = (d, prefix) => {
    for (const e of listDir(d)) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full, prefix + e.name + ':');
      else if (e.name.endsWith('.md')) {
        const text = readText(full) ?? '';
        items.push(makeItem({
          ...ctx, kind, name: prefix + e.name.replace(/\.md$/, ''), source: full,
          hashInput: sha256(text), details: { text: text.slice(0, 200_000) },
        }));
      }
    }
  };
  walk(dir, namePrefix);
  return items;
}

/** Hooks: Claude Code / Codex style { Event: [{ matcher, hooks: [{ type, command }] }] }. */
export function hookItems(hooks, ctx, namePrefix = '') {
  const items = [];
  if (!hooks || typeof hooks !== 'object') return items;
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) continue;
    groups.forEach((g, gi) => {
      const list = Array.isArray(g?.hooks) ? g.hooks : [g];
      list.forEach((h, hi) => {
        if (!h || typeof h !== 'object') return;
        const command = typeof h.command === 'string' ? h.command : null;
        const details = { event, matcher: g?.matcher ?? null, type: h.type ?? 'command', command, url: h.url ?? null };
        items.push(makeItem({ ...ctx, kind: 'hook', name: `${namePrefix}${event}#${gi}.${hi}`, hashInput: details, details }));
      });
    });
  }
  return items;
}
