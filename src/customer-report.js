// seesby report: one page about one or more scans, for someone who was not there.
// It needs nothing from the internet, and can be printed or saved as a PDF.
import path from 'node:path';
import { RULES, SEVERITIES, finding } from './rules.js';
import { CLIENTS, groupByRule, plural } from './report.js';
import { aLetter, gradeOf } from './grade.js';
import { VERSION, cleanName, shortName } from './util.js';

export class ReportError extends Error {}
export const MARK = '<!-- seesby report -->';
export const OLD_MARK = '<!-- strayload report -->'; // the name until 0.8.0

// The logo, drawn into the page so that the page loads nothing.
export const LOGO = '<svg viewBox="0 0 150 160" aria-hidden="true"><path fill-rule="evenodd" d="M19 5.8Q20.4 5 21.8 6.2L52.6 41.6H83.2V43.2L61.6 83.6V84.3H72.7L64.8 122.2L19 95Q11 90.2 4.6 84.6V82.6L16.1 63.8ZM23.2 66.8L58.1 90.6Q40 96 34.5 89Q27.5 81 23.2 66.8ZM130.6 5.8Q129.2 5 127.8 6.2L92.8 44.6L81.4 70.6V71.3H91.6L73.4 125V126.2H74.6L130.6 95Q138.6 90.2 145 84.6V82.6L133.5 63.8ZM126.4 66.8L91 90.6Q109.6 96 115.1 89Q122.1 81 126.4 66.8ZM17.2 101.6L54.4 125.2L39.6 132.1H38.4L17 102.6ZM132.4 101.6L93.4 125.2L110 132.1H111.2L132.6 102.6ZM63.2 134.4H84.8Q87 134.8 86 137.2L75.7 153.8Q74 155.4 72.1 153.8L62 137.2Q61 134.8 63.2 134.4Z"/></svg>';

