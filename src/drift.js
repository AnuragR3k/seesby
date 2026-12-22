import fs from 'node:fs';
import path from 'node:path';
import { finding } from './rules.js';
import { cleanName } from './util.js';

const VERSION = 1;
// What a saved state knows about. Older states lack some, and a file we did not
// look at last time is not a change.
const TRACKS = ['instructions', 'hook-scripts', 'big-skills'];

export function loadState(file) {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (s && s.version === VERSION && s.items) return s;
  } catch { /* first run or unreadable */ }
  return null;
}

/** Only ids, hashes and names are stored: no config values, no tool text, no secrets. */
export function saveState(file, items, { live = {}, now = new Date() } = {}) {
  const state = { version: VERSION, scannedAt: now.toISOString(), tracks: TRACKS, items: {}, live };
  for (const it of items) {
    state.items[it.id] = { hash: it.hash, kind: it.kind, name: it.name, client: it.client, scope: it.scope, project: it.project, source: it.source, ...(it.files ? { files: it.files } : {}) };
  }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
  return state;
}

export function diff(prev, items) {
  if (!prev) return { baseline: true, added: [], changed: [], removed: [], findings: [] };
  const knows = (t) => (prev.tracks ?? []).includes(t);
  const added = [];
  const changed = [];
  const current = new Set();
  for (const it of items) {
    current.add(it.id);
    const old = prev.items[it.id];
    if (!old) {
      if (it.kind !== 'instructions' || knows('instructions')) added.push(it);
      continue;
    }
    const files = knows('hook-scripts') ? changedFiles(old.files, it.files) : [];
    const hash = old.hash !== it.hash && (!it.big || knows('big-skills'));
    if (hash || files.length) changed.push({ ...it, changedFiles: files });
  }
  const removed = Object.entries(prev.items)
    .filter(([id]) => !current.has(id))
    .map(([id, v]) => ({ id, ...v }));

  const since = prev.scannedAt ? ` since ${prev.scannedAt.slice(0, 10)}` : '';
  const findings = [
    ...changed.map((it) => finding(it.kind === 'instructions' ? 'SL033' : 'SL030', it, `${label(it)} changed${since}.${scriptNote(it.changedFiles)}`)),
    ...added.map((it) => finding(it.kind === 'instructions' ? 'SL033' : 'SL031', it, `${label(it)} appeared${since}.`)),
    ...removed.map((it) => finding('SL032', it, `${label(it)} is gone${since}.`)),
  ];
  return { baseline: false, previousScan: prev.scannedAt, added, changed, removed, findings };
}

function changedFiles(a = {}, b = {}) {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((f) => a[f] !== b[f]);
}

function scriptNote(files) {
  return files.length ? ` Script: ${files.map((f) => cleanName(path.basename(f))).join(', ')}.` : '';
}

function label(it) {
  return `${it.kind === 'instructions' ? 'instruction file' : it.kind} "${it.name}"`;
}
