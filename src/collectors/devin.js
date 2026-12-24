// Devin Desktop and the Devin command line version, which share their files, and
// Windsurf, as Devin Desktop was called before. Locations follow docs.devin.ai and
// what the command line version 3000.18.2 does.
import path from 'node:path';
import { readJson, isDir, listDir, exists, coversHome } from '../util.js';
import { addPluginContents, inside } from './plugin.js';
import { makeItem, mcpServerItems, skillItems, markdownItems, instructionItems, hookItems, keepAll } from '../inventory.js';
import { above } from '../instructions.js';
import { hookMap } from './copilot.js';

const CLIENT = 'windsurf'; // kept, so that saved scans still match
const CHANNELS = ['windsurf', 'windsurf-next', 'windsurf-insiders'];
const SUBAGENT = ['AGENT.md', 'AGENTS.md', 'agent.md', 'agents.md'];
// AGENTS.md and CLAUDE.md count too, and are listed under Codex and Claude Code.
const RULES = ['AGENT.md', 'AGENTS.local.md', '.windsurfrules'];
const MANIFESTS = ['.devin-plugin/plugin.json', '.claude-plugin/plugin.json', 'plugin.json'];
const MARKDOWN = /\.md$/;
const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const list = (v) => (Array.isArray(v) ? v : []);
const strings = (v) => list(v).filter((x) => typeof x === 'string');
/** Unlike other agents, Devin does not look for skills in folders of folders. */
const skillsIn = (dir, ctx, prefix = '') => skillItems(dir, ctx, prefix, Infinity);

export const EDITORS = ['Windsurf', 'Windsurf - Next', 'Windsurf - Insiders', 'Devin', 'Devin - Next'];

