// The record of what AI apps did on this computer: ~/.seesby/record.jsonl, one JSON per line.
// It keeps names, times and results, never full arguments or what a tool gave back.
import fs from 'node:fs';
import path from 'node:path';
import { startOf } from './keys.js';
import { redact } from './rules.js';
import { cleanName } from './util.js';
import { CLIENTS } from './report.js';

const MAX = 5 * 1024 * 1024;
// allowed: the guard let it go. Whether it then ran, only the app knows.
const RESULTS = ['allowed', 'ran', 'failed', 'stopped', 'asked'];
const fileIn = (home) => path.join(home, '.seesby', 'record.jsonl');

/** Shows the home folder as ~, however its slashes are written. */
function hideHome(s, home) {
  if (typeof home !== 'string' || home.length < 2) return s;
  const re = home.replace(/[\\/]+$/, '').split(/[\\/]/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\\\/]');
  return s.replace(new RegExp(`${re}(?![\\w-]|\\.\\w)`, process.platform === 'win32' ? 'gi' : 'g'), '~');
}

/**
 * One entry made safe: only known fields of the right type, without keys or odd characters.
 * The lengths keep a line under 4 KB, even when each character takes several bytes.
 */
function tidy(e, home) {
  const text = (v, max) => (typeof v === 'string' && v ? cleanName(redact(hideHome(startOf(v, 4000), home)), max) : undefined);
  const at = new Date(typeof e.at === 'string' || typeof e.at === 'number' || e.at instanceof Date ? e.at : NaN);
  return {
    at: Number.isNaN(at.getTime()) ? undefined : at.toISOString(),
    client: text(e.client, 40),
    server: text(typeof e.server === 'string' ? e.server : e.server?.name, 80),
    tool: text(e.tool, 120),
    result: RESULTS.includes(e.result) ? e.result : undefined,
    reason: text(e.reason, 300),
    what: text(e.what, 200),
    ms: Number.isFinite(e.ms) && e.ms >= 0 ? Math.round(e.ms) : undefined,
  };
}

/** Moves a full file aside. The lock stops a second process from moving the new, empty one over it. */
function rotate(file) {
  const lock = `${file}.lock`;
  try {
    fs.closeSync(fs.openSync(lock, 'wx', 0o600));
  } catch {
    // Another process is at it. A lock left by one that died is removed.
    if (Date.now() - fs.statSync(lock).mtimeMs > 10000) fs.unlinkSync(lock);
    return;
  }
  try {
    if (fs.statSync(file).size >= MAX) fs.renameSync(file, `${file}.old`);
  } finally {
    fs.unlinkSync(lock);
  }
}

/** Adds one entry. Never throws: a record that cannot be written must not stop the work. */
export function noteCall(home, call) {
  try {
    const e = tidy(call, home);
    if (!e.tool && !e.result) return;
    e.at ??= new Date().toISOString();
    const file = fileIn(home);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.chmodSync(path.dirname(file), 0o700);
    const st = fs.statSync(file, { throwIfNoEntry: false });
    if (st && !st.isFile()) return; // a pipe would make us wait for ever
    if (st && st.mode & 0o077) fs.chmodSync(file, 0o600);
    try {
      if (st?.size >= MAX) rotate(file);
    } catch { /* still write the entry */ }
    // One write per entry, so entries from several processes do not mix.
    fs.appendFileSync(file, JSON.stringify(e) + '\n', { mode: 0o600 });
  } catch { /* the work counts more */ }
}

