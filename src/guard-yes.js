// Servers that Seesby cannot check, such as the connectors of a Claude account, are asked
// about once. When the tool then runs, the user has said yes, and that is kept in
// ~/.seesby/guard: one small file for each, so that hooks running side by side lose nothing.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { cleanName } from './util.js';

const DAY = 86_400_000;
const dirIn = (home) => path.join(home, '.seesby', 'guard');
const fileFor = (home, kind, key) => path.join(dirIn(home), `${kind}-${createHash('sha256').update(key).digest('hex').slice(0, 40)}.json`);

/** Where Claude Code says a tool's server came from. Versions before 2.1.274 do not say. */
export function origin(input) {
  const s = input.mcp_server;
  if (s && typeof s === 'object' && typeof s.name === 'string' && typeof s.source === 'string') return { name: s.name, source: s.source, app: s.source === 'sdk' || s.built_in === true };
  return { name: input.tool_name.split('__')[1] ?? '', source: null, app: false };
}

// In these modes Claude Code still asks when a hook tells it to, and refuses the call when nobody
// can answer. But an app that starts Claude Code may answer by itself there.
const LOOSE = ['bypassPermissions', 'dontAsk'];

/** Whether a yes to this call is kept after the session. */
export const lasts = (input) => origin(input).source === 'claudeai' && !LOOSE.includes(input.permission_mode);

/**
 * What a yes is kept under. A connector belongs to the user's account, so a yes lasts. Another
 * server may be a different one tomorrow under the same name, so there it is for this session.
 * A yes given in a loose mode counts only in that session and that mode, for connectors too.
 */
function keyOf(input, mode = input.permission_mode) {
  const { name, source } = origin(input);
  const loose = LOOSE.includes(mode);
  if (source === 'claudeai' && !loose) return JSON.stringify([source, name]);
  return typeof input.session_id === 'string' && input.session_id ? JSON.stringify([source, name, input.session_id, ...(loose ? [mode] : [])]) : null;
}

const read = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};
function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const next = `${file}.${process.pid}`;
  fs.writeFileSync(next, JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(next, file);
}
const files = (home) => {
  try {
    return fs.readdirSync(dirIn(home)).map((f) => path.join(dirIn(home), f));
  } catch {
    return [];
  }
};
const isConnector = (y) => typeof y?.key === 'string' && y.key.startsWith('["claudeai"') && typeof y.name === 'string' && typeof y.at === 'string';
// One that counts for a session has the session and the mode in its key as well.
const isLasting = (y) => {
  try {
    return isConnector(y) && JSON.parse(y.key).length === 2;
  } catch {
    return false;
  }
};

export function saidYes(home, input) {
  // What was allowed in a stricter mode is fine in a loose one, but not the other way around.
  return [keyOf(input), keyOf(input, null)].some((key) => !!key && read(fileFor(home, 'yes', key))?.key === key);
}

/** Called when the user is about to be asked. */
export function noteAsked(home, input, now = Date.now()) {
  const key = keyOf(input);
  if (!key || typeof input.tool_use_id !== 'string' || !input.tool_use_id) return;
  try {
    write(fileFor(home, 'asked', input.tool_use_id), { key });
    for (const f of files(home)) {
      const days = path.basename(f).startsWith('asked-') ? 1 : 30;
      if (now - fs.statSync(f).mtimeMs > days * DAY && !isLasting(read(f))) fs.unlinkSync(f);
    }
  } catch { /* then the user is asked again */ }
}

/**
 * Called after a tool ran. Only a call that was asked about counts. The key holds a loose mode, so
 * a call that ran because the mode was changed to one while the question was open does not count.
 */
export function noteRan(home, input, now = new Date()) {
  if (typeof input?.tool_name !== 'string' || typeof input.tool_use_id !== 'string') return false;
  const asked = fileFor(home, 'asked', input.tool_use_id);
  const key = read(asked)?.key;
  if (!key) return false;
  fs.unlinkSync(asked);
  if (key !== keyOf(input)) return false;
  write(fileFor(home, 'yes', key), { key, name: cleanName(origin(input).name, 200), at: now.toISOString() });
  return true;
}

const connectors = (home, which) => files(home).flatMap((file) => {
  const y = path.basename(file).startsWith('yes-') ? read(file) : null;
  return which(y) ? [{ ...y, file }] : [];
}).sort((a, b) => a.name.localeCompare(b.name));

export function yesText(home) {
  const list = connectors(home, isLasting);
  return list.length ? `You said yes to these connectors, so the guard does not ask about them again:\n${list.map((y) => `  ${cleanName(y.name, 200)}  since ${cleanName(y.at.slice(0, 10))}`).join('\n')}` : 'The guard does not remember any connector.';
}

/** Also forgets what counts for one session only. Returns how many were forgotten. */
export function forget(home, name) {
  const gone = connectors(home, isConnector).filter((y) => y.name.toLowerCase() === name.toLowerCase());
  for (const y of gone) fs.unlinkSync(y.file);
  return gone.length;
}
