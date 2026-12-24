import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { collectClaudeCode, claudeProjects } from './collectors/claude-code.js';
import { collectCodex, codexProjects } from './collectors/codex.js';
import { collectClaudeDesktop } from './collectors/claude-desktop.js';
import { collectDevin, EDITORS } from './collectors/devin.js';
import { collectCursor } from './collectors/cursor.js';
import { collectVscode, editorProjects, vscodeProjects } from './collectors/vscode.js';
import { collectGemini, geminiProjects } from './collectors/gemini.js';
import { collectCopilot, copilotProjects, collectShared } from './collectors/copilot.js';
import { collectOpencode } from './collectors/opencode.js';
import { collectKiro } from './collectors/kiro.js';
import { collectAntigravity, antigravityProjects } from './collectors/antigravity.js';
import { collectPublished } from './collectors/published.js';
import { unread, reading, add } from './util.js';
import { withServerScripts } from './inventory.js';
import { findFolders } from './instructions.js';
import { checkItem, checkSettings, finding, SEVERITIES } from './rules.js';
import { checkCombos } from './combo.js';
import { loadState, saveState, diff } from './drift.js';
import { findingKey, splitAccepted } from './accept.js';
import { checkServers, evaluate } from './live/index.js';
import { checkPackages } from './advisories.js';
import { checkPolicy, withLevels } from './policy.js';

const MAX_TRIES = 20;
const NEWER = ['editor-tasks', 'command-settings']; // looked at only since these versions, in every project

/** Seesby was called Strayload until 0.8.0. What a person approved then still counts, so its file stays in use. */
export function defaultStatePath(home) {
  const [file, old] = ['.seesby', '.strayload'].map((dir) => path.join(home, dir, 'state.json'));
  return !fs.existsSync(file) && fs.existsSync(old) ? old : file;
}

/**
 * Run a full local scan.
 * opts: { home, cwd, projects: extra dirs, platform, env, statePath, saveState: bool, allProjects: bool,
 *   published: also list plugins and skills cwd holds for others, policy: from readPolicy }
 */
export function scan(opts = {}) {
  return report(collect(opts), opts);
}

/** Same as scan(), and also asks each MCP server for its tools. */
export const scanLive = (opts = {}) => scanOnline({ ...opts, live: true });

/**
 * A scan that also uses the network. Extra opts:
 * { live: ask MCP servers for their tools, liveNet: bool, liveTimeout: ms, onStart(servers) }
 * { advisories: look packages up on osv.dev, osvUrl, onAsk(packages) }
 */
export async function scanOnline(opts = {}) {
  const c = collect(opts);
  const advisories = opts.advisories ? await checkPackages(c.items, { url: opts.osvUrl, onAsk: opts.onAsk }) : null;
  if (!opts.live) return report(c, opts, null, advisories);
  // --live-net starts what npx downloads. Never start a package that is known to be malicious.
  const bad = new Set(advisories?.findings.filter(([f]) => f.rule === 'SL080').map(([, item]) => item));
  const items = c.items.filter((i) => !bad.has(i));
  opts.onStart?.(items.filter((i) => i.kind === 'mcp-server' && !i.details.disabled));
  const live = await checkServers(items, {
    home: c.home, platform: opts.platform ?? process.platform, pathVar: c.env.PATH ?? process.env.PATH ?? '/usr/bin:/bin',
    net: opts.liveNet, timeout: opts.liveTimeout,
  });
  return report(c, opts, live, advisories);
}

/**
 * Runs a collector. When it fails, it runs again without the file it read last, so that one
 * odd file does not stop the scan or hide the rest. The report names the file.
 */
function careful(client, run, empty, skipped) {
  let result = empty;
  for (let tries = 0; tries < MAX_TRIES; tries++) {
    reading.file = null;
    try {
      result = run();
      break;
    } catch (e) {
      if (!reading.file) throw e; // not about a file
      unread.add(reading.file);
    }
  }
  for (const f of unread) if (!skipped.has(f)) skipped.set(f, client);
  return result;
}

