import fs from 'node:fs';
import path from 'node:path';
import { finding } from './rules.js';

const VERSION = 1;

export function loadState(file) {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (s && s.version === VERSION && s.items) return s;
  } catch { /* first run or unreadable */ }
  return null;
}

/** Only ids, hashes and names are stored: no config values, no tool text, no secrets. */
export function saveState(file, items, { live = {}, now = new Date() } = {}) {
  const state = { version: VERSION, scannedAt: now.toISOString(), items: {}, live };
  for (const it of items) {
    state.items[it.id] = { hash: it.hash, kind: it.kind, name: it.name, client: it.client, scope: it.scope, project: it.project, source: it.source };
  }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
  return state;
}

export function diff(prev, items) {
  if (!prev) return { baseline: true, added: [], changed: [], removed: [], findings: [] };
  const added = [];
  const changed = [];
  const current = new Set();
  for (const it of items) {
    current.add(it.id);
    const old = prev.items[it.id];
    if (!old) added.push(it);
    else if (old.hash !== it.hash) changed.push(it);
  }
  const removed = Object.entries(prev.items)
    .filter(([id]) => !current.has(id))
    .map(([id, v]) => ({ id, ...v }));

  const since = prev.scannedAt ? ` since ${prev.scannedAt.slice(0, 10)}` : '';
  const findings = [
    ...changed.map((it) => finding('SL030', it, `${label(it)} changed${since}.`)),
    ...added.map((it) => finding('SL031', it, `${label(it)} appeared${since}.`)),
    ...removed.map((it) => finding('SL032', it, `${label(it)} is gone${since}.`)),
  ];
  return { baseline: false, previousScan: prev.scannedAt, added, changed, removed, findings };
}

function label(it) {
  return `${it.kind} "${it.name}"`;
}
