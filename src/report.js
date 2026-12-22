import { tilde, cleanName } from './util.js';
import { redact, redactArgs } from './rules.js';

/** Public view of an item: no env/header values, no file contents. */
export function publicItem(it) {
  const d = it.details ?? {};
  const out = { id: it.id, client: it.client, scope: it.scope, project: it.project, kind: it.kind, name: it.name, source: it.source, hash: it.hash };
  if (it.kind === 'mcp-server') {
    Object.assign(out, {
      transport: d.transport,
      command: d.command,
      args: redactArgs(d.args ?? []),
      url: d.url ? safeUrl(d.url) : null,
      envKeys: Object.keys(d.env ?? {}),
      headerKeys: Object.keys(d.headers ?? {}),
      disabled: d.disabled,
    });
  } else if (it.kind === 'hook') {
    Object.assign(out, { event: d.event, matcher: d.matcher, command: d.command ? redact(d.command) : null, scripts: Object.keys(it.files ?? {}) });
  } else if (it.kind === 'plugin') {
    Object.assign(out, { version: d.version ?? null, enabled: d.enabled ?? true });
  }
  return out;
}

function safeUrl(u) {
  try {
    const url = new URL(u);
    url.username = '';
    url.password = '';
    for (const k of [...url.searchParams.keys()]) url.searchParams.set(k, '…');
    return url.toString();
  } catch {
    return '[unparseable url]';
  }
}

export function toJson(result) {
  return JSON.stringify({ ...result, items: result.items.map(publicItem) }, null, 2);
}

const ICON = { critical: '✖', high: '▲', medium: '●', low: '○', info: '·' };
const COLOR = { critical: '\x1b[1;31m', high: '\x1b[31m', medium: '\x1b[33m', low: '\x1b[36m', info: '\x1b[2m' };

export function toText(result, { color = false, minSeverity = 'low', verbose = false, command = 'strayload' } = {}) {
  const c = (sev, s) => (color ? COLOR[sev] + s + '\x1b[0m' : s);
  const bold = (s) => (color ? '\x1b[1m' + s + '\x1b[0m' : s);
  const h = result.home;
  const order = ['critical', 'high', 'medium', 'low', 'info'];
  const minIdx = order.indexOf(minSeverity);
  const lines = [];

  lines.push(bold('strayload scan'));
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
    lines.push(`  ${client.padEnd(15)} ${parts.join(', ')}`);
  }
  lines.push('');

  if (verbose) {
    lines.push(bold('Inventory'));
    for (const it of [...result.items].sort((a, b) => a.id.localeCompare(b.id))) {
      const where = it.project ? ` [${tilde(it.project, h)}]` : '';
      let what = '';
      if (it.kind === 'mcp-server') {
        const d = it.details;
        what = d.url ? safeUrl(d.url) : [d.command, ...redactArgs(d.args ?? [])].filter(Boolean).join(' ');
        if (d.disabled) what += ' (disabled)';
      }
      lines.push(`  ${it.client}/${it.scope}${where} ${it.kind} ${bold(it.name)}${what ? '  ' + what : ''}`);
    }
    lines.push('');
  }

  // Drift summary.
  const d = result.drift;
  if (d.baseline) lines.push(bold('Drift') + (d.saved ? '  First scan: saved a baseline. Run again later to see what changed.' : '  No baseline yet, and none saved (--no-save).'));
  else {
    const live = (result.live?.servers ?? []).filter((s) => s.changed || s.added || s.removed).length;
    const waiting = d.changed + d.added + d.removed + live;
    lines.push(bold('Drift') + `  ${d.changed} changed, ${d.added} new, ${d.removed} removed since you last approved.`);
    if (waiting && d.saved) lines.push('  These stay until you approve them. Read the findings below, then run:', `    ${command} approve          all of them`, `    ${command} approve <name>   just one`);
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
      lines.push(`  ${s.client.padEnd(15)} ${bold(cleanName(s.name))}  ${s.status === 'ok' ? '' : s.status === 'failed' ? 'Failed. ' : 'Not checked. '}${what}`);
    }
    lines.push('');
  }

  // Findings.
  const shown = result.findings.filter((f) => order.indexOf(f.severity) <= minIdx);
  lines.push(bold('Findings'));
  if (!shown.length) lines.push('  No issues at this level.');
  for (const f of shown) {
    const where = [f.client, f.scope, f.project ? tilde(f.project, h) : null].filter(Boolean).join(' · ');
    lines.push(`  ${c(f.severity, ICON[f.severity] + ' ' + f.severity.toUpperCase())} ${f.rule} ${bold(f.title)}`);
    lines.push(`      ${f.item ? f.item + ' — ' : ''}${f.detail}`);
    lines.push(`      ${where}${f.source ? ' · ' + tilde(f.source, h) : ''}`);
    lines.push(`      Fix: ${f.fix}  (OWASP ${f.owasp})`);
  }
  const hidden = result.findings.length - shown.length;
  lines.push('');
  const cnt = result.counts;
  lines.push(`${cnt.critical} critical, ${cnt.high} high, ${cnt.medium} medium, ${cnt.low} low, ${cnt.info} info` +
    (hidden ? `  (${hidden} below "${minSeverity}" hidden; use --all)` : ''));
  lines.push(`Scanned ${result.sources.length} config files across ${result.projects.length} project folders. ${footer(result.live)}`);
  return lines.join('\n');
}

function footer(live) {
  if (!live) return 'Nothing left this machine.';
  return [
    live.servers.some((s) => s.remote && s.status !== 'skipped') && 'Contacted the remote MCP servers above without credentials.',
    live.network && 'Local servers had network access.',
    'Your scan results stayed on this machine.',
  ].filter(Boolean).join(' ');
}

function plural(kind, n) {
  const names = { 'mcp-server': 'MCP server', skill: 'skill', command: 'command', subagent: 'subagent', plugin: 'plugin', hook: 'hook', instructions: 'instruction file' };
  const base = names[kind] ?? kind;
  return n === 1 ? base : base + 's';
}