function collect(opts) {
  unread.clear();
  const skipped = new Map(); // file: the agent it belongs to
  const home = opts.home ?? os.homedir();
  const cwd = opts.cwd ?? process.cwd();
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const codexHome = env.CODEX_HOME && !opts.home ? env.CODEX_HOME : undefined;
  const geminiHome = env.GEMINI_CLI_HOME && !opts.home ? env.GEMINI_CLI_HOME : undefined;
  const cursorConfig = opts.home ? undefined : env.CURSOR_CONFIG_DIR || (env.XDG_CONFIG_HOME && path.join(env.XDG_CONFIG_HOME, 'cursor'));
  const copilotHome = env.COPILOT_HOME && !opts.home ? env.COPILOT_HOME : undefined;

  const opencodeConfig = opts.home ? undefined : env.OPENCODE_CONFIG_DIR || (env.XDG_CONFIG_HOME && path.join(env.XDG_CONFIG_HOME, 'opencode'));
  const opencodeFile = opts.home ? undefined : env.OPENCODE_CONFIG;
  const kiroHome = opts.home ? undefined : env.KIRO_HOME;

  // Projects: the current folder, any given, and (by default) every folder the
  // agents themselves remember.
  const projectSet = new Set([path.resolve(cwd), ...(opts.projects ?? []).map((p) => path.resolve(p))]);
  if (opts.allProjects !== false) {
    for (const p of careful('claude-code', () => claudeProjects(home), [], skipped)) projectSet.add(path.resolve(p));
    for (const p of careful('codex', () => codexProjects(home, codexHome), [], skipped)) projectSet.add(path.resolve(p));
    for (const p of careful('gemini', () => geminiProjects(geminiHome ?? home), [], skipped)) projectSet.add(path.resolve(p));
    for (const p of careful('copilot', () => copilotProjects(home, copilotHome), [], skipped)) projectSet.add(path.resolve(p));
  }
  // Older versions did not look in folders only an editor, or an agent added later, knows. See drift.js.
  const via = new Map();
  if (opts.allProjects !== false) {
    const editors = { cursor: () => editorProjects('Cursor', { home, platform, env }), vscode: () => vscodeProjects({ home, platform, env }), 'desktop-apps': () => EDITORS.flatMap((app) => editorProjects(app, { home, platform, env })), antigravity: () => antigravityProjects(home) };
    for (const [track, find] of Object.entries(editors)) {
      for (const p of careful(track === 'desktop-apps' ? 'windsurf' : track, find, [], skipped).map((f) => path.resolve(f))) {
        if (!projectSet.has(p)) via.set(p, track);
        projectSet.add(p);
      }
    }
  }
  projectSet.delete(path.resolve(home)); // home is user scope, not a project
  const projects = [...projectSet].sort();

  const { folders, cut } = findFolders(projects);
  const ctx = { home, folders, projects, platform, env, codexHome, geminiHome, copilotHome, cursorConfig, opencodeConfig, opencodeFile, kiroHome, allProjects: opts.allProjects };
  const none = { items: [], settings: [], sources: [], unreadable: [] };
  const run = ([client, collector]) => careful(client, () => collector(ctx), none, skipped);
  const parts = [['claude-code', collectClaudeCode], ['codex', collectCodex], ['gemini', collectGemini], ['copilot', collectCopilot], ['cursor', collectCursor], ['vscode', collectVscode], ['claude-desktop', collectClaudeDesktop], ['windsurf', collectDevin], ['shared', collectShared]].map(run);

  for (const later of [['opencode', collectOpencode], ['kiro', collectKiro], ['antigravity', collectAntigravity]]) {
    const more = run(later);
    const broken = new Set(parts.flatMap((p) => p.unreadable).map((u) => u.source));
    parts.push({ ...more, items: unlisted(more.items, parts), unreadable: more.unreadable.filter((u) => !broken.has(u.source) && broken.add(u.source)) });
  }

  if (opts.published) parts.push(careful('published', () => collectPublished({ home, root: path.resolve(cwd) }, parts.flatMap((p) => p.items)), none, skipped));
  const told = new Set(parts.flatMap((p) => p.unreadable).map((u) => u.source));
  const rest = [...skipped].filter(([f]) => !told.has(f)).map(([source, client]) => {
    const project = projects.find((p) => within(source, p)) ?? null;
    return { client, scope: project ? 'project' : 'user', project, source };
  });
  parts.push({ ...none, unreadable: rest });

  const found = parts.flatMap((p) => p.items);
  const known = found.filter((i) => i.kind === 'plugin' && i.tree && i.details.installPath).map((i) => i.details.installPath);
  const items = dedupe(found).map((it) => withServerScripts(it, { home, known }));
  for (const it of items) for (const [p, track] of via) if (it.project && within(it.project, p) && !NEWER.includes(it.track)) it.track = track;
  // Files in the folders above such a project came with it, unless another project already led there.
  const before = projects.filter((p) => !via.has(p));
  for (const it of items) {
    if (!it.project || it.track || before.some((p) => within(p, it.project))) continue;
    const under = [...via].find(([p]) => within(p, it.project));
    if (under) it.track = under[1];
  }
  return { home, env, projects, cut, parts, items };
}

