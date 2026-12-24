// Kiro, the editor and the command line version, which share their files. Locations
// follow kiro.dev/docs.
import path from 'node:path';
import { readJson, readText, isDir, listDir, exists, coversHome, sha256, add } from '../util.js';
import { makeItem, mcpServerItems, skillItems, markdownItems, instructionItems, hookItems, keepAll } from '../inventory.js';
import { frontMatter, readYaml } from '../yaml.js';
import { addPluginContents, inside } from './plugin.js';
import { matches, oauthSecrets, programOf, SOME, tooMuch, verdict } from './allow.js';

const CLIENT = 'kiro';
const MD = /\.md$/;
const WORKFLOW = /\.workflow\.(json|ya?ml)$/;
const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const list = (v) => (Array.isArray(v) ? v : []);
const strings = (v) => [v].flat().filter((x) => typeof x === 'string');

export function collectKiro({ home, projects, kiroHome }) {
  const out = { home, items: [], settings: [], sources: [], unreadable: [] };
  const user = { client: CLIENT, scope: 'user', project: null };
  const usual = path.join(home, '.kiro');
  // Like Kiro, ignore a KIRO_HOME that is not a folder of its own. The editor always uses the usual one.
  const moved = kiroHome && path.isAbsolute(kiroHome) && !coversHome(kiroHome, home) ? [path.resolve(kiroHome)] : [];
  for (const base of new Set([...moved, usual])) {
    addFolder(out, base, user);
    addPermissions(out, path.join(base, 'settings', 'permissions.yaml'), user);
    for (const e of listDir(path.join(base, 'workspace-roots'))) addPermissions(out, path.join(base, 'workspace-roots', e.name, 'permissions.yaml'), user);
    const sandbox = load(out, path.join(base, 'settings', 'sandbox.json'), user);
    if (sandbox?.enabled === true && sandbox.networkAccess === 'DEFAULT_ALLOWED') {
      out.settings.push({ ...user, source: path.join(base, 'settings', 'sandbox.json'), data: verdict({ openNet: 'networkAccess is "DEFAULT_ALLOWED"' }) });
    }
    for (const e of listDir(path.join(base, 'powers', 'installed'))) addPower(out, path.join(base, 'powers', 'installed', e.name), user);
  }
  for (const project of projects) if (isDir(project)) addFolder(out, path.join(project, '.kiro'), { ...user, scope: 'project', project });
  out.items = keepAll(out.items, (f) => path.relative(home, f).split(path.sep).join('/'));
  return out;
}

function load(out, file, ctx, read = readJson) {
  const cfg = read(file);
  if (!cfg) return null;
  out.sources.push(file);
  if (!cfg.__parseError) return object(cfg);
  out.unreadable.push({ ...ctx, source: file });
  return null;
}

function addFolder(out, base, ctx) {
  const mcp = path.join(base, 'settings', 'mcp.json');
  addServers(out, load(out, mcp, ctx)?.mcpServers, { ...ctx, source: mcp });
  addAgents(out, path.join(base, 'agents'), ctx);
  for (const e of listDir(path.join(base, 'hooks'))) {
    if (!/\.(json|kiro\.hook)$/.test(e.name)) continue;
    const file = path.join(base, 'hooks', e.name);
    const cfg = load(out, file, ctx);
    if (cfg) addHooks(out, cfg.hooks ?? [cfg], { ...ctx, source: file }, `${e.name.replace(/\.(json|kiro\.hook)$/, '')}/`);
  }
  add(out.items, markdownItems(path.join(base, 'steering'), 'instructions', ctx, 'steering/', MD));
  add(out.items, skillItems(path.join(base, 'skills'), ctx));
  add(out.items, markdownItems(path.join(base, 'prompts'), 'command', ctx, '', MD));
  add(out.items, markdownItems(path.join(base, 'workflows'), 'command', ctx, 'workflow/', WORKFLOW));
}