// What can go wrong, for a reader who does not know these tools.
const WHY = {
  SL001: 'The agent can run any command, edit any file and use any tool without a person agreeing first. One bad instruction in a web page or a file is enough.',
  SL002: 'The agent can be switched to a mode without checks and nobody sees the warning.',
  SL003: 'The agent can run every shell command without asking, including ones that delete files or send them away.',
  SL004: 'Opening a repository is enough to start tools chosen by whoever wrote it.',
  SL005: 'Commands the agent runs can reach everything this person can: files, keys and the network.',
  SL006: 'These programs run whatever they are given, so allowing one allows almost anything.',
  SL007: 'Prompts, source code and the API key pass through this address, where others may read or change them.',
  SL008: 'Prompts, source code and the API key pass through this address.',
  SL009: 'The server can act through the agent without a person seeing the call.',
  SL010: 'Each start may download a newer version. If the package is taken over, the bad version runs on its own.',
  SL011: 'Anyone on the network path can read or change what the agent and the server say to each other.',
  SL012: 'Anyone who can read the file has the secret, and such files often end up in backups or a repository.',
  SL013: 'Whoever controls that address decides what runs on this computer, and can change it at any time.',
  SL014: 'The container can reach the computer around it, so it no longer contains anything.',
  SL015: 'Anyone who can change the repository can change what this server runs.',
  SL016: 'Commands in the sandbox run without asking, and this one leaves a wide way out.',
  SL017: 'Any web page can hold instructions for the agent, and an address can carry data out.',
  SL018: 'A session can be switched to run every tool without a person agreeing first.',
  SL019: 'Every program the agent starts can first run code from the place this names.',
  SL020: 'It runs by itself while the agent works, so someone should know what it does.',
  SL021: 'Whoever controls that address decides what runs here, each time the hook starts.',
  SL022: 'The script runs by itself while the agent works.',
  SL023: 'Opening the folder in the editor can be enough to run it.',
  SL024: 'People who trust the folder are not asked about these servers.',
  SL030: 'A tool that was fine when it was approved may do something else now.',
  SL031: 'Nobody has confirmed that this tool belongs here.',
  SL032: 'A tool that was approved is gone.',
  SL033: 'Agents follow this file, so an edit changes what they do.',
  SL040: 'The agent reads or runs this, so the line can be carried out with this person\'s access.',
  SL041: 'The wording is sometimes used to steer an agent, and is often harmless.',
  SL043: 'An example shows how to run a downloaded script. Check the script before following the example.',
  SL042: 'The agent can read text that a person looking at the file cannot see. This is a known way to hide orders.',
  SL044: 'An order hidden in a web page or file can make the agent use it, and then it runs with this person\'s access.',
  SL045: 'Everyone on the same network can run commands on this computer, without a password.',
  SL070: 'Each of these is fine alone. Together, an order hidden in a web page, issue or email can make the agent send private data to someone else.',
  SL080: 'Someone made this package to do harm. It runs with this person\'s access to files, keys and accounts.',
  SL081: 'The hole is public, so attackers know how to use it.',
  SL082: 'The hole is public. How much it matters depends on how the package is used.',
  SL083: 'It is not known whether this package has a reported problem.',
  SL084: 'An attacker once got bad code into this package. A start in that period may have run it.',
  SL090: 'The company decided which servers may be used, and nobody has looked at this one.',
  SL091: 'The company decided that this server must not be used.',
  SL101: 'New packages have had no time to be looked at by others.',
  SL102: 'When an account is stolen, the bad version is usually found within a few days.',
  SL103: 'If something were wrong with it, few people would have noticed.',
  SL104: 'Nobody repairs its security holes any more.',
  SL105: 'Attackers publish packages under names that people type by mistake.',
  SL106: 'It can mean that somebody else got hold of the account.',
  SL107: 'It gets to run before anybody has used or read it.',
  SL108: 'Hiding what code does is common in malicious packages and rare in honest ones.',
  SL109: 'What is downloaded can change at any time, so the check of today says nothing about tomorrow.',
  SL110: 'Many tools do this. You should know where the reports go, and be able to turn them off.',
  SL050: 'Tools named in this file could not be checked, so this report may miss them.',
  SL060: 'Agents trust what a tool says about itself. A changed description can carry new orders.',
  SL061: 'The agent got a new ability that nobody has confirmed.',
  SL062: 'A tool the agent could use is gone.',
  SL063: 'Agents trust what a tool says about itself, so text like this can make them leak data or act on their own.',
  SL064: 'The wording is sometimes used to steer an agent, and is often harmless.',
  SL065: 'What this server offers the agent was not checked.',
};
const OWASP = {
  ASI01: 'Agent goal hijack', ASI02: 'Tool misuse and exploitation', ASI03: 'Identity and privilege abuse', ASI04: 'Agentic supply chain vulnerabilities', ASI05: 'Unexpected code execution', ASI09: 'Human-agent trust exploitation',
};

// AICPA Trust Services Criteria that a finding has to do with.
const SOC2 = {
  'CC6.1': ['Access is limited to those who need it', ['SL001', 'SL002', 'SL003', 'SL005', 'SL006', 'SL009', 'SL012', 'SL014', 'SL016', 'SL018']],
  'CC6.7': ['Data is protected when it moves or leaves', ['SL007', 'SL008', 'SL011', 'SL017', 'SL070']],
  'CC6.8': ['Unauthorized or malicious software is prevented or found', ['SL004', 'SL010', 'SL013', 'SL015', 'SL019', 'SL021', 'SL022', 'SL023', 'SL024', 'SL040', 'SL041', 'SL042', 'SL063', 'SL064', 'SL080', 'SL084', 'SL090', 'SL091']],
  'CC7.1': ['New weaknesses and changed settings are noticed', ['SL030', 'SL031', 'SL033', 'SL050', 'SL060', 'SL061', 'SL081', 'SL082']],
  'CC8.1': ['Changes are approved before they are used', ['SL030', 'SL031', 'SL033', 'SL060', 'SL061']],
};

const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const str = (v) => (typeof v === 'string' ? v : null);

/** Text of a saved scan. PowerShell's ">" writes UTF-16. */
export function decode(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  return buf.toString('utf8').replace(/^\uFEFF/, '');
}

