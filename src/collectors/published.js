// Plugins and skills a repository holds for other people to install. Nothing on this
// computer loads them from here, so only "strayload check" looks at them.
import path from 'node:path';
import { readJson, readTree, commandScripts, isDir, exists, sha256 } from '../util.js';
import { makeItem, skillItem, instructionItems } from '../inventory.js';
import { findFolders } from '../instructions.js';
import { addPluginContents, inside } from './plugin.js';
import { hookMap } from './copilot.js';

const PLUGIN_DIR = /^\.(claude-plugin|cursor-plugin|codex-plugin|plugin)$/;
const PARTS = ['skills', 'commands', 'agents', 'rules', 'hooks', 'hooks.json', '.mcp.json', 'mcp.json', 'com.github.copilot'];
const either = (dir) => [dir, `com.github.copilot/${dir}`];

const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const strings = (v) => [v].flat().filter((x) => typeof x === 'string');

/** loaded: items agents load from the repository itself, which are listed already. */
export function collectPublished({ home, root }, loaded) {
  const out = { home, items: [], settings: [], sources: [], unreadable: [] };
  const ctx = { client: 'published', scope: 'project', project: root };
  const folders = [{ dir: root, files: new Set() }, ...findFolders([root]).folders.get(root)];
  const plugins = new Map(); // folder: the manifests that describe it
  const add = (dir, file, manifest) => plugins.set(dir, [...(plugins.get(dir) ?? []), { file, manifest }]);
  const load = (file) => {
    const cfg = readJson(file);
    out.sources.push(file);
    if (cfg?.__parseError) out.unreadable.push({ ...ctx, source: file });
    return cfg?.__parseError ? null : object(cfg);
  };

  for (const { dir } of folders) {
    const has = (name) => exists(path.join(dir, name));
    const above = path.dirname(dir);
    const holder = dir === root ? null : PLUGIN_DIR.test(path.basename(dir)) ? above
      : (path.basename(dir) === 'plugin' && path.basename(above) === '.github') || (path.basename(dir) === 'plugins' && path.basename(above) === '.agents') ? path.dirname(above) : null;
    if (holder) {
      if (has('plugin.json')) add(holder, path.join(dir, 'plugin.json'), load(path.join(dir, 'plugin.json')));
      if (has('marketplace.json')) addMarketplace(path.join(dir, 'marketplace.json'), holder);
    } else {
      if (has('plugin.json') && PARTS.some(has)) add(dir, path.join(dir, 'plugin.json'), load(path.join(dir, 'plugin.json')));
      if (has('gemini-extension.json')) add(dir, path.join(dir, 'gemini-extension.json'), load(path.join(dir, 'gemini-extension.json')));
    }
  }

  function addMarketplace(file, base) {
    const cfg = load(file);
    for (const p of Array.isArray(cfg?.plugins) ? cfg.plugins : []) {
      if (!p || typeof p !== 'object') continue;
      const from = object(p.source);
      const local = typeof p.source === 'string' ? p.source : from.source === 'local' ? from.path : null;
      const dir = typeof local === 'string' && inside(root, path.resolve(base, strings(object(cfg.metadata).pluginRoot)[0] ?? '', local));
      const at = dir && isDir(dir) ? dir : typeof local === 'string' && inside(root, path.resolve(base, local));
      // An entry may also say what the plugin holds, as its manifest does.
      if (at && isDir(at)) add(at, file, p);
      else {
        const details = { version: p.version ?? null, from: typeof p.source === 'string' ? p.source : JSON.stringify(from) };
        out.items.push(makeItem({ ...ctx, kind: 'plugin', name: `${p.name} in ${label(file)}`, source: file, hashInput: details, details }));
      }
    }
  }

  function label(p) {
    return path.relative(root, p).split(path.sep).join('/') || 'this repository';
  }

  for (const [dir, about] of plugins) {
    const name = label(dir);
    const source = about[0].file;
    const before = out.items.length;
    const vars = Object.fromEntries(['PLUGIN_ROOT', 'CLAUDE_PLUGIN_ROOT', 'CURSOR_PLUGIN_ROOT', 'COPILOT_PLUGIN_ROOT', 'extensionPath'].map((k) => [k, dir]));
    for (const { file, manifest } of about) {
      addPluginContents(out, dir, name, ctx, manifest, file, {
        dirs: true, both: true, cwd: true, vars, mapHooks: (h) => hookMap(fill(h, dir)),
        agents: either('agents'), commands: either('commands'), commandExt: /\.(mdc?|toml|txt)$/, rules: either('rules'),
        hookFiles: ['hooks.json', 'hooks/hooks.json', 'com.github.copilot/hooks/hooks.json'], mcpFiles: ['.mcp.json', 'mcp.json', '.github/mcp.json'],
      });
      if (path.basename(file) === 'gemini-extension.json') out.items.push(...instructionItems(dir, [...new Set(['GEMINI.md', ...strings(manifest?.contextFileName)])].filter((f) => inside(dir, f)), ctx, `${name}/`));
    }
    const beside = helpers(dir, out.items.slice(before));
    const details = { installPath: dir };
    out.items.push(makeItem({ ...ctx, kind: 'plugin', name, source, hashInput: details, files: Object.fromEntries(beside.map((f) => [f.path, f.hash])), details: { ...details, beside } }));
  }

  /** Scripts beside those a hook or server starts, which may load them. */
  function helpers(dir, items) {
    const hooks = items.filter((i) => i.kind === 'hook').flatMap((i) => i.details.scripts);
    const servers = items.filter((i) => i.kind === 'mcp-server' && i.details.command)
      .flatMap((i) => commandScripts([i.details.command, ...(i.details.args ?? [])].map((a) => `"${a}"`).join(' '), { home, pluginRoot: dir, cwd: dir }));
    const found = new Map(servers.map((f) => [f.path, f]));
    for (const place of new Set([...hooks, ...servers].map((f) => path.dirname(f.path)))) {
      if (place === dir || !inside(dir, place)) continue; // the top folder can hold anything
      for (const f of readTree(place).files) if (f.type === 'script') found.set(path.join(place, f.path), { ...f, path: path.join(place, f.path), hash: sha256(f.text) });
    }
    for (const f of hooks) found.delete(f.path); // reported with the hook
    return [...found.values()].filter((f) => inside(dir, f.path));
  }

  const seen = new Set(out.items.filter((i) => i.kind === 'skill').map((i) => i.source));
  for (const { dir } of folders) {
    if (exists(path.join(dir, 'SKILL.md')) && !seen.has(path.join(dir, 'SKILL.md'))) out.items.push(skillItem(dir, label(dir), ctx));
  }

  const elsewhere = new Set(loaded.filter((i) => i.kind !== 'hook' && i.kind !== 'mcp-server').map((i) => i.source));
  out.items = keepAll(out.items.filter((i) => i.kind === 'plugin' || !elsewhere.has(i.source)), label);
  return out;
}

/** Gemini writes ${extensionPath} in hooks. */
const fill = (v, dir) => JSON.parse(JSON.stringify(v ?? {}).split('${extensionPath}').join(JSON.stringify(dir).slice(1, -1)));

/** Two files of a plugin may use one name, such as hooks for two agents. Both count. */
function keepAll(items, label) {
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