/** The lines of a file, last first, read in pieces from the end. */
function* linesFromEnd(file) {
  let fd;
  try {
    if (!fs.statSync(file).isFile()) return;
    fd = fs.openSync(file, 'r');
    let pos = fs.fstatSync(fd).size;
    let rest = Buffer.alloc(0);
    while (pos > 0) {
      const piece = Buffer.alloc(Math.min(65536, pos));
      pos -= piece.length;
      fs.readSync(fd, piece, 0, piece.length, pos);
      const buf = Buffer.concat([piece, rest]);
      let end = buf.length;
      for (let i; end > 0 && (i = buf.lastIndexOf(10, end - 1)) >= 0; end = i) yield buf.toString('utf8', i + 1, end);
      rest = end > 65536 ? Buffer.alloc(0) : buf.subarray(0, end); // a line that long is damaged
    }
    yield rest.toString('utf8');
  } catch {
    // no file, or not readable
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** The newest entries first. since: a time, to leave out what is older. */
export function readRecord(home, { max = 200, since } = {}) {
  const from = since === undefined ? -Infinity : new Date(since).getTime() || -Infinity;
  const out = [];
  for (const file of [fileIn(home), `${fileIn(home)}.old`]) {
    for (const line of linesFromEnd(file)) {
      if (out.length >= max) break;
      try {
        const e = tidy(JSON.parse(line), home);
        const time = Date.parse(e.at);
        if (time >= from && (e.tool || e.result)) out.push(e);
        // Lines are nearly in time order. A day of slack covers the ones that are not.
        else if (time < from - 86400000) break;
      } catch { /* a line cut short */ }
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

/** Counts per AI app and per MCP server: { clients: [{ name, calls, stopped, asked, failed, last }], servers }. */
export function summary(list) {
  const clients = new Map();
  const servers = new Map();
  for (const e of list.map((x) => tidy(x))) {
    for (const [map, name] of [[clients, e.client ?? null], [servers, e.server]]) {
      if (name === undefined) continue;
      if (!map.has(name)) map.set(name, { name, calls: 0, stopped: 0, asked: 0, failed: 0, last: '' });
      const n = map.get(name);
      n.calls++;
      if (n[e.result] !== undefined) n[e.result]++;
      if (e.at > n.last) n.last = e.at;
    }
  }
  return { clients: [...clients.values()], servers: [...servers.values()] };
}

// The relay does not know which app is on the other side.
const appName = (c) => (!c ? 'Through the relay' : Object.hasOwn(CLIENTS, c) ? CLIENTS[c] : c);
const MARK = { allowed: '  allowed', ran: '  ran', failed: '! failed', stopped: '✖ STOPPED', asked: '? asked' };
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const date = (d) => `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
const two = (n) => String(n).padStart(2, '0');

/** What a person sees for `seesby activity`. */
export function recordText(list, { now = new Date() } = {}) {
  if (!list.length) return 'Nothing recorded yet.\nTo keep a record of what your AI apps do, run: seesby guard on';
  const entries = list.map((e) => tidy(e)).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const { clients } = summary(entries);
  const wide = Math.max(...clients.map((c) => cleanName(appName(c.name), 18).length));
  const app = (c) => cleanName(appName(c), 18).padEnd(wide);
  const out = clients.map((c) => `${app(c.name)}  ${c.calls} action${c.calls === 1 ? '' : 's'}${['stopped', 'asked', 'failed'].map((k) => (c[k] ? `, ${c[k]} ${k}` : '')).join('')}`);
  const days = { [date(now)]: 'Today', [date(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))]: 'Yesterday' };
  let day;
  for (const e of entries) {
    const d = new Date(e.at ?? NaN);
    const title = e.at ? days[date(d)] ?? date(d) : 'Time unknown';
    if (title !== day) out.push('', (day = title));
    const tool = cleanName([e.server, e.tool].filter(Boolean).join(' / '), 30);
    const start = `  ${e.at ? `${two(d.getHours())}:${two(d.getMinutes())}` : '     '}  ${(MARK[e.result] ?? '').padEnd(9)}  ${app(e.client)}  `;
    out.push(`${start}${tool.padEnd(30)}  ${cleanName(e.what ?? '', Math.max(20, 98 - start.length - 30))}`.trimEnd());
    // The guard's reasons end with advice for the agent, which a person does not need.
    const why = !['ran', 'allowed'].includes(e.result) && e.reason?.replace(/^Seesby: /, '').replace(/ If the user wants this, .*$/, '');
    if (why) out.push(...why.match(/.{1,80}(\s|$)|.{1,80}/g).map((l, i) => `${' '.repeat(9)}${i ? '     ' : 'Why: '}${l.trim()}`));
  }
  return out.join('\n');
}

/** For `seesby activity --json`. */
export const recordJson = (list) => JSON.stringify({ summary: summary(list), entries: list.map((e) => tidy(e)) }, null, 2);
