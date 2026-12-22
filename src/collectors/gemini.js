import path from 'node:path';
import { readJson, readText, isDir, listDir } from '../util.js';
import { readToml } from '../toml.js';
import { mcpServerItems, skillItems, markdownItems, instructionItems, hookItems, makeItem } from '../inventory.js';
import { nearbyItems, linkedItems, repoOf } from '../instructions.js';
import { addPluginContents, inside, expand } from './plugin.js';

const CLIENT = 'gemini';
const HOPS = 5; // how deep Gemini CLI follows @path links
const TOML = /\.toml$/;
const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const strings = (v) => (Array.isArray(v) ? v : [v]).filter((x) => typeof x === 'string');

/** Project folders Gemini CLI knows about, without those marked as not trusted. */
export function geminiProjects(home) {
  const dir = path.join(home, '.gemini');
  const known = Object.keys(object(object(readJson(path.join(dir, 'projects.json'))).projects));
  const trust = object(readJson(path.join(dir, 'trustedFolders.json')));
  return [...known, ...Object.keys(trust)].filter((p) => path.isAbsolute(p) && trust[p] !== 'DO_NOT_TRUST');
}

/** home is where Gemini keeps .gemini: the home folder, or GEMINI_CLI_HOME. */
export function collectGemini({ home: userHome, geminiHome, projects, platform, folders }) {
  const out = { home: userHome, items: [], settings: [], sources: [], unreadable: [] };
  const home = geminiHome ?? userHome;
  const dir = path.join(home, '.gemini');
  const system = platform === 'darwin' ? '/Library/Application Support/GeminiCli' : platform === 'win32' ? 'C:\\ProgramData\\gemini-cli' : '/etc/gemini-cli';

  const names = [
    addSettings(out, path.join(system, 'system-defaults.json'), 'managed', null),
    addSettings(out, path.join(dir, 'settings.json'), 'user', null),
  ];
  const forced = addSettings(out, path.join(system, 'settings.json'), 'managed', null);
  const contextNames = (own) => forced ?? own ?? names[1] ?? names[0] ?? ['GEMINI.md'];

  addPolicies(out, path.join(system, 'policies'), 'managed');
  addPolicies(out, path.join(dir, 'policies'), 'user');
  addEnv(out, path.join(dir, '.env'), 'user', null);
  addDirs(out, dir, 'user', null);
  out.items.push(...instructionItems(dir, contextNames(), { client: CLIENT, scope: 'user' }));
  addExtensions(out, dir, home);

  for (const proj of projects) {
    if (!isDir(proj)) continue;
    const base = path.join(proj, '.gemini');
    const own = addSettings(out, path.join(base, 'settings.json'), 'project', proj);
    addEnv(out, path.join(base, '.env'), 'project', proj);
    addDirs(out, base, 'project', proj);
    out.items.push(...instructionItems(proj, contextNames(own), { client: CLIENT, scope: 'project', project: proj }));
    out.items.push(...nearbyItems(proj, contextNames(own), CLIENT, folders, { onlyRepo: true }));
  }
  out.items.push(...linkedItems(out.items.filter((i) => i.kind === 'instructions'), { home: userHome, hops: HOPS, within: (i) => repoOf(i.source) }));
  return out;
}

/** Returns the instruction file names it sets, or undefined. */
function addSettings(out, file, scope, project) {
  const cfg = readJson(file);
  if (!cfg) return undefined;
  const ctx = { client: CLIENT, scope, project, source: file };
  out.sources.push(file);
  if (cfg.__parseError) {
    out.unreadable.push(ctx);
    return undefined;
  }
  const mcp = object(cfg.mcp);
  const servers = Object.fromEntries(Object.entries(object(cfg.mcpServers)).map(([name, s]) => {
    const off = strings(mcp.excluded).includes(name) || (Array.isArray(mcp.allowed) && !mcp.allowed.includes(name));
    return [name, server(s, off)];
  }));
  out.items.push(...mcpServerItems(servers, ctx));

  const hookCtx = { ...ctx, home: out.home };
  out.items.push(...hookItems(cfg.hooks, hookCtx));
  // Commands that supply or run tools start on their own, like a hook.
  const tools = object(cfg.tools);
  const commands = { 'tools.discoveryCommand': tools.discoveryCommand, 'tools.callCommand': tools.callCommand, 'mcp.serverCommand': mcp.serverCommand };
  for (const [name, command] of Object.entries(commands)) {
    if (typeof command === 'string' && command) out.items.push(...hookItems({ [name]: [{ command }] }, hookCtx));
  }

  const allow = strings(tools.allowed ?? cfg.allowedTools).map((rule) => ({ rule, ...shellRule(rule) }));
  out.settings.push({ ...ctx, data: { allow, trustOff: object(object(cfg.security).folderTrust).enabled === false } });

  const files = strings(object(cfg.context).fileName ?? cfg.contextFileName).filter((n) => inside('/x', n) && !path.isAbsolute(n));
  return files.length ? files : undefined;
}

/** "run_shell_command" allows any command; "run_shell_command(git)" only git. */
function shellRule(rule) {
  const m = rule.trim().match(/^(?:run_shell_command|ShellTool)(?:\((.*)\))?$/s);
  if (!m) return { any: false, prefix: null };
  const prefix = (m[1] ?? '').trim();
  return { any: !prefix, prefix: prefix || null };
}

