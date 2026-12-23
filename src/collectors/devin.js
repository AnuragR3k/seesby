// Devin Desktop and the Devin command line version, which share their files, and
// Windsurf, as Devin Desktop was called before. Locations follow docs.devin.ai.
import path from 'node:path';
import { readJson, isDir, listDir, exists, coversHome } from '../util.js';
import { makeItem, mcpServerItems, skillItems, markdownItems, instructionItems, hookItems, keepAll } from '../inventory.js';
import { above } from '../instructions.js';
import { hookMap } from './copilot.js';

const CLIENT = 'windsurf'; // kept, so that saved scans still match
const CHANNELS = ['windsurf', 'windsurf-next', 'windsurf-insiders'];
const SUBAGENT = ['AGENT.md', 'AGENTS.md', 'agent.md', 'agents.md'];
// AGENTS.md and CLAUDE.md count too, and are listed under Codex and Claude Code.
const RULES = ['AGENT.md', 'AGENTS.local.md', '.windsurfrules'];
const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const strings = (v) => (Array.isArray(v) ? v : []).filter((x) => typeof x === 'string');

export const EDITORS = ['Windsurf', 'Windsurf - Next', 'Windsurf - Insiders', 'Devin', 'Devin - Next'];

export function collectDevin({ home, projects, folders, platform, env }) {
  const out = { home, items: [], settings: [], sources: [], unreadable: [] };
  const user = { client: CLIENT, scope: 'user', project: null };

  for (const channel of CHANNELS) {
    const dir = path.join(home, '.codeium', channel);
    addServers(out, path.join(dir, 'mcp_config.json'), user);
    addHooks(out, path.join(dir, 'hooks.json'), user);
    out.items.push(...skillItems(path.join(dir, 'skills'), user));
    out.items.push(...markdownItems(path.join(dir, 'global_workflows'), 'command', user));
    out.items.push(...instructionItems(path.join(dir, 'memories'), ['global_rules.md'], user));
  }

  const config = platform === 'win32' ? path.join(env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), 'devin')
    : path.join(env.XDG_CONFIG_HOME ?? path.join(home, '.config'), 'devin');
  const own = addConfig(out, config, user);
  out.items.push(...skillItems(path.join(config, 'skills'), user), ...subagents(path.join(config, 'agents'), user));
  out.items.push(...instructionItems(config, ['AGENTS.md', ...RULES], user));
  addRules(out, path.join(home, '.devin'), user);

  // Set by an administrator. The old folder counts only for what the new one lacks.
  const system = platform === 'darwin' ? '/Library/Application Support' : platform === 'win32' ? env.ProgramData ?? 'C:\\ProgramData' : '/etc';
  const [now, before] = (platform === 'darwin' || platform === 'win32' ? ['Devin', 'Windsurf'] : ['devin', 'windsurf']).map((d) => path.join(system, d));
  const managed = { ...user, scope: 'managed' };
  const at = (part) => [now, before].map((d) => path.join(d, part)).find(exists) ?? path.join(now, part);
  out.items.push(...markdownItems(at('rules'), 'instructions', managed, 'rules/'), ...markdownItems(at('workflows'), 'command', managed), ...skillItems(at('skills'), managed));
  addHooks(out, at('hooks.json'), managed);

  // Devin also starts the servers of two editors no one else here covers.
  const imports = object(own.read_config_from);
  const installed = isDir(config) || CHANNELS.some((c) => isDir(path.join(home, '.codeium', c)));
  const others = (dir, ctx, inHome) => {
    if (!installed) return;
    if (imports.opencode !== false) addOpencode(out, path.join(dir, ...(inHome ? ['.config', 'opencode'] : []), 'opencode.json'), ctx);
    if (imports.zed !== false) addZed(out, path.join(dir, ...(inHome ? ['.config', 'zed'] : ['.zed']), 'settings.json'), ctx);
    if (imports.kiro !== false) out.items.push(...skillItems(path.join(dir, '.kiro', 'skills'), ctx, 'kiro/'));
  };
  others(home, user, true);

  for (const proj of projects) {
    if (!isDir(proj)) continue;
    const ctx = { client: CLIENT, scope: 'project', project: proj };
    addProject(out, proj, ctx);
    others(proj, ctx);
    // Started in a subfolder, Devin also reads the folders up to the top of the repository.
    for (const dir of above(proj, true)) if (dir !== home) addProject(out, dir, { ...ctx, project: dir });
    for (const { dir, files } of folders?.get(proj) ?? []) {
      const near = { ...ctx, project: dir };
      out.items.push(...instructionItems(dir, RULES.filter((n) => files.has(n)), near));
      const name = path.basename(dir);
      if (name !== '.devin' && name !== '.windsurf' || path.dirname(dir) === proj) continue;
      near.project = path.dirname(dir);
      addRules(out, dir, near);
      out.items.push(...skillItems(path.join(dir, 'skills'), near), ...markdownItems(path.join(dir, 'workflows'), 'command', near));
    }
  }

  // Until 0.5.0 only one file of servers was read. See drift.js.
  const known = path.join(home, '.codeium', 'windsurf', 'mcp_config.json');
  for (const it of out.items) if (it.source !== known) it.track = 'desktop-apps';
  out.items = keepAll(out.items, (f) => path.relative(home, f).split(path.sep).join('/'));
  return out;
}