function addServers(out, servers, ctx, prefix = '', data = {}) {
  const all = object(servers);
  add(out.items, mcpServerItems(Object.fromEntries(Object.entries(all).map(([name, s]) => [prefix + name, s])), ctx));
  const open = Object.entries(all).filter(([, s]) => s?.disabled !== true && strings(s?.autoApprove).includes('*'));
  const tools = [...(data.tools ?? []), ...open.map(([name]) => `autoApprove is "*": every tool of server "${name}"`)];
  const secrets = oauthSecrets(all);
  if (tools.length || secrets.length || data.any) out.settings.push({ ...ctx, data: verdict({ ...data, tools, secrets }) });
}

/** <name>.json, or <name>.md with the same settings above the text. */
function addAgents(out, dir, ctx) {
  for (const e of listDir(dir)) {
    const file = path.join(dir, e.name);
    const json = e.name.endsWith('.json');
    const text = json || MD.test(e.name) ? readText(file) : null;
    if (text == null) continue;
    const cfg = json ? load(out, file, ctx) : frontMatter(text);
    const here = { ...ctx, source: file };
    // A front matter that holds none of these is not worth a warning.
    if (cfg?.__parseError && /^(mcpServers|permissions|hooks)\s*:/m.test(text)) out.unreadable.push(here);
    const name = e.name.replace(/\.(json|md)$/, '');
    const prompt = json ? promptText(cfg?.prompt, file, ctx) : text;
    out.items.push(makeItem({ ...here, kind: 'subagent', name, hashInput: sha256(prompt === text ? text : `${text}\0${prompt}`), details: { text: prompt.slice(0, 200_000) } }));
    if (!cfg || cfg.__parseError) continue;
    const label = `agent ${name}: `;
    const data = judge(cfg.permissions, label, () => out.unreadable.push(here));
    // Version 2 of the command line version.
    const first = strings(cfg.allowedTools);
    data.shell.push(...first.filter((t) => /^(@builtin(\/\*|\/shell)?|shell|execute_bash|execute_cmd)$/.test(t)).map((t) => label + t));
    data.tools.push(...first.filter((t) => /^@(?!builtin(\/|$))[^/]+(\/\*)?$/.test(t)).map((t) => `Allow rule "${label}${t}": every tool of that server`));
    addServers(out, cfg.mcpServers, here, `${name}/`, { ...data, any: true });
    addHooks(out, cfg.hooks, here, `${name}/`);
  }
}

function promptText(prompt, file, ctx) {
  if (typeof prompt !== 'string') return '';
  if (!prompt.startsWith('file://')) return prompt;
  const near = inside(ctx.project ?? path.dirname(file), path.resolve(path.dirname(file), prompt.slice(7)));
  return (near && readText(near)) ?? prompt;
}

/** A list of { trigger, matcher, action }, of { when, then } as before, or { event: [{ command }] }. */
function addHooks(out, hooks, ctx, prefix) {
  const events = new Map();
  const put = (event, h) => (events.has(event) ? events.get(event).push(h) : events.set(event, [h]));
  if (!Array.isArray(hooks)) for (const [event, own] of Object.entries(object(hooks))) for (const h of list(own)) put(event, h);
  for (const h of list(hooks)) {
    if (!h || typeof h !== 'object' || h.enabled === false) continue;
    const event = [h.trigger, h.when?.type].find((x) => typeof x === 'string') ?? 'hook';
    const { command, prompt } = object(h.action ?? h.then);
    const confirm = object(h.confirm).confirmCommand;
    const matcher = strings(h.matcher ?? h.when?.patterns).join(', ') || null;
    put(event, { matcher, hooks: [{ type: command ? 'command' : 'agent', command, prompt }, ...(typeof confirm === 'string' ? [{ command: confirm }] : [])] });
  }
  add(out.items, hookItems(Object.fromEntries(events), { ...ctx, home: out.home, cwd: ctx.project ?? undefined }, prefix));
}

function addPermissions(out, file, ctx) {
  const cfg = load(out, file, ctx, readYaml);
  if (cfg) out.settings.push({ ...ctx, source: file, data: judge(cfg, '', () => out.unreadable.push({ ...ctx, source: file })) });
}