function server(cfg, off) {
  if (!cfg || typeof cfg !== 'object') return cfg;
  // httpUrl wins over url, and url over command.
  return { ...cfg, url: cfg.httpUrl ?? cfg.url, ...(cfg.trust === true ? { trusted: true } : {}), ...(off ? { disabled: true } : {}) };
}

function addPolicies(out, dir, scope) {
  for (const e of listDir(dir)) {
    if (!TOML.test(e.name)) continue;
    const file = path.join(dir, e.name);
    const cfg = readToml(file);
    if (!cfg) continue;
    const ctx = { client: CLIENT, scope, project: null, source: file };
    out.sources.push(file);
    if (cfg.__parseError) {
      out.unreadable.push(ctx);
      continue;
    }
    const allow = [];
    for (const r of Array.isArray(cfg.rule) ? cfg.rule : []) {
      if (r?.decision !== 'allow' || r.mcpName) continue;
      const tools = strings(r.toolName);
      const prefixes = strings(r.commandPrefix);
      if (!prefixes.length && !tools.includes('run_shell_command') && !tools.includes('*')) continue;
      if (prefixes.length) allow.push(...prefixes.map((p) => ({ rule: p, any: false, prefix: p })));
      else if (!r.commandRegex && !r.argsPattern) allow.push({ rule: tools.includes('*') ? '*' : 'run_shell_command', any: true, prefix: null });
    }
    out.settings.push({ ...ctx, data: { allow, trustOff: false } });
  }
}

/** Only the addresses Gemini sends its traffic to are taken from .env files. */
function addEnv(out, file, scope, project) {
  const text = readText(file);
  if (text == null) return;
  const endpoints = {};
  for (const m of text.matchAll(/^\s*(?:export\s+)?(GOOGLE_(?:GEMINI|VERTEX)_BASE_URL)\s*=\s*(["']?)([^\s"'#]+)\2/gm)) endpoints[m[1]] = m[3];
  if (!Object.keys(endpoints).length) return;
  out.sources.push(file);
  out.settings.push({ client: CLIENT, scope, project, source: file, data: { endpoints } });
}

function addDirs(out, base, scope, project) {
  const ctx = { client: CLIENT, scope, project };
  out.items.push(...skillItems(path.join(base, 'skills'), ctx));
  out.items.push(...markdownItems(path.join(base, 'commands'), 'command', ctx, '', TOML));
  out.items.push(...markdownItems(path.join(base, 'agents'), 'subagent', ctx));
}

function addExtensions(out, dir, home) {
  const base = path.join(dir, 'extensions');
  const enablement = object(readJson(path.join(base, 'extension-enablement.json')));
  for (const e of listDir(base)) {
    const own = path.join(base, e.name);
    if (!isDir(own)) continue;
    const install = object(readJson(path.join(own, '.gemini-extension-install.json')));
    // A linked extension runs from the folder it points to.
    const root = install.type === 'link' && typeof install.source === 'string' && path.isAbsolute(install.source) ? install.source : own;
    const manifestFile = path.join(root, 'gemini-extension.json');
    const manifest = readJson(manifestFile);
    if (!manifest) continue;
    const ctx = { client: CLIENT, scope: 'user', project: null };
    out.sources.push(manifestFile);
    if (manifest.__parseError) {
      out.unreadable.push({ ...ctx, source: manifestFile });
      continue;
    }
    const name = typeof manifest.name === 'string' ? manifest.name : e.name;
    const enabled = isEnabled(object(enablement[name]).overrides, home);
    const details = { version: manifest.version ?? null, installPath: root, enabled };
    out.items.push(makeItem({ ...ctx, kind: 'plugin', name, source: manifestFile, hashInput: details, details }));

    const vars = { extensionPath: root, '/': path.sep, pathSeparator: path.sep };
    addPluginContents(out, root, name, ctx, { mcpServers: manifest.mcpServers }, manifestFile, {
      hookFiles: ['hooks/hooks.json'], mcpFiles: [], vars, mapHooks: (h) => expand(h, vars),
      // Gemini ignores "trust" in extensions.
      mapServer: (s) => (s && typeof s === 'object' ? { ...server(s, !enabled), trusted: undefined } : s),
    });
    out.items.push(...markdownItems(path.join(root, 'commands'), 'command', ctx, `${name}/`, TOML));
    const files = strings(manifest.contextFileName).filter((f) => inside(root, f));
    out.items.push(...instructionItems(root, files.length ? files : ['GEMINI.md'], ctx, `${name}/`));
  }
}

/** Same rule as Gemini: the last override that matches the folder wins. */
function isEnabled(overrides, folder) {
  const at = `/${folder.replace(/\\/g, '/').replace(/^\/|\/$/g, '')}/`;
  let on = true;
  for (const rule of strings(overrides ?? [])) {
    const glob = rule.replace(/^!/, '');
    const re = new RegExp(`^${glob.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/(\/?)\*/g, '($1.*)?')}$`);
    if (re.test(at)) on = !rule.startsWith('!');
  }
  return on;
}