function addProject(out, dir, ctx) {
  const [now, before] = [path.join(dir, '.devin'), path.join(dir, '.windsurf')];
  addConfig(out, now, ctx);
  addHooks(out, path.join(now, 'hooks.v1.json'), ctx, (c) => c);
  addHooks(out, path.join(before, 'hooks.json'), ctx);
  out.items.push(...instructionItems(dir, RULES, ctx));
  for (const d of [now, before]) {
    addRules(out, d, ctx);
    out.items.push(...skillItems(path.join(d, 'skills'), ctx), ...markdownItems(path.join(d, 'workflows'), 'command', ctx));
  }
  out.items.push(...skillItems(path.join(dir, '.codeium', 'skills'), ctx));
  for (const d of [now, path.join(dir, '.agents')]) out.items.push(...subagents(path.join(d, 'agents'), ctx));
}

function load(out, file, ctx) {
  const cfg = readJson(file);
  if (!cfg) return null;
  out.sources.push(file);
  if (!cfg.__parseError) return object(cfg);
  out.unreadable.push({ ...ctx, source: file });
  return null;
}

function addServers(out, file, ctx) {
  out.items.push(...mcpServerItems(load(out, file, ctx)?.mcpServers, { ...ctx, source: file }));
}

function addHooks(out, file, ctx, pick = (c) => c.hooks) {
  const cfg = load(out, file, ctx);
  if (cfg) out.items.push(...hookItems(hookMap(pick(cfg)), { ...ctx, source: file, home: out.home, cwd: ctx.project ?? path.dirname(file) }));
}

/** config.json and mcp_config.json, and in a project their ".local" versions. */
function addConfig(out, dir, ctx) {
  let own = {};
  for (const end of ctx.project ? ['', '.local'] : ['']) {
    addServers(out, path.join(dir, `mcp_config${end}.json`), ctx);
    const file = path.join(dir, `config${end}.json`);
    const cfg = load(out, file, ctx);
    if (!cfg) continue;
    if (!end) own = cfg;
    out.items.push(...mcpServerItems(cfg.mcpServers, { ...ctx, source: file })); // before version 3000.3
    out.items.push(...hookItems(hookMap(cfg.hooks), { ...ctx, source: file, home: out.home, cwd: ctx.project ?? undefined }));
    // A repository can have Devin install plugins.
    for (const p of Array.isArray(cfg.requiredPlugins) ? cfg.requiredPlugins : []) {
      const from = typeof p === 'string' ? p : p && typeof p === 'object' ? JSON.stringify(p) : null;
      const name = typeof p === 'string' ? p : [p?.repo ?? p?.url, p?.path].filter((x) => typeof x === 'string').join('#');
      if (from && name) out.items.push(makeItem({ ...ctx, kind: 'plugin', name: `${name} (required)`, source: file, hashInput: { from }, details: { version: p.sha ?? p.ref ?? null, from } }));
    }
    const allow = strings(object(cfg.permissions).allow).map((r) => r.trim());
    const mine = !ctx.project; // a project file can only hold permissions
    out.settings.push({ ...ctx, source: file, data: {
      allow, mode: mine ? cfg.permission_mode : null, remote: mine && cfg.local_tools_bypass_permissions === true,
      wide: allow.filter((r) => coversHome(writeFolder(r), out.home)),
    } });
  }
  return own;
}

/** "Write(~/**)" is about "~", and "Write(/**)" about "/". */
function writeFolder(rule) {
  const glob = rule.match(/^Write\((.*)\)$/i)?.[1].trim() ?? '';
  return glob.startsWith('/') && !glob.replace(/[/*]/g, '') ? '/' : glob.replace(/[\\/]\*+$/, '');
}

function addRules(out, dir, ctx) {
  out.items.push(...markdownItems(path.join(dir, 'rules'), 'instructions', ctx, 'rules/'));
  out.items.push(...instructionItems(dir, ['global_rules.md'], ctx));
}

/** <name>.md, or <name>/AGENT.md. */
function subagents(dir, ctx) {
  return listDir(dir).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (!isDir(full)) return e.name.endsWith('.md') ? markdownItems(full, 'subagent', ctx) : [];
    const file = SUBAGENT.map((f) => path.join(full, f)).find(exists);
    return file ? markdownItems(file, 'subagent', ctx).map((it) => makeItem({ ...it, name: e.name, hashInput: it.hash })) : [];
  });
}

function addOpencode(out, file, ctx) {
  const servers = Object.entries(object(load(out, file, ctx)?.mcp)).map(([name, s]) => {
    const [command, ...args] = [object(s).command].flat();
    return [`opencode/${name}`, { ...object(s), type: undefined, command, args, env: object(s).environment }];
  });
  out.items.push(...mcpServerItems(Object.fromEntries(servers), { ...ctx, source: file }));
}

function addZed(out, file, ctx) {
  const servers = Object.entries(object(load(out, file, ctx)?.context_servers)).map(([name, s]) => {
    const c = object(s);
    return [`zed/${name}`, c.command && typeof c.command === 'object' ? { ...c, ...c.command, command: c.command.path } : c];
  }).filter(([, s]) => s.command || s.url); // the rest is started by a Zed extension
  out.items.push(...mcpServerItems(Object.fromEntries(servers), { ...ctx, source: file }));
}
