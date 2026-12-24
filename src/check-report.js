import { cleanName, shortName } from './util.js';
import { redact } from './rules.js';
import { blocking } from './check.js';
import { POLICY_FILE } from './policy.js';
import { CLIENTS, findingLines, groupByRule, plural, publicItem } from './report.js';

const clean = (s) => cleanName(String(s), 4000);
const one = (s) => clean(s).replace(/\s+/g, ' ');

/** What an item runs or where it goes, without secret values. */
function runs(it) {
  const p = publicItem(it);
  if (it.kind === 'mcp-server') return p.url ?? [p.command, ...p.args].filter(Boolean).join(' ');
  if (it.kind === 'plugin') return it.details?.from ? `from ${redact(it.details.from)}` : '';
  return it.kind === 'hook' ? p.command ?? '' : '';
}

const rows = (r) => [
  ...r.added.map((it) => ({ sign: '+', word: 'New', it })),
  ...r.changed.map((it) => ({ sign: '~', word: 'Changed', it })),
  ...r.removed.map((it) => ({ sign: '-', word: 'Removed', it })),
].map(({ it, ...x }) => ({ ...x, client: CLIENTS[it.client] ?? it.client, kind: plural(it.kind, 1), name: one(shortName(it.name)), runs: one(runs(it)), source: one(it.source), files: [...(it.changedParts ?? []), ...(it.changedFiles ?? [])].map(one) }));

export function verdict(r, failOn) {
  const n = blocking(r, failOn).length;
  if (n) return `Stopped: this change adds ${n} ${n === 1 ? 'problem' : 'problems'} at "${failOn}" or above.`;
  if (r.findings.length) return `Passed, with ${r.findings.length} ${r.findings.length === 1 ? 'thing' : 'things'} to look at.`;
  return rows(r).length ? 'Passed: no known problems in what this change adds. Check that you want it.' : 'Passed: this change does not touch what agents load.';
}

const CUT = 'This repository is very large: some folders were not searched for instruction files.';

const POLICY = `This change edits ${POLICY_FILE}. It was checked with the rules from before, and the new ones count once it is merged.`;

export function checkText(r, { failOn = 'high', color = false, width = 100, minSeverity = 'low' } = {}) {
  const list = rows(r);
  const out = ['seesby check', '', `Compared ${r.head.slice(0, 7)} with ${r.base.slice(0, 7)}.`, ''];
  if (list.length) {
    out.push('What this change gives your agents');
    for (const x of list) {
      out.push(`  ${x.sign} ${x.client} ${x.kind} ${x.name}${x.runs ? `  ${x.runs}` : ''}`, `      ${x.source}`);
      if (x.files.length) out.push(`      changed: ${x.files.join(', ')}`);
    }
    out.push('');
  }
  const { lines, hidden } = findingLines(groupByRule(r.findings), { color, width, minSeverity, verbose: true });
  if (lines.length) out.push('Problems it adds', ...lines);
  if (hidden) out.push(`${hidden} below "${minSeverity}" not shown. Add --all to see ${hidden === 1 ? 'it' : 'them'}.`);
  if (r.notFullySearched) out.push(CUT);
  if (r.policyChanged) out.push(POLICY);
  return [...out, verdict(r, failOn)].join('\n');
}

export function checkJson(r, failOn) {
  return JSON.stringify({ tool: 'seesby', ...r, added: r.added.map(publicItem), changed: r.changed.map((it) => ({ ...publicItem(it), changedFiles: it.changedFiles, changedParts: it.changedParts })), removed: r.removed.map(publicItem), blocked: blocking(r, failOn).length > 0 }, null, 2);
}

// Everything below comes from a pull request, so it must not turn into markup.
const text = (s) => one(s).replace(/[\\`*_{}[\]()#+!|~<>&@:/]/g, (c) => `&#${c.charCodeAt(0)};`);
const code = (s) => (s ? `<code>${text(s.length > 300 ? `${s.slice(0, 300)}…` : s)}</code>` : '');

/** The page GitHub shows for a run. */
export function checkMarkdown(r, failOn) {
  const list = rows(r);
  const out = ['## What this change gives agents', '', text(verdict(r, failOn)), ''];
  if (list.length) {
    out.push('| | Agent | What | Runs | File |', '|---|---|---|---|---|');
    for (const x of list.slice(0, 200)) out.push(`| ${x.word} | ${text(x.client)} | ${text(x.kind)} ${code(x.name)} | ${code(x.runs)} | ${code(x.source)}${x.files.length ? `<br>changed: ${code(x.files.join(', '))}` : ''} |`);
    if (list.length > 200) out.push('', `${list.length - 200} more are in the log.`);
    out.push('');
  }
  const groups = groupByRule(r.findings);
  if (groups.length) out.push('### Problems it adds', '');
  for (const g of groups) {
    out.push(`**${g.severity}: ${text(g.title)}** (${g.rule})`, '', ...g.list.slice(0, 20).map((f) => `- ${code(f.source ?? '')} ${text(f.detail)}`));
    if (g.list.length > 20) out.push(`- ${g.list.length - 20} more are in the log.`);
    out.push('', `Fix: ${text(g.fix)}`, '');
  }
  if (r.notFullySearched) out.push(CUT, '');
  if (r.policyChanged) out.push(text(POLICY), '');
  return out.join('\n');
}

const value = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const field = (s) => value(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

/** Notes GitHub puts next to the changed files. */
export function annotations(r, failOn) {
  const stop = new Set(blocking(r, failOn));
  return r.findings.filter((f) => f.severity !== 'info').map((f) => {
    // A line in another file, such as a script the hook names, is only in the text.
    const line = /^Found: \S*[./]\S* /.test(f.detail) ? null : f.detail.match(/\bline (\d+)/)?.[1];
    return `::${stop.has(f) ? 'error' : 'warning'} file=${field(f.source ?? '')}${line ? `,line=${line}` : ''},title=${field(`${f.rule} ${f.title}`)}::${value(`${one(f.detail)} Fix: ${f.fix}`)}`;
  });
}
