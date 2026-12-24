// seesby accept: hide a warning a person has read. It is tied to what the
// warning is about, so it comes back when that changes.
import crypto from 'node:crypto';
import { loadState, writeState } from './drift.js';
import { shortName, tilde } from './util.js';

// These say that something changed, which "approve" is for, or that something was
// not checked. Live findings are left out: their text is not in any file.
const NOT_HERE = /^SL0(3\d|50|6\d|83|9\d)$/;
export const needsApprove = (rule) => /^SL0(3\d|6[0-2])$/.test(rule);
export const canAccept = (rule) => !NOT_HERE.test(rule);

const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
export const place = (f) => `${f.client}:${f.source ?? ''}${f.item ? `:${f.item}` : ''}`;

/**
 * What one finding is about, as a hash. about: the item, or the settings, it was
 * found in. An item counts whole, with the scripts it runs. For settings the
 * sentence is enough, unless it cuts a list short.
 */
export function findingKey(f, about) {
  const content = about.kind ? [about.hash, about.files ?? null] : / and \d+ more/.test(f.detail) ? about.data : null;
  return crypto.createHash('sha256').update(JSON.stringify([f.rule, f.client, f.scope, f.project, f.source, f.item, f.detail, content])).digest('hex');
}

/**
 * Splits findings by what was accepted before. keys: Map of finding to key.
 * Returns { shown, hidden, open }, where open is what "accept" can pick from.
 */
export function splitAccepted(findings, keys, accepted) {
  const known = object(accepted);
  const shown = [];
  const hidden = [];
  const open = {};
  for (const f of findings) {
    const key = canAccept(f.rule) ? keys.get(f) : null;
    if (key && Object.hasOwn(known, key)) hidden.push({ ...f, acceptedOn: known[key]?.since ?? null, reason: known[key]?.reason ?? null });
    else {
      shown.push(f);
      if (key) open[key] = { rule: f.rule, client: f.client, source: f.source, item: f.item };
    }
  }
  return { shown, hidden, open };
}

/** Everything accepted, or null before the first scan. */
export function listAccepted(file) {
  const state = loadState(file);
  return state && Object.values(object(state.accepted));
}

/** Whether a person means this finding by name: its item, its file, or the two together. */
export function isCalled(f, name, home) {
  const item = f.item?.slice(f.item.indexOf(':') + 1);
  return [place(f), f.source, f.source && tilde(f.source, home), ...(f.item ? [f.item, item, shortName(item)] : [])].includes(name) || !!item?.endsWith(`/${name}`);
}

/**
 * Accept warnings the last scan showed, or with undo, show accepted ones again.
 * Nothing is read again. Returns { done, unknown, unclear: [{ name, places }] }, or
 * null before the first scan. If any name is unknown or unclear, nothing changes.
 */
export function accept(file, rule, names = [], { undo = false, reason, home, now = new Date() } = {}) {
  const state = loadState(file);
  if (!state) return null;
  state.findings = object(state.findings);
  state.accepted = object(state.accepted);
  const from = undo ? state.accepted : state.findings;
  const all = Object.entries(from).filter(([, f]) => f.rule === rule);
  const unknown = [];
  const unclear = [];
  const picked = new Map();
  for (const name of names.length ? names : [null]) {
    const found = all.filter(([, f]) => name === null || isCalled(f, name, home));
    const places = [...new Set(found.map(([, f]) => place(f)))];
    if (!found.length) unknown.push(name);
    else if (places.length > 1) unclear.push({ name, places });
    else for (const [key, f] of found) picked.set(key, f);
  }
  if (unknown.length || unclear.length) return { done: [], unknown, unclear };
  for (const [key, { rule: r, client, source, item }] of picked) {
    delete from[key];
    // Undone ones can be accepted again right away: the last scan did find them.
    if (undo) state.findings[key] = { rule: r, client, source, item };
    else state.accepted[key] = { rule: r, client, source, item, since: now.toISOString().slice(0, 10), ...(reason ? { reason } : {}) };
  }
  writeState(file, state);
  return { done: [...picked.values()], unknown, unclear };
}
