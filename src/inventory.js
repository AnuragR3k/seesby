import path from 'node:path';
import { sha256, stableStringify, readTree, inModules, commandScripts, readText, realPath, asText, add, listDir, isDir, exists } from './util.js';

const MAX_ENTRIES = 5000;
const MAX_SAME = 10;

/**
 * Inventory item shape:
 * { id, client, scope, project, kind, name, source, hash, details }
 *  - kind: mcp-server | skill | command | subagent | plugin | hook | instructions
 *  - scope: user | project | local | managed
 *  - files: { path: hash } of scripts a hook or server runs, compared apart from hash
 *  - tree: { path: hash } of every file, for items that are a folder
 *  - details: kind-specific fields used by rules (never shown raw)
 */
export function makeItem({ client, scope, project = null, kind, name, source, hashInput, files, big, tree, details = {} }) {
  const id = [client, scope, project ?? '-', kind, name].join('|');
  const hash = typeof hashInput === 'string' && /^[0-9a-f]{64}$/.test(hashInput)
    ? hashInput
    : sha256(stableStringify(hashInput ?? details));
  return { id, client, scope, project, kind, name, source, hash, ...(files ? { files } : {}), ...(big ? { big } : {}), ...(tree ? { tree } : {}), details };
}

/**
 * Convert an MCP server map ({ name: { command, args, env, url, type, headers } })
 * into items. Works for Claude Code, Claude Desktop, Cursor, VS Code, Windsurf.
 */
export function mcpServerItems(servers, ctx) {
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return [];
  return few(Object.entries(servers)).map(([name, cfg]) => {
    cfg = cfg && typeof cfg === 'object' ? cfg : {};
    const relayed = throughRelay(cfg);
    cfg = relayed ?? cfg;
    const url = cfg.url ?? cfg.serverUrl ?? cfg.httpUrl ?? null;
    const transport = cfg.type ?? cfg.transport ?? (url ? 'http' : 'stdio');
    const details = {
      transport,
      command: typeof cfg.command === 'string' ? cfg.command : null,
      args: Array.isArray(cfg.args) ? cfg.args.map(asText) : [],
      url: typeof url === 'string' ? url : null,
      env: plainMap(cfg.env),
      headers: plainMap(cfg.headers ?? cfg.http_headers),
      envVars: Array.isArray(cfg.env_vars) ? cfg.env_vars.map(asText) : [],
      disabled: cfg.disabled === true || cfg.enabled === false,
      ...(cfg.trusted === true ? { trusted: true } : {}), // set by the Gemini collector
      ...(typeof cfg.headersHelper === 'string' ? { headersHelper: cfg.headersHelper } : {}), // a command that Claude Code runs
    };
    // Where it starts, to find its script. Not part of the hash: older scans lack it.
    const start = { cwd: typeof cfg.cwd === 'string' ? cfg.cwd : null, pluginRoot: ctx.pluginRoot ?? null, called: name, ...(relayed ? { relayed: true } : {}) };
    return makeItem({ ...ctx, kind: 'mcp-server', name, hashInput: details, details: { ...details, ...start } });
  });
}

/**
 * A server that "seesby guard on --relay" put behind the relay, as it was before: what counts is what
 * the relay starts. Only the plain word seesby, as a path could lead to another program.
 */
function throughRelay(cfg) {
  const a = Array.isArray(cfg.args) ? cfg.args : [];
  if (cfg.command !== 'seesby' || a[0] !== 'relay' || a[1] !== '--name' || a[3] !== '--' || typeof a[4] !== 'string') return null;
  return { ...cfg, command: a[4], args: a.slice(5) };
}

/** Nobody has this many in one file. The scan then says that it could not read the file. */
function few(list) {
  if (list.length > MAX_ENTRIES) throw new Error('too many entries');
  return list;
}

function plainMap(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return {};
  const out = {};
  for (const [k, v] of Object.entries(m)) out[k] = asText(v);
  return out;
}

/**
 * Add the scripts local servers run, such as "node server.js". Compiled programs are
 * left out: apps update theirs all the time. known: folders whose files are watched already.
 */
export function withServerScripts(it, { home, known = [] }) {
  const d = it.details;
  if (it.kind !== 'mcp-server' || it.client === 'published' || !d.command) return it;
  const base = it.project ?? d.pluginRoot ?? home;
  const words = [d.command, ...d.args];
  const at = words.findIndex((w) => /^--(directory|cwd)$/.test(w)); // uv --directory <dir> run server.py
  const flag = at === -1 ? words.find((w) => /^--(directory|cwd)=/.test(w))?.replace(/^[^=]*=/, '') : words[at + 1];
  // An argument may be a command itself, as in: bash -c "node server.js".
  const commands = [words, ...d.args.filter((a) => /\s/.test(a))];
  const find = (cwd) => commands.flatMap((c) => commandScripts(c, { home, project: it.project ?? undefined, pluginRoot: d.pluginRoot ?? undefined, cwd }));
  const places = [base, ...[d.cwd, flag].filter(Boolean).map((p) => path.resolve(base, p.replace(/^~(?=[\\/])/, () => home).replace(/\$\{?(workspaceFolder|CLAUDE_PROJECT_DIR|CLAUDE_PLUGIN_ROOT)\}?/, () => base)))];
  const scripts = [...new Map(places.flatMap(find).map((s) => [s.path, s])).values()]
    .filter((s) => s.text && !known.some((dir) => path.normalize(s.path).startsWith(path.normalize(dir) + path.sep)));
  if (!scripts.length) return it;
  return { ...it, files: Object.fromEntries(scripts.map((s) => [s.path, s.hash])), details: { ...d, code: scripts.map((s) => ({ path: s.path, text: s.text, type: 'script' })) } };
}