/**
 * Read the output of "scan --json", which may come from someone else's computer.
 * Titles, levels and fixes are looked up here, never taken from the file.
 */
export function readScan(text, name) {
  let d;
  try {
    d = JSON.parse(text);
  } catch {
    throw new ReportError(`${name} is not a saved scan. Make one with: seesby scan --json > ${name}`);
  }
  if (!['seesby', 'strayload'].includes(d?.tool) || !Array.isArray(d.items) || !Array.isArray(d.findings) || !str(d.scannedAt) || Number.isNaN(Date.parse(d.scannedAt))) throw new ReportError(`${name} is not a saved scan. Make one with: seesby scan --json > ${name}`);
  const home = str(d.home);
  // The scan may come from another system, so both kinds of slash count.
  const short = (s) => (home ? s.split(home + '/').join('~/').split(home + '\\').join('~\\') : s);
  const read = (f) => {
    // Leaving a problem out without a word would be worse than stopping.
    if (typeof f.rule !== 'string' || !Object.hasOwn(RULES, f.rule)) throw new ReportError(`${name} has a finding this version does not know (${cleanName(f.rule)}). Update Seesby.`);
    return {
      ...finding(f.rule, { client: str(f.client) ?? '', source: str(f.source) && short(f.source) }, short(str(f.detail) ?? '')),
      item: str(f.item), computer: name, reason: str(f.reason), acceptedOn: str(f.acceptedOn),
    };
  };
  return {
    name,
    date: new Date(d.scannedAt).toISOString().slice(0, 10),
    findings: list(d.findings).map(read),
    accepted: list(d.accepted).map(read),
    items: list(d.items).map((i) => ({ client: str(i.client) ?? '', kind: str(i.kind) ?? '', name: str(i.name) ?? '', runs: short(str(i.url) ?? [str(i.command), ...(Array.isArray(i.args) ? i.args : [])].filter((x) => typeof x === 'string').join(' ')) })),
    projects: Array.isArray(d.projects) ? d.projects.length : 0,
    cut: Array.isArray(d.notFullySearched) && d.notFullySearched.length > 0,
    live: !!d.live,
    advisories: !!d.advisories,
  };
}

/** Names for saved scans: the file name, made different when two are the same. */
export function computerNames(files) {
  const seen = new Map();
  return files.map((f) => {
    const base = path.basename(f).replace(/\.json$/i, '');
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n > 1 ? `${base} (${n})` : base;
  });
}

export const esc = (s, max = 600) => cleanName(s ?? '', max).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const client = (c) => (Object.hasOwn(CLIENTS, c) ? CLIENTS[c] : c);
/** Folders named after a long ID say nothing to a reader. */
const shortPath = (p) => p.replace(/(?<=[\\/])[0-9a-f]{8}[0-9a-f_-]{16,}(?=[\\/])/gi, '…');
export const itemName = (f) => (f.item ? shortName(f.item.slice(f.item.indexOf(':') + 1)) : null);