export function collectDevin({ home, projects, folders, platform, env }) {
  const out = { home, items: [], settings: [], sources: [], unreadable: [] };
  const user = { client: CLIENT, scope: 'user', project: null };

  for (const channel of CHANNELS) {
    const dir = path.join(home, '.codeium', channel);
    addServers(out, path.join(dir, 'mcp_config.json'), user);
    addHooks(out, path.join(dir, 'hooks.json'), user);
    out.items.push(...skillsIn(path.join(dir, 'skills'), user));
    out.items.push(...markdownItems(path.join(dir, 'global_workflows'), 'command', user));
    out.items.push(...instructionItems(path.join(dir, 'memories'), ['global_rules.md'], user));
  }

  const roaming = env.APPDATA ?? path.join(home, 'AppData', 'Roaming');
  const configs = platform === 'win32' ? roaming : env.XDG_CONFIG_HOME ?? path.join(home, '.config');
  const older = path.join(configs, 'cognition'); // its first name, taken over on the first start
  const config = [path.join(configs, 'devin'), older].find(isDir) ?? path.join(configs, 'devin');
  const own = addConfig(out, config, user);
  for (const d of new Set([config, older])) {
    const moved = (it) => d !== config && exists(path.join(config, path.relative(d, it.source)));
    out.items.push(...[...skillsIn(path.join(d, 'skills'), user), ...subagents(path.join(d, 'agents'), user)].filter((it) => !moved(it)));
  }
  out.items.push(...subagents(path.join(home, '.agents', 'agents'), user));
  out.items.push(...instructionItems(config, ['AGENTS.md', ...RULES], user));
  for (const d of ['.devin', '.windsurf']) addRules(out, path.join(home, d), user);

  // Set by an administrator. The old folder counts only for what the new one lacks.
  const system = platform === 'darwin' ? '/Library/Application Support' : platform === 'win32' ? env.ProgramData ?? 'C:\\ProgramData' : '/etc';
  const [now, before] = (platform === 'darwin' || platform === 'win32' ? ['Devin', 'Windsurf'] : ['devin', 'windsurf']).map((d) => path.join(system, d));
  const managed = { ...user, scope: 'managed' };
  const at = (part) => [now, before].map((d) => path.join(d, part)).find(exists) ?? path.join(now, part);
  out.items.push(...markdownItems(at('rules'), 'instructions', managed, 'rules/'), ...markdownItems(at('workflows'), 'command', managed), ...skillsIn(at('skills'), managed));
  addHooks(out, at('hooks.json'), managed);

  // Devin also takes over what no one else here covers.
  const imports = object(own.read_config_from);
  const installed = isDir(config) || CHANNELS.some((c) => isDir(path.join(home, '.codeium', c)));
  const others = (dir, ctx, inHome) => {
    if (!installed) return;
    if (imports.opencode !== false) addOpencode(out, path.join(dir, ...(inHome ? ['.config', 'opencode'] : []), 'opencode.json'), ctx);
    if (imports.zed !== false) addZed(out, path.join(dir, ...(inHome ? ['.config', 'zed'] : ['.zed']), 'settings.json'), ctx);
    if (imports.kiro !== false) out.items.push(...skillsIn(path.join(dir, '.kiro', 'skills'), ctx, 'kiro/'));
  };
  others(home, user, true);
  if (installed && imports.claude !== false) addServers(out, path.join(home, '.claude', 'mcp_servers.json'), user);
  if (installed && imports.cursor !== false) out.items.push(...markdownItems(path.join(home, '.cursor', 'rules'), 'instructions', user, 'cursor/', /\.mdc$/));

  for (const proj of projects) {
    if (!isDir(proj)) continue;
    const ctx = { client: CLIENT, scope: 'project', project: proj };
    addProject(out, proj, ctx);
    others(proj, ctx);
    // Started in a subfolder, Devin also reads the folders up to the top of the repository.
    for (const dir of above(proj, true)) {
      if (dir === home) continue;
      const near = { ...ctx, project: dir };
      addProject(out, dir, near);
      others(dir, near);
      if (!installed || projects.includes(dir)) continue; // listed under the agents they are made for
      for (const [app, d] of [['agents_standard', '.agents'], ['claude', '.claude'], ['codex', '.codex'], ['copilot', '.github']]) {
        if (imports[app] !== false) out.items.push(...skillsIn(path.join(dir, d, 'skills'), near, `${d.slice(1)}/`));
      }
      if (imports.claude !== false) addServers(out, path.join(dir, '.mcp.json'), near);
    }
    for (const { dir, files } of folders?.get(proj) ?? []) {
      if (/[\\/]\.[^\\/]+[\\/]agents[\\/]/.test(dir.slice(proj.length))) continue; // a subagent's AGENT.md
      const near = { ...ctx, project: dir };
      out.items.push(...instructionItems(dir, RULES.filter((n) => files.has(n)), near));
      const name = path.basename(dir);
      if (name !== '.devin' && name !== '.windsurf' || path.dirname(dir) === proj) continue;
      near.project = path.dirname(dir);
      addRules(out, dir, near);
      out.items.push(...skillsIn(path.join(dir, 'skills'), near), ...markdownItems(path.join(dir, 'workflows'), 'command', near));
    }
  }

  const data = platform === 'win32' ? roaming : env.XDG_DATA_HOME ?? path.join(home, '.local', 'share');
  const looked = new Set(projects.flatMap((p) => [p, ...above(p, true)]));
  for (const e of listDir(path.join(data, 'devin'))) addInstalled(out, path.join(data, 'devin', e.name, 'plugins_cache'), user, looked);

  // Until 0.5.0 only one file of servers was read. See drift.js.
  const known = path.join(home, '.codeium', 'windsurf', 'mcp_config.json');
  for (const it of out.items) if (it.source !== known) it.track = 'desktop-apps';
  out.items = keepAll(out.items, (f) => path.relative(home, f).split(path.sep).join('/'));
  return out;
}