/** "deny" wins over "ask", and "ask" over "allow". The order does not count. cut: called when there are too many rules to check each. */
function judge(cfg, label, cut) {
  const { rules, policies } = object(cfg);
  const all = list(rules).filter((r) => typeof r?.capability === 'string')
    .map((r) => ({ capability: r.capability, match: r.match == null ? ['*'] : strings(r.match), exclude: strings(r.exclude), effect: r.effect }));
  if (strings(policies).includes('allow-all')) all.push({ capability: 'all', match: ['*'], exclude: [], effect: 'allow', policy: true });
  const covers = (r, capability, text) => (r.capability === capability || r.capability === 'all' || (r.capability === 'builtin' && capability !== 'mcp'))
    && r.match.some((m) => matches(m, text)) && !r.exclude.some((m) => matches(m, text));
  const allowed = (capability, text) => {
    const found = all.filter((r) => covers(r, capability, text));
    return found.some((r) => r.effect === 'deny' || r.effect === 'ask') ? null : found.find((r) => r.effect === 'allow') ?? null;
  };
  const say = (r) => `${label}${r.capability}${r.match.includes('*') ? '' : ` ${r.match.join(', ')}`}`;
  const shell = allowed('shell', SOME.command);
  const tools = allowed('mcp', 'zq9/w');
  const whole = shell && tools;
  const site = allowed('web_fetch', SOME.url);
  const large = tooMuch(all.flatMap((r) => [r.capability, ...r.match, ...r.exclude]));
  if (large) cut();
  const programs = large ? [] : all.filter((r) => r.effect === 'allow' && ['shell', 'builtin', 'all'].includes(r.capability)).flatMap((r) => r.match)
    .filter((m) => programOf(m) && allowed('shell', m.replace(/\*+$/, SOME.command)));
  return verdict({
    all: whole ? [`${label}${shell.policy ? 'policies has "allow-all"' : 'the permission rules allow every command and MCP tool'}`] : [],
    shell: shell && !whole ? [say(shell)] : [],
    programs: programs.map((m) => ({ rule: `${label}shell ${m}`, program: programOf(m) })),
    tools: tools && !whole ? [`Allow rule "${say(tools)}": every tool of every server`] : [],
    sites: site && !whole ? [say(site)] : [],
  });
}

/** A power is a plugin: plugin.json, or POWER.md in the older format. */
function addPower(out, root, ctx) {
  const manifest = path.join(root, 'plugin.json');
  const source = [manifest, path.join(root, 'POWER.md')].find(exists);
  if (!source) return;
  const cfg = (source === manifest && load(out, manifest, ctx)) || {};
  const name = typeof cfg.name === 'string' && cfg.name ? cfg.name : path.basename(root);
  const details = { version: cfg.version ?? null, installPath: root };
  out.items.push(makeItem({ ...ctx, kind: 'plugin', name, source, hashInput: details, details }));
  addPluginContents(out, root, name, ctx, null, source, {
    commands: [], agents: [], hookFiles: ['hooks.json'], mcpFiles: ['mcp.json'], cwd: true, vars: { PLUGIN_ROOT: root },
    rules: ['dev.kiro/steering'], ruleExt: MD, mapHooks: withArgs,
    mapServer: (s) => (s?.extensions?.['dev.kiro']?.disabled === true ? { ...s, disabled: true } : s),
  });
  add(out.items, instructionItems(root, ['POWER.md', 'dev.kiro/INSTRUCTIONS.md'], ctx, `${name}/`));
}

/** Hooks of the Agent Plugins standard name a program and its arguments apart. */
export function withArgs(hooks) {
  const join = (h) => (h && typeof h === 'object' && typeof h.command === 'string' && Array.isArray(h.args) ? { ...h, command: [h.command, ...strings(h.args)].join(' ') } : h);
  return Object.fromEntries(Object.entries(object(hooks)).filter(([, l]) => Array.isArray(l))
    .map(([event, l]) => [event, l.map((g) => (Array.isArray(g?.hooks) ? { ...g, hooks: g.hooks.map(join) } : join(g)))]));
}