export const table = (head, rows) => `<div class="wide"><table><thead><tr>${head.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.join('')}</tr>`).join('')}</tbody></table></div>`;

/** The page. scans: from readScan. forWhom and by are optional names for the top. */
export function reportHtml(scans, { forWhom, by, soc2 } = {}) {
  const many = scans.length > 1;
  const groups = groupByRule(scans.flatMap((s) => s.findings));
  const level = (g) => SEVERITIES.indexOf(g.severity);
  const main = groups.filter((g) => g.severity !== 'info');
  const info = groups.filter((g) => g.severity === 'info');
  const total = (sev) => groups.filter((g) => g.severity === sev).reduce((n, g) => n + g.list.length, 0);
  const urgent = total('critical') + total('high');
  const dates = [...new Set(scans.map((s) => s.date))].sort();
  const accepted = scans.flatMap((s) => s.accepted);
  const items = scans.flatMap((s) => s.items.map((i) => ({ ...i, computer: s.name })));
  const kinds = ['mcp-server', 'plugin', 'skill', 'hook', 'command', 'subagent', 'instructions'].filter((k) => items.some((i) => i.kind === k));

  const headline = urgent
    ? `${count(urgent, 'problem needs', 'problems need')} fixing now`
    : main.length ? 'Nothing urgent, some things to tidy up' : 'No problems found';
  const levels = SEVERITIES.filter((s) => s !== 'info' && total(s)).map((s) => `${total(s)} ${s}`).join(', ');
  const scope = `Seesby read the settings of the AI coding agents on ${count(scans.length, 'computer')} and found ${count(items.length, 'thing')} they can load.${levels ? ` It reported ${levels}.` : ''}`;

  const grades = scans.map((s) => ({ name: s.name, grade: gradeOf(s) })).filter((g) => g.grade).sort((a, b) => a.grade.score - b.grade.score || a.name.localeCompare(b.name));
  const next = !many && grades[0]?.grade.next;

  const where = (f) => {
    const name = itemName(f);
    return `<li>${name ? `<b>${esc(name, 200)}</b> ` : ''}${esc(f.detail.replace(/^Found: /, ''))}<span class="at">${many ? `${esc(f.computer, 100)}, ` : ''}${esc(client(f.client), 60)}${f.source ? `, <code>${esc(shortPath(f.source), 300)}</code>` : ''}</span></li>`;
  };
  const problem = (g) => `<article class="p ${g.severity}">
<h3><span class="lv">${g.severity}</span>${esc(g.title)}</h3>
<p>${esc(WHY[g.rule])}</p>
<ul>${g.list.map(where).join('')}</ul>
<p class="fix"><b>Fix</b> ${esc(g.fix, 900)}</p>
<p class="ref">Rule ${g.rule}, OWASP ${g.owasp}${OWASP[g.owasp] ? ` ${OWASP[g.owasp].toLowerCase()}` : ''}</p>
</article>`;

  const apps = [...new Map(items.map((i) => [`${i.computer}\0${i.client}`, i])).values()].sort((a, b) => a.computer.localeCompare(b.computer) || client(a.client).localeCompare(client(b.client)));
  const have = new Map();
  const cell = (i, k) => `${i.computer}\0${i.client}\0${k}`;
  for (const i of items) have.set(cell(i, i.kind), (have.get(cell(i, i.kind)) ?? 0) + 1);
  const inventory = table([...(many ? ['Computer'] : []), 'Agent', ...kinds.map((k) => plural(k, 2).replace(/^./, (c) => c.toUpperCase()))],
    apps.map((a) => [...(many ? [`<td>${esc(a.computer, 100)}</td>`] : []), `<td>${esc(client(a.client), 60)}</td>`, ...kinds.map((k) => `<td class="n">${have.get(cell(a, k)) ?? 0}</td>`)]));
  const servers = new Map();
  for (const i of items.filter((x) => x.kind === 'mcp-server')) {
    const key = JSON.stringify([i.name, i.client, i.runs]);
    if (!servers.has(key)) servers.set(key, { ...i, on: new Set() });
    servers.get(key).on.add(i.computer);
  }
  const serverTable = table(['MCP server', 'Agent', 'Runs or connects to', ...(many ? ['Computers'] : [])],
    [...servers.values()].sort((a, b) => a.name.localeCompare(b.name)).map((i) => [`<td><b>${esc(shortName(i.name), 200)}</b></td>`, `<td>${esc(client(i.client), 60)}</td>`, `<td><code>${esc(i.runs, 300)}</code></td>`, ...(many ? [`<td>${esc([...i.on].join(', '), 400)}</td>`] : [])]));
  const areas = Object.keys(OWASP).map((id) => [id, main.filter((g) => g.owasp === id).reduce((n, g) => n + g.list.length, 0)]);

  const todo = main.filter((g) => level(g) <= SEVERITIES.indexOf('medium')).slice(0, 5);
  const unread = [
    'Seesby reads settings and files. It does not watch agents while they work, and it does not test the network or your own product.',
    'Text checks look for known patterns. They can miss a new trick, and they can flag something harmless.',
    scans.every((s) => s.live) ? 'MCP servers were also asked for their tools. A server can show a clean list to a check like this.' : `MCP servers were not asked what tools they offer${scans.some((s) => s.live) ? ' on every computer' : ''}.`,
    scans.every((s) => s.advisories) ? 'Packages that servers and hooks start by name were looked up in the public list at osv.dev. New or unreported problems are not on it, and what a package itself depends on was not looked up.' : `Packages were not compared with a list of known bad ones${scans.some((s) => s.advisories) ? ' on every computer' : ''}.`,
    ...(scans.some((s) => s.cut) ? ['One or more projects were too large to search in full for instruction files.'] : []),
    'The grade sums up the problems found, and nothing else. An A is not a promise that a computer is safe, and accepted warnings do not lower it.',
    'This shows the state on the day of the scan. It is not a certificate.',
  ];
  const title = `AI agent security report${forWhom ? ` for ${forWhom}` : ''}`;

  return `<!doctype html>