function addProject(out, dir, ctx) {
  const [now, before, older] = ['.devin', '.windsurf', '.cognition'].map((d) => path.join(dir, d));
  const main = isDir(now) ? now : older;
  addConfig(out, main, ctx);
  const hooks = ['hooks.v1.json', 'hooks.json'].map((f) => path.join(main, f)).find(exists);
  if (hooks) addHooks(out, hooks, ctx, (c) => object(c.hooks ?? c));
  addHooks(out, path.join(before, 'hooks.json'), ctx);
  out.items.push(...instructionItems(dir, RULES, ctx));
  for (const d of [now, before]) {
    addRules(out, d, ctx);
    out.items.push(...markdownItems(path.join(d, 'workflows'), 'command', ctx));
  }
  for (const d of [now, before, older, path.join(dir, '.codeium')]) out.items.push(...skillsIn(path.join(d, 'skills'), ctx));
  for (const d of [now, older, path.join(dir, '.agents')]) out.items.push(...subagents(path.join(d, 'agents'), ctx));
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
  for (const end of ['', '.local']) {
    addServers(out, path.join(dir, `mcp_config${end}.json`), ctx);
    const file = path.join(dir, `config${end}.json`);
    const cfg = load(out, file, ctx);
    if (!cfg) continue;
    if (!end) own = cfg;
    out.items.push(...mcpServerItems(cfg.mcpServers, { ...ctx, source: file })); // before version 3000.3
    out.items.push(...hookItems(hookMap(cfg.hooks), { ...ctx, source: file, home: out.home, cwd: ctx.project ?? undefined }));
    // A repository can have Devin install plugins.
    for (const p of ctx.project ? list(cfg.requiredPlugins) : []) {
      const near = typeof p === 'string' && /^\.\.?[\\/]/.test(p) ? inside(ctx.project, p) : null;
      if (near) {
        addPlugin(out, near, path.basename(near), p, ctx);
        continue;
      }
      const from = typeof p === 'string' ? p : p && typeof p === 'object' ? JSON.stringify(p) : null;
      const name = typeof p === 'string' ? p : [p?.repo ?? p?.url, p?.path].filter((x) => typeof x === 'string').join('#');
      if (from && name) out.items.push(makeItem({ ...ctx, kind: 'plugin', name: `${name} (required)`, source: file, hashInput: { from }, details: { version: p.sha ?? p.ref ?? null, from } }));
    }
    const allow = strings(object(cfg.permissions).allow).map((r) => r.trim());
    const mine = !ctx.project; // a project file can only hold permissions
    out.settings.push({ ...ctx, source: file, data: {
      allow, mode: mine ? cfg.permission_mode : null, remote: mine && cfg.local_tools_bypass_permissions === true,
      wide: allow.filter((r) => coversHome(writeFolder(r, out.home), out.home)),
    } });
  }
  return own;
}

