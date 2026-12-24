// OpenCode, versions 1 and 2, which name some settings differently. Locations follow
// opencode.ai/docs and the source in github.com/anomalyco/opencode.
import path from 'node:path';
import { readJson, readText, readTree, isDir, listDir, exists, coversHome, outside, sha256, add } from '../util.js';
import { makeItem, mcpServerItems, skillItems, skillItem, markdownItems, instructionItems, namedOnly, keepAll } from '../inventory.js';
import { above } from '../instructions.js';
import { frontMatter } from '../yaml.js';
import { inside } from './plugin.js';
import { matches, oauthSecrets, programOf, SOME, tooMuch, verdict } from './allow.js';

const CLIENT = 'opencode';
const CONFIGS = ['opencode.json', 'opencode.jsonc'];
const MD = /\.md$/;
const CODE = /\.[cm]?[jt]s$/;
const MAX_TEXT = 1024 * 1024;
const MAX_MATCH = 50_000_000; // characters of patterns times files
const FIRST = { bash: 'shell', write: 'edit', patch: 'edit', task: 'subagent' }; // names in version 1
const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const list = (v) => (Array.isArray(v) ? v : []);
const strings = (v) => list(v).filter((x) => typeof x === 'string');

export function collectOpencode({ home, projects, folders, platform, opencodeConfig, opencodeFile }) {
  const out = { home, items: [], settings: [], sources: [], unreadable: [], instructions: [], done: new Set(), files: new Map() };
  const user = { client: CLIENT, scope: 'user', project: null };

  const system = platform === 'darwin' ? '/Library/Application Support/opencode' : platform === 'win32' ? 'C:\\ProgramData\\opencode' : '/etc/opencode';
  addFolder(out, system, { ...user, scope: 'managed' });
  const own = opencodeConfig ?? path.join(home, '.config', 'opencode');
  addFolder(out, own, user);
  add(out.items, instructionItems(own, ['AGENTS.md'], user));
  if (opencodeFile) addConfig(out, path.resolve(opencodeFile), user);
  // Settings one person keeps for one project.
  for (const e of listDir(path.join(own, 'project'))) addFolder(out, path.join(own, 'project', e.name), user);
  addProject(out, home, user);
  const everywhere = out.instructions.filter((i) => !isFar(i.entry));

  const seen = new Set([path.resolve(home)]);
  for (const dir of projects.filter(isDir).flatMap((p) => [p, ...above(p)])) {
    if (seen.has(dir)) continue;
    seen.add(dir);
    const ctx = { client: CLIENT, scope: 'project', project: dir };
    addProject(out, dir, ctx);
    if (projects.includes(dir)) for (const i of everywhere) out.instructions.push({ ...i, ctx, own: true });
  }
  for (const i of out.instructions) add(out.items, named(out, i, folders));
  out.items = keepAll(out.items, (f) => path.relative(home, f).split(path.sep).join('/'));
  return out;
}

function addProject(out, dir, ctx) {
  for (const f of CONFIGS) addConfig(out, path.join(dir, f), ctx);
  addFolder(out, path.join(dir, '.opencode'), ctx);
}

function addFolder(out, dir, ctx) {
  if (!isDir(dir)) return;
  for (const f of CONFIGS) addConfig(out, path.join(dir, f), ctx);
  for (const d of ['agent', 'agents', 'mode', 'modes']) {
    const agents = markdownItems(path.join(dir, d), 'subagent', ctx, '', MD);
    add(out.items, agents);
    for (const a of agents) {
      const cfg = frontMatter(a.details.text);
      const here = { ...ctx, source: a.source };
      if (cfg?.__parseError && /^(permissions?|tools)\s*:/m.test(a.details.text)) out.unreadable.push(here);
      addRules(out, cfg, here, `agent ${a.name}: `);
    }
  }
  for (const d of ['command', 'commands']) add(out.items, markdownItems(path.join(dir, d), 'command', ctx, '', MD));
  for (const d of ['skill', 'skills']) addSkills(out, path.join(dir, d), ctx);
  for (const [d, prefix] of [['plugin', ''], ['plugins', ''], ['tool', 'tool/'], ['tools', 'tool/']]) {
    for (const e of listDir(path.join(dir, d))) addCode(out, path.join(dir, d, e.name), prefix + e.name, ctx);
  }
}