${MARK}
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(title, 200)}</title>
<style>${CSS}</style>
</head>
<body>
<header>
<p class="brand">${LOGO}seesby</p>
<h1>${esc(title, 200)}</h1>
<p class="meta">${dates.length > 1 ? `Scanned from ${dates[0]} to ${dates.at(-1)}` : `Scanned on ${dates[0]}`}${by ? `. Prepared by ${esc(by, 120)}` : ''}</p>
</header>
<main>
<section class="sum">
${!many && grades.length ? `<p class="grade"><span>Grade</span> ${grades[0].grade.letter}</p>` : ''}<p class="head">${headline}</p>
<p>${scope}</p>
${todo.length ? `<h2>Do these first</h2>
<ol>${todo.map((g) => `<li><b>${esc(g.title)}</b> ${count(g.list.length, 'place')}</li>`).join('')}</ol>` : ''}
${next ? `<p class="next">Fixing ${count(next.fix.length, 'kind of problem', 'kinds of problems')} brings the grade to ${aLetter(next.letter)}: ${esc(next.fix.join('; '), 900)}.</p>` : ''}
</section>
${many && grades.length ? `<section class="own"><h2>Grades</h2><p>The lowest come first.</p>${table(['Computer', 'Grade', 'Score', 'To reach the next grade, fix'], grades.map(({ name, grade: g }) => [`<td><b>${esc(name, 100)}</b></td>`, `<td><b>${g.letter}</b></td>`, `<td class="n">${g.score}</td>`, `<td>${g.next ? esc(`${g.next.fix.join('; ')} (for ${aLetter(g.next.letter)})`, 900) : 'Nothing'}</td>`]))}</section>` : ''}
${main.length ? `<section><h2>What we found</h2>${main.map(problem).join('\n')}</section>` : ''}
${info.length ? `<section><h2>Good to know</h2><p>These are not problems by themselves.</p>${info.map(problem).join('\n')}</section>` : ''}
${accepted.length ? `<section><h2>Accepted warnings</h2><p>Someone read these and decided they are fine. They are not counted above.</p><ul class="acc">${accepted.map((f) => `<li><b>${esc(f.title)}</b> ${esc(itemName(f) ?? f.source ?? '', 300)}<span class="at">${many ? `${esc(f.computer, 100)}, ` : ''}${f.severity}${f.acceptedOn ? `, accepted ${esc(f.acceptedOn, 10)}` : ''}${f.reason ? `: ${esc(f.reason, 400)}` : ', no reason given'}</span></li>`).join('')}</ul></section>` : ''}
<section><h2>What the agents can load</h2>${items.length ? inventory : '<p>Nothing was found.</p>'}${servers.size ? serverTable : ''}</section>
<section class="own"><h2>By OWASP area</h2><p>From the OWASP Top 10 for Agentic Applications (2026). The other areas cannot be seen in settings, so they were not checked.</p>${table(['Area', 'Problems found'], areas.map(([id, n]) => [`<td>${id} ${OWASP[id]}</td>`, `<td class="n">${n}</td>`]))}</section>
${soc2 ? `<section class="own"><h2>For a SOC 2 audit</h2><p>Which Trust Services Criteria the problems above have to do with. One problem can count for two. This is a help for finding your way, not proof that a control works: your auditor decides that. No problems here does not mean a criterion is met.</p>${table(['Criterion', 'Problems found', 'Rules'], Object.entries(SOC2).map(([id, [what, rules]]) => {
    const hit = main.filter((g) => rules.includes(g.rule));
    return [`<td><b>${id}</b> ${what}</td>`, `<td class="n">${hit.reduce((n, g) => n + g.list.length, 0)}</td>`, `<td>${hit.map((g) => g.rule).join(', ') || 'none'}</td>`];
  }))}</section>` : ''}
