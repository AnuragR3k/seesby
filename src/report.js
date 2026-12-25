import { tilde, cleanName, shortName } from './util.js';
import { canAccept } from './accept.js';
import { redact, redactArgs } from './rules.js';
import { powerText, serverPowers } from './combo.js';
import { aLetter, gradeOf } from './grade.js';

/** Public view of an item: no env/header values, no file contents. */
export function publicItem(it) {
  const d = it.details ?? {};
  const out = { id: it.id, client: it.client, scope: it.scope, project: it.project, kind: it.kind, name: it.name, source: it.source, hash: it.hash };
  if (it.kind === 'mcp-server') {
    Object.assign(out, {
      transport: d.transport,
      command: d.command ? redact(d.command) : d.command,
      args: redactArgs(d.args ?? []),
      url: d.url ? safeUrl(d.url) : null,
      envKeys: Object.keys(d.env ?? {}),
      headerKeys: Object.keys(d.headers ?? {}),
      disabled: d.disabled,
      ...(d.relayed ? { relayed: true } : {}),
      powers: serverPowers(it),
    });
  } else if (it.kind === 'hook') {
    Object.assign(out, { event: d.event, matcher: d.matcher, command: d.command ? redact(d.command) : null, scripts: Object.keys(it.files ?? {}) });
  } else if (it.kind === 'plugin') {
    Object.assign(out, { version: d.version ?? null, enabled: d.enabled ?? true });
  }
  if (d.linkedFrom) out.linkedFrom = d.linkedFrom;
  return out;
}

function safeUrl(u) {
  try {
    const url = new URL(u);
    url.username = '';
    url.password = '';
    for (const k of [...url.searchParams.keys()]) url.searchParams.set(k, '…');
    url.hash = '';
    return redact(url.toString());
  } catch {
    return '[unparseable url]';
  }
}

export function toJson(result) {
  return JSON.stringify({ ...result, grade: gradeOf(result), items: result.items.map(publicItem) }, null, 2);
}

const ICON = { critical: '✖', high: '▲', medium: '●', low: '○', info: '·' };
const COLOR = { critical: '\x1b[1;31m', high: '\x1b[31m', medium: '\x1b[33m', low: '\x1b[36m', info: '\x1b[2m' };

const ORDER = ['critical', 'high', 'medium', 'low', 'info'];
export const CLIENTS = { antigravity: 'Antigravity', 'claude-code': 'Claude Code', 'claude-desktop': 'Claude Desktop', codex: 'Codex', copilot: 'GitHub Copilot', cursor: 'Cursor', gemini: 'Gemini CLI', kiro: 'Kiro', opencode: 'OpenCode', published: 'Published', shared: 'Shared', vscode: 'VS Code', windsurf: 'Devin (Windsurf)' };
// Signs that someone is attacking come before settings that make it easier.
const URGENT = ['SL080', 'SL063', 'SL042', 'SL022', 'SL021', 'SL040', 'SL013'];
const SHOWN = 5; // items listed for one rule below high, unless --verbose

const clean = (s) => cleanName(s, 4000);
const clientName = (c) => CLIENTS[c] ?? c;

