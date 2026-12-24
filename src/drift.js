import fs from 'node:fs';
import path from 'node:path';
import { finding } from './rules.js';
import { changedParts, itemParts } from './parts.js';
import { cleanName, exists, isDir, shortName } from './util.js';

const VERSION = 1;
// What a saved state knows about. Older states lack some, and a file we did not
// look at last time is not a change.
const NEW_CLIENTS = ['gemini', 'copilot', 'shared', 'opencode', 'kiro', 'antigravity'];
const TRACKS = ['instructions', 'hook-scripts', 'big-skills', 'linked-files', 'cursor', 'vscode', 'modules', 'desktop-apps', 'server-scripts', 'whole-tree', 'mcp-above', 'editor-tasks', 'command-settings', ...NEW_CLIENTS];

export class StateError extends Error {}

/** The saved scan, or null before the first one. A damaged one is not a first scan: that would approve everything. */
export function loadState(file) {
  let s;
  try {
    s = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
  }
  if (s?.version === VERSION && s.items && typeof s.items === 'object') return s;
  throw new StateError(`${s?.version > VERSION ? 'A newer Seesby saved' : 'Seesby cannot read'} ${file}, so it cannot tell what changed. ${s?.version > VERSION ? 'Update Seesby.' : 'Restore the file, or delete it to start over. Starting over approves everything that is there now.'}`);
}

export function writeState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`; // two scans may run at once
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
}

const entry = (it, day) => ({
  parts: itemParts(it),
  hash: it.hash, kind: it.kind, name: it.name, client: it.client, scope: it.scope, project: it.project, source: it.source, ...(it.files ? { files: it.files } : {}), since: day,
});

/**
 * Save a scan. items and live are what the person approved; pending and
 * livePending are what this scan showed that differs from it (null: removed).
 * findings are the warnings it showed, accepted those a person hid. See accept.js.
 * parts holds a short hash per part of an item. See parts.js.
 * Only ids, hashes and names are stored: no config values, no tool text, no secrets.
 */
export function saveState(file, drift, { live = {}, livePending = {}, findings = {}, accepted = {}, now = new Date() } = {}) {
  const { approved: items, pending } = drift;
  writeState(file, { version: VERSION, scannedAt: now.toISOString(), tracks: TRACKS, items, pending, live, livePending, findings, accepted });
}

/**
 * Compare a scan with what was approved. The first scan is approved as it is.
 * projects: folders this scan looked at, so tools in others are not called gone.
 */
export function diff(prev, items, { projects = [], now = new Date() } = {}) {
  const day = now.toISOString().slice(0, 10);
  if (!prev) {
    return { baseline: true, added: [], changed: [], removed: [], findings: [], pending: {}, approved: Object.fromEntries(items.map((it) => [it.id, entry(it, day)])) };
  }
  const knows = (t) => (prev.tracks ?? []).includes(t);
  const approved = { ...prev.items };
  const pending = {};
  const added = [];
  const changed = [];
  const current = new Set();
  for (const it of items) {
    current.add(it.id);
    const old = prev.items[it.id];
    if (!old) {
      if ((it.kind === 'instructions' && !knows('instructions')) || (it.details?.found && !knows('linked-files')) || (it.track && !knows(it.track)) || (NEW_CLIENTS.includes(it.client) && !knows(it.client))) approved[it.id] = entry(it, day);
      else {
        const seen = prev.pending?.[it.id]?.since ?? day;
        pending[it.id] = entry(it, seen);
        added.push({ ...it, since: seen });
      }
      continue;
    }
    const files = knows(it.kind === 'mcp-server' ? 'server-scripts' : 'hook-scripts') ? changedFiles(old.files, it.files) : [];
    const hash = old.hash !== it.hash && (!it.big || knows('big-skills')) && (!it.rehash || knows(it.rehash));
    if (hash || files.length) {
      pending[it.id] = entry(it, day);
      changed.push({ ...it, changedFiles: files, changedParts: changedParts(old.parts, itemParts(it)), since: old.since ?? prev.scannedAt?.slice(0, 10) });
    } else approved[it.id] = entry(it, old.since ?? prev.scannedAt?.slice(0, 10) ?? day);
  }
  const looked = new Set(projects);
  const removed = Object.entries(prev.items)
    .filter(([id, v]) => !current.has(id) && (!v.project || looked.has(path.resolve(v.project)) || !isDir(v.project) || (v.kind === 'instructions' && !exists(v.source))))
    .map(([id, v]) => ({ id, ...v }));
  for (const it of removed) pending[it.id] = null;

  const findings = [
    ...changed.map((it) => finding(it.kind === 'instructions' ? 'SL033' : 'SL030', it, `Changed since ${it.since}.${partNote(it.changedParts)}${scriptNote(it.changedFiles)}`)),
    ...added.map((it) => finding(it.kind === 'instructions' ? 'SL033' : 'SL031', it, `New, first seen ${it.since}.`)),
    ...removed.map((it) => finding('SL032', it, 'No longer there.')),
  ];
  return { baseline: false, previousScan: prev.scannedAt, added, changed, removed, findings, pending, approved };
}

/**
 * Approve what the last scan showed: everything, or the items named. Nothing is
 * read again, so a change made after that scan still shows up in the next one.
 * Returns { approved: [{ id, what }], unknown, unclear: [{ name, ids }] }, or null
 * before the first scan. If any name is unknown or unclear, nothing is approved.
 */
export function approve(file, names = [], now = new Date()) {
  const state = loadState(file);
  if (!state) return null;
  const pending = state.pending ?? {};
  const livePending = state.livePending ?? {};
  const waiting = [...new Set([...Object.keys(pending), ...Object.keys(livePending)])];
  const about = (id) => pending[id] ?? state.items[id] ?? {};
  const unknown = [];
  const unclear = [];
  const picked = new Set(names.length ? [] : waiting);
  for (const name of names) {
    const ids = waiting.filter((id) => id === name || about(id).name === name || `${about(id).kind}:${about(id).name}` === name || shortName(about(id).name ?? '') === name || about(id).name?.endsWith(`/${name}`));
    if (!ids.length) unknown.push(name);
    else if (ids.length > 1) unclear.push({ name, ids });
    else picked.add(ids[0]);
  }
  if (unknown.length || unclear.length) return { approved: [], unknown, unclear };

  const day = now.toISOString().slice(0, 10);
  const approved = [];
  for (const id of picked) {
    const { kind, name, client } = about(id);
    const what = [];
    if (Object.hasOwn(pending, id)) {
      what.push(pending[id] === null ? 'removed' : state.items[id] ? 'changed' : 'new');
      if (pending[id]) state.items[id] = { ...pending[id], since: day };
      else {
        delete state.items[id];
        delete state.live?.[id];
      }
      delete pending[id];
    }
    if (Object.hasOwn(livePending, id)) {
      what.push('live tools changed');
      state.live[id] = livePending[id];
      delete livePending[id];
    }
    approved.push({ id, kind, name, client, what: what.join(', ') });
  }
  if (approved.length) writeState(file, state);
  return { approved, unknown, unclear };
}

export function changedFiles(a = {}, b = {}) {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((f) => a[f] !== b[f]);
}

function partNote(parts) {
  return parts.length ? ` What: ${parts.slice(0, 6).join(', ')}${parts.length > 6 ? ` and ${parts.length - 6} more` : ''}.` : '';
}

function scriptNote(files) {
  return files.length ? ` Script: ${files.map((f) => cleanName(path.basename(f))).join(', ')}.` : '';
}