/** <name>/SKILL.md, or <name>.md. */
function addSkills(out, dir, ctx) {
  add(out.items, skillItems(dir, ctx));
  for (const e of listDir(dir)) if (MD.test(e.name)) add(out.items, markdownItems(path.join(dir, e.name), 'skill', ctx, '', MD));
}

/** A plugin or tool is code OpenCode runs, so any change to its files counts. */
function addCode(out, file, name, ctx) {
  if (isDir(file)) {
    const tree = readTree(file);
    const item = makeItem({ ...ctx, kind: 'plugin', name, source: file, hashInput: tree.hash, tree: tree.tree, details: { installPath: file, code: tree.files.filter((f) => f.type === 'script') } });
    out.items.push(tree.more ? { ...item, rehash: 'whole-tree' } : item);
    return;
  }
  const text = CODE.test(file) ? readText(file) : null;
  if (text == null) return;
  out.items.push(makeItem({ ...ctx, kind: 'plugin', name, source: file, hashInput: sha256(text), details: { code: text.length > MAX_TEXT ? [] : [{ path: path.basename(file), text, type: 'script' }] } }));
}

function addConfig(out, file, ctx) {
  const raw = readJson(file);
  if (!raw) return;
  out.sources.push(file);
  if (raw.__parseError) {
    out.unreadable.push({ ...ctx, source: file });
    return;
  }
  const cfg = object(raw);
  const here = { ...ctx, source: file };

  const servers = serversOf(cfg.mcp);
  add(out.items, mcpServerItems(Object.fromEntries(Object.entries(servers).map(([n, s]) => [n, server(s)])), here));

  for (const [name, c] of Object.entries({ ...object(cfg.command), ...object(cfg.commands) })) addText(out, 'command', name, c?.template, here);
  for (const [name, a] of Object.entries({ ...object(cfg.mode), ...object(cfg.agent), ...object(cfg.agents) })) {
    addText(out, 'subagent', name, a?.system ?? a?.prompt, here);
    addRules(out, a, here, `agent ${name}: `);
  }
  addRules(out, cfg, here, '', Object.keys(servers), oauthSecrets(servers).map(([n, v]) => [n, reference(v)]));

  const base = ctx.project ?? path.dirname(file);
  // A file may name one folder many times.
  const first = (file) => !out.done.has(`${ctx.project}|${file}`) && out.done.add(`${ctx.project}|${file}`);
  for (const p of new Set([...strings(cfg.skills), ...strings(object(cfg.skills).paths), ...strings(object(cfg.skills).urls)])) {
    if (/^https?:/i.test(p)) addAddress(out, 'skill', p, here);
    else {
      const dir = path.resolve(base, p.replace(/^~(?=[\\/])/, () => out.home));
      if (coversHome(dir, out.home) || !first(dir)) continue; // far too much to read, or read already
      if (ctx.project && outside(ctx.project, dir)) add(out.items, exists(dir) ? [namedOnly('skill', dir, ctx)] : []);
      else if (exists(path.join(dir, 'SKILL.md'))) out.items.push(skillItem(dir, path.basename(dir), ctx));
      else addSkills(out, dir, ctx);
    }
  }
  for (const p of new Set(strings(cfg.instructions))) {
    if (/^https?:/i.test(p)) addAddress(out, 'instructions', p, here);
    else out.instructions.push({ entry: p, ctx, file });
  }
  for (const p of [...list(cfg.plugin), ...list(cfg.plugins)]) {
    const [name, options] = Array.isArray(p) ? p : typeof p === 'string' ? [p] : [p?.package, p?.options];
    if (typeof name === 'string' && name && !/^(-|\*|opencode\.)/.test(name)) addPlugin(out, name, options, here, first);
  }
}

/** Version 2 keeps servers in mcp.servers, version 1 in mcp itself. */
function serversOf(mcp) {
  const direct = (s) => s && typeof s === 'object' && ('type' in s || 'command' in s || 'url' in s);
  const { servers, ...rest } = object(mcp);
  const first = Object.entries(direct(servers) ? { ...rest, servers } : rest).filter(([, s]) => direct(s));
  return Object.fromEntries([...first, ...Object.entries(direct(servers) ? {} : object(servers))]);
}