<section><h2>What this does not cover</h2><ul>${unread.map((u) => `<li>${u}</li>`).join('')}</ul></section>
</main>
<footer>Made with Seesby ${VERSION}. Values that look like secrets are left out. This page still names files, tools and weak spots, so share it with care.</footer>
</body>
</html>
`;
}

export const CSS = `
:root{--ink:#101114;--soft:#5a5f6a;--line:#d9dce2;--blue:#1d3bff;--red:#b3141d}
*{box-sizing:border-box}
body{margin:0 auto;padding:56px 32px 72px;max-width:860px;font:16px/1.55 "Helvetica Neue",Helvetica,Arial,sans-serif;color:var(--ink);background:#fff}
h1{font-size:40px;line-height:1.1;letter-spacing:-.025em;margin:0 0 8px;font-weight:600;text-wrap:balance}
h2{font-size:24px;line-height:1.2;letter-spacing:-.015em;margin:0 0 14px;font-weight:600}
h3{font-size:18px;line-height:1.3;margin:0 0 6px;font-weight:600}
p{margin:0 0 12px;max-width:68ch}
.brand{display:flex;align-items:center;gap:10px;margin-bottom:36px;font-size:24px;line-height:1;font-weight:600;letter-spacing:-.03em}
.brand svg{width:34px;height:36px}
section{margin-top:48px}
.meta,.at,.ref,footer{color:var(--soft);font-size:14px}
.sum{margin-top:32px;padding:28px 32px;background:var(--blue);color:#fff}
.sum .head{font-size:30px;line-height:1.15;letter-spacing:-.02em;font-weight:600;margin-bottom:10px}
.sum .grade{float:right;margin:0 0 12px 24px;font-size:104px;line-height:.8;font-weight:600;letter-spacing:-.05em}
.sum .grade span{display:block;font-size:14px;line-height:1.4;letter-spacing:0;text-align:right}
.sum .next{margin:18px 0 0}
.sum h2{font-size:17px;letter-spacing:0;margin:22px 0 6px}
ol,ul{margin:0 0 12px;padding-left:20px}
li{margin:5px 0;overflow-wrap:anywhere}
.p{padding:20px 0 14px;border-top:1px solid var(--line)}
.lv{display:inline-block;min-width:74px;font-weight:600;color:var(--soft)}
.lv::first-letter{text-transform:uppercase}
.critical .lv,.high .lv{color:var(--red)}
.at{display:block}
.fix{border-left:3px solid var(--blue);padding-left:12px}
code{font:13px/1.45 ui-monospace,Menlo,Consolas,monospace;overflow-wrap:anywhere}
.wide{overflow-x:auto;margin-bottom:24px}
table{border-collapse:collapse;width:100%;font-size:14px}
th,td{text-align:left;vertical-align:top;padding:8px 14px 8px 0;border-bottom:1px solid var(--line)}
th{font-weight:600}
td.n{font-variant-numeric:tabular-nums}
footer{margin-top:56px;padding-top:16px;border-top:1px solid var(--line)}
@media(max-width:600px){body{padding:28px 18px 48px}h1{font-size:30px}.sum{padding:22px 20px;margin-inline:-18px}.sum .head{font-size:25px}.sum .grade{font-size:76px}}
@page{margin:16mm}
@media print{body{padding:0;max-width:none;font-size:11pt}.sum{-webkit-print-color-adjust:exact;print-color-adjust:exact}h2,h3,h2+p{break-after:avoid}.p,.fix,li,tr,.sum,.own{break-inside:avoid}.wide{overflow:visible}section{margin-top:32px}}
`;