/** Breaks a sentence over lines. Long words, such as addresses, stay whole. */
function wrap(text, indent, width) {
  const out = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line && indent.length + line.length + 1 + word.length > width) {
      out.push(indent + line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  return [...out, indent + line];
}

/** Findings grouped by rule, worst first: [{ rule, severity, title, fix, list }]. */
export function groupByRule(findings) {
  const groups = new Map();
  for (const f of findings) {
    if (!groups.has(f.rule)) groups.set(f.rule, { rule: f.rule, severity: f.severity, title: f.title, fix: f.fix, owasp: f.owasp, list: [] });
    groups.get(f.rule).list.push(f);
  }
  const rank = (g) => ORDER.indexOf(g.severity) * 100 + (URGENT.includes(g.rule) ? URGENT.indexOf(g.rule) : 50);
  return [...groups.values()].sort((a, b) => rank(a) - rank(b) || a.rule.localeCompare(b.rule));
}

const itemName = (f) => (f.item ? clean(shortName(f.item.slice(f.item.indexOf(':') + 1))) : null);

/** Each group with its files and items: { lines, hidden: findings below minSeverity }. */
export function findingLines(groups, { color, home: h = null, minSeverity = 'low', verbose, width, place = (f) => `${clientName(f.client)}${f.source ? `: ${clean(tilde(f.source, h))}` : ''}` }) {
  const c = (sev, s) => (color ? COLOR[sev] + s + '\x1b[0m' : s);
  const bold = (s) => (color ? '\x1b[1m' + s + '\x1b[0m' : s);
  const lines = [];
  const say = (text, indent) => lines.push(...wrap(text, indent, width));
  const shown = groups.filter((g) => ORDER.indexOf(g.severity) <= ORDER.indexOf(minSeverity));
  for (const g of shown) {
    lines.push(`  ${c(g.severity, ICON[g.severity] + ' ' + g.severity.toUpperCase())} ${g.rule} ${bold(g.title)}`);
    const all = verbose || ORDER.indexOf(g.severity) <= ORDER.indexOf('high');
    const list = all ? g.list : g.list.slice(0, SHOWN);
    let file = null;
    for (const f of list) {
      const at = place(f);
      if (at && at !== file) lines.push(`      ${at}`);
      file = at;
      say(clean(`${f.item ? `${itemName(f)}: ` : ''}${f.item ? f.detail.replace(/^Found: /, '') : f.detail}`), '        ');
    }
    const more = g.list.length - list.length;
    if (more) lines.push(`      ${more} more like this. Add --verbose to list them.`);
    say(`Fix: ${g.fix} (OWASP ${g.owasp})`, '      ');
    lines.push('');
  }
  return { lines, hidden: groups.filter((g) => !shown.includes(g)).reduce((n, g) => n + g.list.length, 0) };
}

export function toText(result, { color = false, minSeverity = 'low', verbose = false, command = 'seesby', width = 100 } = {}) {
  const c = (sev, s) => (color ? COLOR[sev] + s + '\x1b[0m' : s);
  const bold = (s) => (color ? '\x1b[1m' + s + '\x1b[0m' : s);
  const h = result.home;
  const lines = [];
  const say = (text, indent) => lines.push(...wrap(text, indent, width));
  const head = (title, text) => {
    const [one, ...rest] = wrap(text, ' '.repeat(title.length + 2), width);
    lines.push(`${bold(title)}  ${one.trim()}`, ...rest);
  };

  const groups = groupByRule(result.findings);
  const top = groups.find((g) => ORDER.indexOf(g.severity) <= ORDER.indexOf('medium'));
  const first = top?.list[0];
  const where = first && (itemName(first) ?? tilde(clean(first.source ?? ''), h));
  const doFirst = top && `Do this first: ${top.title} (${clientName(first.client)}, ${where}${top.list.length > 1 ? `, and ${top.list.length - 1} more` : ''}).`;

  lines.push(bold('seesby scan'));
  lines.push('');
  const counts = ORDER.filter((s) => result.counts[s]).map((s) => c(s, `${result.counts[s]} ${s}`)).join(', ');
  lines.push(counts ? `Found ${counts}.` : 'Found no problems.');
  say(doFirst ?? 'Nothing urgent found.', '');
  const grade = gradeOf(result);
  if (grade) {
    // The problem named above is not named again.
    const fix = grade.next?.fix.map((t) => (t === top?.title ? 'that' : `"${t}"`)).sort((a, b) => (b === 'that') - (a === 'that'));
    say(`Grade ${grade.letter} (${grade.score} of 100).${fix ? ` Fixing ${fix.length > 1 ? `${fix.slice(0, -1).join(', ')} and ${fix.at(-1)}` : fix[0]} brings it to ${aLetter(grade.next.letter)}.` : ''}`, '');
  }
  lines.push('');

  // Inventory summary.
  const byClient = {};
  for (const it of result.items) {
    byClient[it.client] ??= {};
    byClient[it.client][it.kind] = (byClient[it.client][it.kind] ?? 0) + 1;
  }
  lines.push(bold('What your agents can load'));
  if (!result.items.length) lines.push('  Nothing found.');
  for (const [client, kinds] of Object.entries(byClient).sort()) {
    const parts = Object.entries(kinds).sort().map(([k, n]) => `${n} ${plural(k, n)}`);
    const [head, ...rest] = wrap(parts.join(', '), ' '.repeat(18), width);
    lines.push(`  ${clientName(client).padEnd(15)} ${head.trim()}`, ...rest);
  }
  lines.push('');

  if (verbose) {
    lines.push(bold('Inventory'));
    for (const it of [...result.items].sort((a, b) => a.id.localeCompare(b.id))) {
      const folder = it.project ? ` [${clean(tilde(it.project, h))}]` : '';
      let what = '';
      if (it.kind === 'mcp-server') {
        const d = it.details;
        what = d.url ? safeUrl(d.url) : [redact(d.command ?? ''), ...redactArgs(d.args ?? [])].filter(Boolean).join(' ');
        what += d.disabled ? ' (disabled)' : ` (${powerText(serverPowers(it))})`;
      }
      lines.push(`  ${clientName(it.client)}, ${it.scope}${folder}: ${plural(it.kind, 1)} ${bold(clean(shortName(it.name)))}${what ? '  ' + clean(what) : ''}`);
    }
    lines.push('');
  }

  // What waits for approval.
  const d = result.drift;
  if (d.baseline) head('Changes', d.saved ? 'First scan: saved as your starting point. Run again later to see what changed.' : 'No starting point yet, and none saved (--no-save).');
  else {
    const live = (result.live?.servers ?? []).filter((s) => s.changed || s.added || s.removed).length;
    const waiting = d.changed + d.added + d.removed + live;
    head('Changes', waiting ? `${d.changed} changed, ${d.added} new, ${d.removed} removed since you last approved.` : 'Nothing changed since you last approved.');
    if (waiting && d.saved) lines.push('  These stay until you approve them. Read the findings, then run:', `    ${command} approve          all of them`, `    ${command} approve <name>   just one`);
  }
  lines.push('');

  if (result.live) {
    lines.push(bold('Live check'));
    if (!result.live.servers.length) lines.push('  No MCP servers to ask.');
    for (const s of result.live.servers) {
      let what = s.reason;
      if (s.status === 'ok') {
        const n = `${s.tools} ${s.tools === 1 ? 'tool' : 'tools'}`;
        what = s.baseline ? `${n}. ${d.saved ? 'Saved as the baseline.' : 'First check, not saved.'}` : `${n}: ${s.changed} changed, ${s.added} new, ${s.removed} removed.`;
      }
      lines.push(`  ${clientName(s.client).padEnd(15)} ${bold(cleanName(shortName(s.name)))}  ${s.status === 'ok' ? '' : s.status === 'failed' ? 'Failed. ' : 'Not checked. '}${what}`);
    }
    lines.push('');
  }

  if (result.advisories) {
    const { packages } = result.advisories;
    const n = (...status) => packages.filter((p) => status.includes(p.status)).length;
    const parts = [[n('malicious'), 'known to be malicious'], [n('vulnerable'), 'with a known security hole'], [n('was-malicious'), 'with malicious versions in the past'], [n('nothing-known'), 'with nothing known'], [n('failed'), 'not looked up']];
    head('Known problems', packages.length ? `Looked up ${packages.length} ${packages.length === 1 ? 'package' : 'packages'} on osv.dev: ${parts.filter(([k]) => k).map(([k, s]) => `${k} ${s}`).join(', ')}.` : 'No server or hook runs a package from npm or PyPI by name.');
    lines.push('');
  }

  // Findings: each problem once, then the files and items it applies to.
  lines.push(bold('Findings'));
  const problems = findingLines(groups, { color, home: h, minSeverity, verbose, width });
  if (!problems.lines.length) lines.push('  No issues at this level.', '');
  lines.push(...problems.lines);
  if (problems.hidden) lines.push(`${problems.hidden} below "${minSeverity}" not shown. Add --all to see ${problems.hidden === 1 ? 'it' : 'them'}.`);
  const hidden = result.accepted?.length;
  if (hidden) say(`${hidden} not shown, because you accepted ${hidden === 1 ? 'it' : 'them'}. To list ${hidden === 1 ? 'it' : 'them'}: ${command} accept`, '');
  if (d.saved && groups.some((g) => canAccept(g.rule) && ORDER.indexOf(g.severity) <= ORDER.indexOf(minSeverity))) say(`Read a warning and fine with it? ${command} accept <rule> <name> hides it until something changes.`, '');
  const files = result.sources.length;
  const dirs = result.projects.length;
  say(`Scanned ${files} config ${files === 1 ? 'file' : 'files'} and ${dirs} project ${dirs === 1 ? 'folder' : 'folders'}. ${footer(result)}`, '');
  for (const p of result.notFullySearched ?? []) say(`${tilde(p, result.home)} is very large: some of its subfolders were not searched for instruction files.`, '');
  if (doFirst && lines.length > 30) say(doFirst, ''); // the top has scrolled away
  return lines.join('\n');
}

function footer({ live, advisories }) {
  const asked = advisories?.packages.length;
  if (!live && !asked) return 'Nothing left this machine.';
  return [
    asked && 'Package names and versions were sent to osv.dev, nothing else.',
    live?.servers.some((s) => s.remote && s.status !== 'skipped') && 'Contacted the remote MCP servers above without credentials.',
    live?.network && 'Local servers had network access.',
    'Your scan results stayed on this machine.',
  ].filter(Boolean).join(' ');
}

export function plural(kind, n) {
  const names = { 'mcp-server': 'MCP server', skill: 'skill', command: 'command', subagent: 'subagent', plugin: 'plugin', hook: 'hook', instructions: 'instruction file' };
  const base = names[kind] ?? kind;
  return n === 1 ? base : base + 's';
}
