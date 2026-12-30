import { cleanName, shortName } from './util.js';
import { SEVERITIES } from './rules.js';
import { findingLines, groupByRule, plural } from './report.js';
import { ago } from './vet.js';

const isBad = (failOn) => (f) => SEVERITIES.indexOf(f.severity) <= SEVERITIES.indexOf(failOn);
/** osv.dev gave no answer, so nobody knows whether this is a known bad package. */
const notAsked = (r) => r.findings.some((f) => f.rule === 'SL083');
export const vetBlocks = (r, failOn = 'high') => failOn !== 'never' && (notAsked(r) || r.findings.some(isBad(failOn)));

export function vetVerdict(r) {
  if (r.findings.some((f) => f.rule === 'SL080')) return 'Do not install this.';
  if (r.findings.some(isBad('high'))) return 'Do not install this until you know why the problems below are there.';
  if (notAsked(r)) return 'Not fully checked: osv.dev, the list of known bad packages, could not be asked. Try again before you install this.';
  if (r.findings.some(isBad('medium'))) return 'Read the points below before you install this.';
  if (r.cut) return 'Partial check. Some files or folders were skipped.';
  if (['folder', 'GitHub'].includes(r.from) && !r.items.length && !r.about.codeRead) return 'Insufficient coverage. No recognized agent files or package code found.';
  if (r.findings.some(isBad('low'))) return 'Review the low-severity findings below.';
  if (r.findings.some((f) => f.rule === 'SL043')) return 'Installer example found. Review it before running it.';
  return 'No warning signs found. That is not a promise that it is safe.';
}

const some = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

export function vetText(r, { color = false, minSeverity = 'low', width = 100, now = Date.now() } = {}) {
  const bold = (s) => (color ? `\x1b[1m${s}\x1b[0m` : s);
  const a = r.about;
  const out = [bold(`${cleanName(r.what, 300)}${r.version ? ` ${cleanName(r.version)}` : ''}`) + (r.from === 'folder' ? '' : ` on ${r.from}`), vetVerdict(r), ''];
  if (a.gone) out.push(`${r.from} does not offer it any more.`);
  if (a.firstPublished) out.push(`First published ${ago(a.firstPublished, now)}${a.published ? `, this version ${ago(a.published, now)}` : ''}.`);
  if (Number.isInteger(a.downloadsLastWeek)) out.push(`${some(a.downloadsLastWeek, 'download')} in the last week.`);
  if (a.codeRead !== undefined) out.push(`Read ${some(a.codeRead, 'code file')} of ${some(a.files, 'file')}. Nothing was installed or started.`);
  else if (!a.gone) out.push('Checked for agent files only. Other code and package advisories were not checked. Nothing was started.');
  if (r.from === 'folder' && a.ecosystem) out.push('Local package check. Compiled binaries, dependencies and online advisories were not checked.');
  if (a.codeSkipped) out.push(`${some(a.codeSkipped, 'code file')} did not fit in the check and ${a.codeSkipped === 1 ? 'was' : 'were'} not read.`);
  if (a.notOpened) out.push(`Skipped ${some(a.notOpened, 'entry', 'entries')} because of a link, unusual name or read error.`);
  if (a.needs) out.push(`It also installs ${some(a.needs, 'other package')}, and what those need. They were not checked.`);
  else if (r.from === 'PyPI' && !a.gone) out.push('Packages it needs are installed with it. They were not checked.');
  if (r.cut) out.push('Coverage is partial. Some files or folders were skipped.');
  if (r.items.length) {
    const kinds = Map.groupBy ? Map.groupBy(r.items, (i) => i.kind) : r.items.reduce((m, i) => m.set(i.kind, [...(m.get(i.kind) ?? []), i]), new Map());
    out.push('', bold('What it gives your agents'));
    for (const [kind, list] of kinds) out.push(`  ${list.length} ${plural(kind, list.length)}: ${list.slice(0, 6).map((i) => cleanName(shortName(i.name), 60)).join(', ')}${list.length > 6 ? ` and ${list.length - 6} more` : ''}`);
  } else if (r.from === 'GitHub' || r.from === 'folder') out.push('', 'It holds no skills, plugins, servers, hooks or instructions that Seesby knows.');
  const { lines, hidden } = findingLines(groupByRule(r.findings.map((f) => (f.source ? f : { ...f, item: null }))), { color, width, minSeverity, verbose: false, place: (f) => (f.source ? `In ${cleanName(f.source, 300)}` : '') });
  out.push('');
  if (lines.length) out.push(...lines);
  if (hidden) out.push(`${hidden} below "${minSeverity}" not shown. Add --all to see ${hidden === 1 ? 'it' : 'them'}.`, '');
  if (r.run && !r.cut && !notAsked(r) && !r.findings.some(isBad('high'))) out.push('To run exactly the version that was checked, and not a later one:', `  ${r.run}`);
  while (out.at(-1) === '') out.pop();
  return out.join('\n');
}

export const vetJson = (r, failOn) => JSON.stringify({ tool: 'seesby', ...r, verdict: vetVerdict(r), blocked: vetBlocks(r, failOn) }, null, 2);