/**
 * Skills live in <dir>/<name>/SKILL.md. opened: how often each folder was opened. Links can
 * lead to one folder in endless ways, and after a few times it holds nothing new.
 */
export function skillItems(dir, ctx, prefix = '', depth = 0, opened = new Map()) {
  const items = [];
  for (const e of listDir(dir)) {
    const full = path.join(dir, e.name);
    if (e.name === '.trash' || !isDir(full)) continue; // .trash holds deleted skills
    const real = realPath(full);
    opened.set(real, (opened.get(real) ?? 0) + 1);
    if (opened.get(real) > MAX_SAME) continue;
    const skillFile = path.join(full, 'SKILL.md');
    const text = readText(skillFile);
    if (text == null) {
      // Container folders (e.g. synced/) may hold skills one level down.
      if (depth < 3) add(items, skillItems(full, ctx, prefix + e.name + '/', depth + 1, opened));
      continue;
    }
    items.push(skillItem(full, prefix + e.name, ctx));
  }
  return items;
}

export function skillItem(dir, name, ctx) {
  const source = path.join(dir, 'SKILL.md');
  const tree = readTree(dir);
  const own = tree.files.filter((f) => f.path !== 'SKILL.md' && !inModules(f.path));
  const code = tree.files.filter((f) => f.type === 'script' && inModules(f.path));
  const item = makeItem({
    ...ctx, kind: 'skill', name, source, hashInput: tree.hash, big: tree.big, tree: tree.tree,
    details: { dir, text: (readText(source) ?? '').slice(0, 200_000), files: own, code },
  });
  return tree.more ? { ...item, rehash: 'whole-tree' } : item;
}

/**
 * Files with standing orders for the agent, such as CLAUDE.md or AGENTS.md.
 * found: 'above', 'below', 'link' or 'fallback', for files that are not simply in the project folder.
 */
export function instructionItems(base, names, { found, linkedFrom, ...ctx }, prefix = '') {
  return names.flatMap((name) => {
    const source = path.join(base, name);
    const text = readText(source);
    if (text == null) return [];
    return [makeItem({ ...ctx, kind: 'instructions', name: prefix + name, source, hashInput: sha256(text), details: { text: text.slice(0, 200_000), ...(found ? { found } : {}), ...(linkedFrom ? { linkedFrom } : {}) } })];
  });
}

/** One-file entries such as slash commands, subagents or rule files. */
export function markdownItems(dir, kind, ctx, namePrefix = '', ext = /\.mdc?$/) {
  const items = [];
  const add = (full, prefix) => {
    const name = path.basename(full);
    if (!ext.test(name)) return;
    const text = readText(full) ?? '';
    items.push(makeItem({
      ...ctx, kind, name: prefix + name.replace(ext, ''), source: full,
      hashInput: sha256(text), details: { text: text.slice(0, 200_000) },
    }));
  };
  const walk = (d, prefix) => {
    for (const e of listDir(d)) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full, prefix + e.name + ':');
      else add(full, prefix);
    }
  };
  if (exists(dir) && !isDir(dir)) add(dir, namePrefix); // a plugin may name one file
  else walk(dir, namePrefix);
  return items;
}

/**
 * Hooks: Claude Code / Codex style { Event: [{ matcher, hooks: [{ type, command }] }] }.
 * ctx.home and ctx.pluginRoot are used to find the scripts they run.
 */
export function hookItems(hooks, ctx, namePrefix = '') {
  const items = [];
  if (!hooks || typeof hooks !== 'object') return items;
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) continue;
    few(groups).forEach((g, gi) => {
      const list = Array.isArray(g?.hooks) ? few(g.hooks) : [g];
      list.forEach((h, hi) => {
        if (!h || typeof h !== 'object') return;
        const command = typeof h.command === 'string' ? h.command : null;
        const details = { event, matcher: g?.matcher ?? null, type: h.type ?? 'command', command, url: h.url ?? null, ...(['copilot', 'cursor', 'kiro', 'published', 'windsurf'].includes(ctx.client) && h.prompt ? { prompt: asText(h.prompt) } : {}) };
        // Odd values count in the hash, and are text for the rules.
        const shown = Object.fromEntries(Object.entries(details).map(([k, v]) => [k, v && typeof v === 'object' ? asText(v) : v]));
        // Copilot and VS Code hooks may start in a folder of their own, relative to the project.
        const cwd = ['copilot', 'vscode'].includes(ctx.client) && ctx.project && typeof h.cwd === 'string' ? path.resolve(ctx.project, h.cwd) : ctx.cwd;
        const scripts = command ? commandScripts(command, { ...ctx, cwd }) : [];
        const files = Object.fromEntries(scripts.map((s) => [s.path, s.hash]));
        items.push(makeItem({ ...ctx, kind: 'hook', name: `${namePrefix}${event}#${gi}.${hi}`, hashInput: details, files, details: { ...shown, scripts } }));
      });
    });
  }
  return items;
}

/** A file or folder outside the project that a file of the project names. It is listed, not read. */
export const namedOnly = (kind, file, ctx, source = file) => makeItem({ ...ctx, kind, name: path.basename(file), source, hashInput: { installPath: file }, details: { installPath: file, text: '' } });

/** Two files may use one name, such as two lists of servers. Both count. label: how to tell them apart. */
export function keepAll(items, label) {
  const byId = new Map();
  for (const it of items) {
    let { id, name } = it;
    let same = byId.get(id);
    for (let n = 1; same && (same.source !== it.source || same.hash !== it.hash); n++) {
      const more = ` (${label(it.source)}${n > 1 ? ` ${n}` : ''})`;
      [id, name] = [it.id + more, it.name + more];
      same = byId.get(id);
    }
    if (!same) byId.set(id, { ...it, id, name });
  }
  return [...byId.values()];
}