function server(s) {
  const { command, args, environment, env, url, headers, cwd, disabled, enabled } = object(s);
  const [program, ...words] = [command].flat();
  return reference({ command: program, args: [...words, ...list(args)], env: environment ?? env, url, headers, cwd, disabled, enabled });
}

/** {env:NAME} and {file:path} written the way the rules know a reference. */
function reference(v) {
  if (typeof v === 'string') return v.replace(/\{env:([^{}]+)\}/g, (m, n) => `\${${n.trim()}}`).replace(/\{file:([^{}]+)\}/g, (m, f) => `\${file_${f.replace(/[^\w-]/g, '_')}}`);
  if (Array.isArray(v)) return v.map(reference);
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, reference(x)])) : v;
}

function addText(out, kind, name, text, ctx) {
  if (typeof text !== 'string') return;
  const file = text.trim().match(/^\{file:([^{}]+)\}$/)?.[1];
  const near = file && inside(ctx.project ?? path.dirname(ctx.source), path.resolve(path.dirname(ctx.source), file));
  const full = (near && readText(near)) ?? text;
  out.items.push(makeItem({ ...ctx, kind, name, hashInput: sha256(full), details: { text: full.slice(0, 200_000) } }));
}

/** Text OpenCode loads from a website. Only the address is known here. */
function addAddress(out, kind, address, ctx) {
  let u;
  try {
    u = new URL(address);
  } catch {
    return;
  }
  out.items.push(makeItem({ ...ctx, kind, name: u.origin + u.pathname, hashInput: { address }, details: { text: '' } }));
}

function addPlugin(out, name, options, ctx, first) {
  const local = /^\.\.?[\\/]/.test(name) || path.isAbsolute(name) || name.startsWith('file://');
  if (local) {
    const full = path.resolve(path.dirname(ctx.source), name.replace(/^file:\/\/(?=\/)/, '').replace(/^\/(?=[A-Za-z]:)/, ''));
    if (!first(full)) return;
    if (ctx.project && outside(ctx.project, full)) add(out.items, exists(full) ? [namedOnly('plugin', full, ctx, ctx.source)] : []);
    else if (!coversHome(full, out.home)) addCode(out, full, path.basename(full), ctx);
    return;
  }
  // An address may hold a password, so only the rest of it is a name.
  const from = name.replace(/\/\/[^/]*@/g, '//');
  const [, pkg, version] = (from === name ? name.match(/^(@?[^@]+)@([^@]+)$/) : null) ?? [null, from, null];
  out.items.push(makeItem({ ...ctx, kind: 'plugin', name: pkg, hashInput: { from: name, options: options ?? null }, details: { version, from } }));
}

const isFar = (p) => /^~[\\/]/.test(p) || path.isAbsolute(p);

/**
 * Files the "instructions" setting names. Those that other agents list too are left to them.
 * own: the entry is from the user's settings, which may name any file.
 */
function named(out, { entry, ctx, file: from, own }, folders) {
  const far = isFar(entry);
  const base = ctx.project;
  if (!far && !base) return []; // read in each project instead
  const full = far ? entry.replace(/^~(?=[\\/])/, () => out.home) : path.join(base, entry);
  const kept = (file) => base && !own && outside(base, file);
  const read = (file) => (kept(file) ? [namedOnly('instructions', file, ctx)] : instructionItems(path.dirname(file), [path.basename(file)], ctx)
    .map((it) => makeItem({ ...it, name: base && !path.relative(base, file).startsWith('..') ? path.relative(base, file).split(path.sep).join('/') : path.basename(file), hashInput: it.hash })));
  const star = full.search(/[*?]/);
  if (star === -1) return exists(full) ? read(full) : [];
  if (kept(path.dirname(`${full.slice(0, star)}x`))) return [namedOnly('instructions', full, ctx)];

  const files = far ? filesIn([path.dirname(full)]) : out.files.get(base) ?? filesIn([base], folders?.get(base));
  if (!far) out.files.set(base, files);
  files.cost = (files.cost ?? 0) + full.length * files.length;
  if (files.cost > MAX_MATCH) {
    out.unreadable.push({ ...ctx, source: from });
    return [];
  }
  const pattern = split(full);
  return files.filter((f) => matches(pattern.at(-1), f.parts.at(-1)) && matchPath(pattern, f.parts)).flatMap((f) => read(f.file));
}