function report({ home, projects, cut, parts, items }, opts, liveResults, advisories) {
  const settings = parts.flatMap((p) => p.settings);
  const sources = [...new Set(parts.flatMap((p) => p.sources))].sort();

  const keys = new Map();
  const keyed = (check) => (about) => safely(check, about).map((f) => {
    keys.set(f, findingKey(f, about));
    return f;
  });
  const { policy } = opts;
  const found = [
    ...settings.flatMap(keyed(checkSettings)),
    ...items.flatMap(keyed(checkItem)),
    ...(policy ? items.flatMap((i) => checkPolicy(i, policy)) : []),
    ...[...checkCombos(items, settings), ...(advisories?.findings ?? [])].map(([f, about]) => (keys.set(f, findingKey(f, about)), f)),
    ...parts.flatMap((p) => p.unreadable).map((u) => finding('SL050', u, 'The file has a syntax error or holds too much, so not all of it was checked.')),
  ];

  const statePath = opts.statePath ?? defaultStatePath(home);
  const prev = loadState(statePath);
  const drift = diff(prev, items, { projects });
  add(found, drift.findings);

  // A scan without --live keeps what was approved live for servers still on the list.
  const ids = new Set([...items.map((i) => i.id), ...Object.keys(drift.approved)]);
  const prevLive = Object.fromEntries(Object.entries(prev?.live ?? {}).filter(([id]) => ids.has(id)));
  const live = liveResults ? evaluate(liveResults, prevLive) : null;
  if (live) add(found, live.findings);
  const all = policy ? found.map((f) => {
    const w = withLevels(f, policy);
    if (keys.has(f)) keys.set(w, keys.get(f));
    return w;
  }) : found;
  const { shown: findings, hidden: accepted, open } = splitAccepted(all, keys, prev?.accepted);
  if (opts.saveState !== false) saveState(statePath, drift, { live: { ...prevLive, ...live?.state }, livePending: live?.pending, findings: open, accepted: prev?.accepted });

  findings.sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || a.rule.localeCompare(b.rule));

  const counts = Object.fromEntries(SEVERITIES.map((s) => [s, findings.filter((f) => f.severity === s).length]));
  return {
    tool: 'seesby',
    scannedAt: new Date().toISOString(),
    home,
    projects,
    notFullySearched: cut,
    sources,
    items,
    findings,
    accepted,
    counts,
    ...(live ? { live: { network: !!opts.liveNet, servers: live.summary } } : {}),
    ...(advisories ? { advisories: { source: 'osv.dev', packages: advisories.summary } } : {}),
    drift: { baseline: drift.baseline, saved: opts.saveState !== false, previousScan: drift.previousScan ?? null, added: drift.added.length, changed: drift.changed.length, removed: drift.removed.length },
  };
}

/** Whether folder or file p is dir or in it. */
const within = (p, dir) => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

/** One item with odd values must not stop the report. */
function safely(check, about) {
  try {
    return check(about);
  } catch {
    return [finding('SL050', about, 'It has values that Seesby cannot read, so it was not checked.')];
  }
}

/** Agents read each other's files. One that an agent before this one lists is not listed again. */
function unlisted(items, parts) {
  // One file may hold many servers. Devin lists those of OpenCode as "opencode/<name>".
  const key = (i, prefix = '') => JSON.stringify([i.kind, i.source, i.kind === 'mcp-server' ? prefix + i.name : null]);
  const before = new Set(parts.flatMap((p) => p.items).map((i) => key(i)));
  return items.filter((i) => !before.has(key(i, `${i.client}/`)));
}

function dedupe(items) {
  const map = new Map();
  for (const it of items) if (!map.has(it.id)) map.set(it.id, it);
  return [...map.values()];
}