/** "Write(~/**)" is about "~", and "Write(/**)" about the whole drive the home folder is on. */
function writeFolder(rule, home) {
  const glob = rule.match(/^Write\((.*)\)$/i)?.[1].trim() ?? '';
  return glob.startsWith('/') && !glob.replace(/[/*]/g, '') ? path.parse(home).root : glob.replace(/[\\/]\*+$/, '');
}

/** What "devin plugins install" and required plugins leave behind: installed.json says which count. */
function addInstalled(out, base, user, projects) {
  const wanted = list(load(out, path.join(base, 'installed.json'), user)?.requirements).filter((r) => r?.spec && typeof r.spec === 'object');
  if (!wanted.length) return;
  const resolved = list(load(out, path.join(base, 'resolved.json'), user)?.resolutions);
  const seen = new Set();
  for (const { spec, origin } of wanted) {
    const repo = origin?.scope === 'repo' ? origin.root : null;
    if (origin?.scope === 'repo' && !projects.has(repo)) continue; // counts in that repository only
    const from = [spec.repo ?? spec.url ?? spec.path, spec.url || spec.repo ? spec.path : null].filter((x) => typeof x === 'string').join('#');
    const sha = resolved.find((r) => identity(r?.spec) === identity(spec) && r.resolved?.sha)?.resolved.sha;
    const dir = spec.source === 'local' ? spec.path : contentFolder(path.join(base, 'cache'), from, sha);
    if (!from || seen.has(`${repo} ${from}`) || typeof dir !== 'string') continue;
    seen.add(`${repo} ${from}`);
    addPlugin(out, dir, from.split(/[\\/#]/).at(-1).replace(/\.git$/, ''), from, repo ? { ...user, scope: 'project', project: repo } : user);
  }
}

const identity = (spec) => JSON.stringify(['source', 'repo', 'url', 'path', 'ref', 'sha'].map((k) => spec?.[k] ?? null));

/** cache/<address, with other characters as "_">-<hash>/<commit>/ */
function contentFolder(cache, from, sha) {
  if (typeof sha !== 'string' || !/^[0-9a-f]{7,64}$/.test(sha)) return null;
  const plain = (s) => s.toLowerCase().replace(/^\w+:\/\//, '').replace(/\.git(?=#|_|$)/, '').replace(/[^a-z0-9]/g, '');
  const found = listDir(cache).filter((e) => isDir(path.join(cache, e.name, sha)));
  const match = found.find((e) => plain(e.name.replace(/-[0-9a-f]+$/, '')).endsWith(plain(from))) ?? (found.length === 1 ? found[0] : null);
  return match && path.join(cache, match.name, sha);
}

function addPlugin(out, root, folder, from, ctx) {
  if (!isDir(root) || out.items.some((it) => it.kind === 'plugin' && it.details.installPath === root && it.project === ctx.project)) return;
  const file = MANIFESTS.map((f) => path.join(root, f)).find(exists);
  const manifest = (file && load(out, file, ctx)) || {};
  const name = typeof manifest.name === 'string' && manifest.name ? manifest.name : folder;
  const details = { version: manifest.version ?? null, installPath: root, from };
  out.items.push(makeItem({ ...ctx, kind: 'plugin', name, source: file ?? root, hashInput: details, details }));

  // These two name files, alone or besides the usual ones.
  const files = (key, usual) => (manifest[key]?.exclusive === true && Array.isArray(manifest[key].paths) ? [] : usual);
  const named = (key) => (Array.isArray(manifest[key]?.paths) ? strings(manifest[key].paths) : manifest[key]);
  const hooks = [named('hooks')].flat().filter((x) => typeof x === 'string');
  addPluginContents(out, root, name, ctx, { ...manifest, hooks, mcpServers: named('mcpServers') }, file, {
    dirs: true, both: true, cwd: true, commands: [], agents: [], agentExt: MARKDOWN, rules: ['rules'], ruleExt: MARKDOWN,
    hookFiles: files('hooks', ['hooks.json', 'hooks/hooks.json']),
    mcpFiles: files('mcpServers', file === path.join(root, 'plugin.json') ? ['.mcp.json', 'mcp.json'] : ['.mcp.json']),
    vars: { CLAUDE_PLUGIN_ROOT: root, PLUGIN_ROOT: root },
  });
  out.items.push(...subagents(path.join(root, 'agents'), ctx, `${name}/`), ...instructionItems(root, ['AGENTS.md', ...RULES], ctx, `${name}/`));
}

function addRules(out, dir, ctx) {
  out.items.push(...markdownItems(path.join(dir, 'rules'), 'instructions', ctx, 'rules/', MARKDOWN));
  const newer = path.basename(dir) === '.windsurf' && exists(path.join(path.dirname(dir), '.devin', 'global_rules.md'));
  if (!newer) out.items.push(...instructionItems(dir, ['global_rules.md'], ctx));
}

/** <name>.md, or <name>/AGENT.md. */
function subagents(dir, ctx, prefix = '') {
  return listDir(dir).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (!isDir(full)) return e.name.endsWith('.md') ? markdownItems(full, 'subagent', ctx, prefix, MARKDOWN) : [];
    const file = SUBAGENT.map((f) => path.join(full, f)).find(exists);
    return file ? markdownItems(file, 'subagent', ctx).map((it) => makeItem({ ...it, name: prefix + e.name, hashInput: it.hash })) : [];
  });
}

function addOpencode(out, file, ctx) {
  // Version 2 of OpenCode keeps its servers one level down, in "servers".
  const servers = Object.entries(object(load(out, file, ctx)?.mcp)).filter(([name, s]) => name !== 'servers' || object(s).command || object(s).url).map(([name, s]) => {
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