const split = (p) => path.normalize(p).split(path.sep);

/** Files in dirs, and in folders that findFolders has listed already. */
function filesIn(dirs, more = []) {
  const all = [...dirs.map((dir) => ({ dir, files: listDir(dir).filter((e) => !e.isDirectory()).map((e) => e.name) })), ...more];
  return all.flatMap(({ dir, files }) => [...files].map((f) => path.join(dir, f))).map((file) => ({ file, parts: split(file) }));
}

/** "**" stands for any number of folders. */
function matchPath(pattern, file) {
  let reach = new Set([0]);
  const pass = (set) => {
    for (const i of set) if (pattern[i] === '**') set.add(i + 1);
    return set;
  };
  pass(reach);
  for (const part of file) {
    const now = new Set();
    for (const i of reach) {
      if (pattern[i] === '**') now.add(i);
      else if (i < pattern.length && matches(pattern[i], part)) now.add(i + 1);
    }
    reach = pass(now);
  }
  return reach.has(pattern.length);
}

/** Rules in the order OpenCode reads them: { action, resource, effect }, the last match counts. */
function rulesOf(cfg) {
  const rule = (action, resource, effect) => ({ action: Object.hasOwn(FIRST, action) ? FIRST[action] : action, resource, effect });
  const { tools, permission, permissions } = object(cfg);
  return [
    ...Object.entries(object(tools)).filter(([, on]) => typeof on === 'boolean').map(([t, on]) => rule(t, '*', on ? 'allow' : 'deny')),
    ...(typeof permission === 'string' ? [rule('*', '*', permission)] : []),
    ...Object.entries(object(permission)).flatMap(([action, p]) => (typeof p === 'string' ? [rule(action, '*', p)] : Object.entries(object(p)).map(([resource, effect]) => rule(action, resource, effect)))),
    ...list(permissions).filter((r) => typeof r?.action === 'string').map((r) => rule(r.action, typeof r.resource === 'string' ? r.resource : '*', r.effect)),
  ];
}

/** Without any rule OpenCode asks for nothing, so only rules a person wrote are judged. */
function addRules(out, cfg, ctx, label = '', servers = [], secrets = []) {
  const rules = rulesOf(cfg?.__parseError ? null : cfg);
  const allowed = (action, resource) => {
    const r = rules.findLast((x) => matches(x.action, action) && matches(x.resource, resource));
    return r?.effect === 'allow' ? r : null;
  };
  const say = (r) => `${label}${r.action} ${r.resource}`;
  const shell = allowed('shell', SOME.command);
  const all = shell && allowed(SOME.tool, SOME.tool);
  const large = tooMuch(rules.flatMap((r) => [r.action, r.resource]));
  if (large) out.unreadable.push(ctx);
  const programs = large ? [] : rules.filter((r) => r.action === 'shell' && r.effect === 'allow' && programOf(r.resource))
    .filter((r) => allowed('shell', r.resource.replace(/\*+$/, SOME.command)) === r);
  const open = all || large ? [] : servers.map((n) => [n, allowed(`${n}_${SOME.tool}`, SOME.tool)]).filter(([, r]) => r && r.action !== '*');
  const site = allowed('webfetch', SOME.url);
  const data = verdict({
    all: all ? [`${label}the permission rules allow everything`] : [],
    shell: shell && !all ? [say(shell)] : [],
    programs: programs.map((r) => ({ rule: say(r), program: programOf(r.resource) })),
    tools: open.map(([n, r]) => `Allow rule "${say(r)}": every tool of server "${n}"`),
    sites: site?.action === 'webfetch' ? [say(site)] : [],
    secrets,
  });
  if (rules.length || secrets.length) out.settings.push({ ...ctx, data });
}
