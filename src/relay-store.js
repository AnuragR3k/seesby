// What the relay approved, one small file per server in ~/.seesby/relay.
// Only names, hashes and dates are kept: no tool text, no commands, no keys.
import fs from 'node:fs';
import path from 'node:path';
import { StateError, writeState } from './drift.js';
import { cleanName, sha256, stableStringify } from './util.js';

const dirIn = (home) => path.join(home, '.seesby', 'relay');

/** A server is its name, command and arguments. Change one and it is a new server. */
export const serverFile = (home, name, command, args) => path.join(dirIn(home), `${sha256(stableStringify([name, command, args]))}.json`);

/**
 * { name, tools, pending, instructions, pendingInstructions }. tools: Map of approved tools, null before
 * the first tool list. pending: Map of held back tools. instructions: the approved hash, null for
 * none, undefined before the first hello. A damaged file throws: starting over would approve everything.
 */
export function load(file, name) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { name, tools: null, pending: new Map() };
  }
  try {
    const s = JSON.parse(text);
    const map = (o) => {
      if (!o || typeof o !== 'object' || Array.isArray(o) || !Object.values(o).every((v) => typeof v?.hash === 'string')) throw new Error();
      return new Map(Object.entries(o));
    };
    const hash = (h) => h === undefined || h === null || typeof h === 'string';
    if (s.version !== 1 || typeof s.name !== 'string' || !hash(s.instructions) || !hash(s.pendingInstructions)) throw new Error();
    return { name: s.name, tools: s.tools === null ? null : map(s.tools), pending: map(s.pending), instructions: s.instructions, pendingInstructions: s.pendingInstructions };
  } catch {
    throw new StateError(`Seesby cannot read ${file}, so it holds everything back. Restore the file, or delete it to start over.`);
  }
}

export function save(file, s) {
  writeState(file, { version: 1, ...s, tools: s.tools && Object.fromEntries(s.tools), pending: Object.fromEntries(s.pending) });
}

/** Every saved server: [{ file, state }] or [{ file, error }]. */
function servers(home) {
  let names = [];
  try {
    names = fs.readdirSync(dirIn(home)).filter((f) => f.endsWith('.json')).sort();
  } catch { /* nothing saved yet */ }
  return names.map((f) => {
    const file = path.join(dirIn(home), f);
    try {
      return { file, state: load(file) };
    } catch (e) {
      return { file, error: e.message };
    }
  });
}

/**
 * Approve what is waiting for a server: everything, or the tools named ("instructions" for the
 * server's instructions). It takes what the relay saw and reads nothing again.
 * Returns { approved: [names], unknown: [names] }, or null if no server has that name.
 * If any name is unknown, nothing is approved.
 */
export function approveRelay(home, name, names = [], now = new Date()) {
  const all = servers(home);
  const mine = all.filter((s) => s.state && (s.state.name === name || cleanName(s.state.name) === name));
  if (!mine.length) {
    const broken = all.find((s) => s.error);
    if (broken) throw new StateError(broken.error);
    return null;
  }
  const waiting = (s) => [...s.pending.keys(), ...(s.pendingInstructions ? ['instructions'] : [])];
  const known = new Set(mine.flatMap((s) => waiting(s.state)).flatMap((n) => [n, cleanName(n)]));
  const unknown = names.filter((n) => !known.has(n));
  if (unknown.length) return { approved: [], unknown };

  const pick = (n) => !names.length || names.includes(n) || names.includes(cleanName(n));
  const at = now.toISOString().slice(0, 10);
  const approved = [];
  for (const { file, state } of mine) {
    const before = approved.length;
    for (const [tool, v] of state.pending) {
      if (!pick(tool)) continue;
      (state.tools ??= new Map()).set(tool, { hash: v.hash, at });
      state.pending.delete(tool);
      approved.push(tool);
    }
    if (state.pendingInstructions && pick('instructions')) {
      state.instructions = state.pendingInstructions;
      delete state.pendingInstructions;
      approved.push('instructions');
    }
    if (approved.length > before) save(file, state);
  }
  return { approved, unknown };
}

export function relayText(home) {
  const list = servers(home);
  if (!list.length) return 'The relay has not seen any server yet.';
  return list.map(({ state: s, error }) => {
    if (error) return error;
    const waiting = [...s.pending].map(([tool, v]) => `  waiting: ${cleanName(tool)} (${v.why === 'new' || v.why === 'changed' ? v.why : 'suspicious text'}, seen ${cleanName(v.at)})`);
    if (s.pendingInstructions) waiting.push('  waiting: instructions');
    const head = `${cleanName(s.name)}: ${s.tools?.size ?? 0} approved, ${waiting.length} waiting`;
    return [head, ...waiting, ...(waiting.length ? [`  To approve: seesby relay approve ${cleanName(s.name)}`] : [])].join('\n');
  }).join('\n');
}
