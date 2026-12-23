import path from 'node:path';
import { readJson, readText, isDir, exists, sha256 } from '../util.js';
import { makeItem, mcpServerItems, skillItems, skillItem, markdownItems, hookItems } from '../inventory.js';

const list = (v) => (Array.isArray(v) ? v : Array.isArray(v?.paths) ? v.paths : [v]).filter((x) => typeof x === 'string');

/** A path a manifest names, or null when it points outside the plugin. */
export function inside(root, rel, p = path) {
  const [base, full] = [p.resolve(root), p.resolve(root, rel)]; // on Windows this adds the drive
  return full === base || full.startsWith(base + p.sep) ? full : null;
}

/** Fill in ${NAME} from vars in the strings of a server config; leave the rest. */
export function expand(v, vars) {
  if (typeof v === 'string') return v.replace(/\$\{([^}]*)\}/g, (m, k) => (Object.hasOwn(vars, k) ? vars[k] : m));
  if (Array.isArray(v)) return v.map((x) => expand(x, vars));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, expand(x, vars)]));
  return v;
}

/**
 * Everything a plugin ships: skills, commands, subagents, hooks, MCP servers.
 * layout: { hookFiles, mcpFiles, dirs: also follow folder names in the manifest,
 * manifestFirst: a hook entry in the manifest replaces the usual file, and a server
 * entry wins over one of the same name in the usual files,
 * both: folder names in the manifest add to the usual ones instead of replacing them,
 * agents, commands, rules: usual folders, agentExt, commandExt, ruleExt, vars, mapHooks, mapServer, cwd }
 */
export function addPluginContents(out, root, plugin, ctx, manifest, manifestFile, layout) {
  const prefix = `${plugin}/`;
  const dirs = (key, fallback) => (layout.dirs && manifest?.[key] ? [...new Set([...(layout.both && !manifest[key].exclusive ? fallback : []), ...list(manifest[key])])] : fallback).map((d) => inside(root, d)).filter(Boolean);

  const skills = dirs('skills', ['skills']);
  for (const d of skills) out.items.push(...skillItems(d, ctx, prefix));
  if (layout.dirs && !skills.some(isDir) && exists(path.join(root, 'SKILL.md'))) out.items.push(skillItem(root, plugin, ctx));
  for (const d of dirs('commands', layout.commands ?? (layout.dirs ? [] : ['commands']))) out.items.push(...markdownItems(d, 'command', ctx, prefix, layout.commandExt));
  for (const d of dirs('agents', layout.agents ?? ['agents'])) out.items.push(...markdownItems(d, 'subagent', ctx, prefix, layout.agentExt));
  if (layout.rules) for (const d of dirs('rules', layout.rules)) out.items.push(...markdownItems(d, 'instructions', ctx, `${prefix}rules/`, layout.ruleExt));

  const addHooks = (hooks, source) => out.items.push(...hookItems(layout.mapHooks ? layout.mapHooks(hooks) : hooks, { ...ctx, source, home: out.home, pluginRoot: root, cwd: layout.cwd ? root : undefined }, prefix));
  // Claude Code also loads code files named in a hook file.
  const addModules = (names, source) => {
    for (const m of Array.isArray(names) ? list(names) : []) {
      const file = inside(root, path.resolve(path.dirname(source), m));
      const text = file && readText(file);
      if (text == null) continue;
      const hash = sha256(text);
      const details = { event: 'module', matcher: null, type: 'module', command: m, url: null };
      out.items.push({ ...makeItem({ ...ctx, kind: 'hook', name: `${prefix}module ${m}`, source, hashInput: details, files: { [file]: hash }, details: { ...details, scripts: [{ path: file, hash, text: text.slice(0, 200_000) }] } }), track: 'modules' });
    }
  };
  const addServers = (servers, source) => {
    if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return;
    const named = Object.fromEntries(Object.entries(servers).map(([k, v]) => [prefix + k, layout.mapServer ? layout.mapServer(expand(v, layout.vars ?? {})) : expand(v, layout.vars ?? {})]));
    out.items.push(...mcpServerItems(named, { ...ctx, source, pluginRoot: root }));
  };
  const load = (file, add) => {
    const cfg = file && readJson(file);
    if (!cfg) return;
    out.sources.push(file);
    if (cfg.__parseError) out.unreadable.push({ ...ctx, source: file });
    else add(cfg);
  };
  const usualFiles = () => {
    if (!(layout.manifestFirst && manifest?.hooks)) for (const f of layout.hookFiles) load(path.join(root, f), (c) => {
      addHooks(c.hooks ?? c, path.join(root, f));
      addModules(c.modules, path.join(root, f));
    });
    for (const f of layout.mcpFiles) load(path.join(root, f), (c) => addServers(c.mcpServers ?? c, path.join(root, f)));
  };
  if (!layout.manifestFirst) usualFiles(); // of two items with one name, the first is kept

  // The manifest may also hold these inline, or point at another file.
  for (const [key, add] of [['hooks', addHooks], ['mcpServers', addServers]]) {
    for (const v of [manifest?.[key]].flat()) {
      if (typeof v === 'string') {
        const named = inside(root, v);
        const file = named && key === 'hooks' && isDir(named) ? path.join(named, 'hooks.json') : named;
        load(file, (c) => {
          add(c[key] ?? c, file);
          if (key === 'hooks') addModules(c.modules, file);
        });
      } else if (v && typeof v === 'object') add(v[key] ?? v, manifestFile);
    }
  }
  if (layout.manifestFirst) usualFiles();
}
