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

/**
 * What a yes is kept under. A connector belongs to the user's account, so a yes lasts. Another
 * server may be a different one tomorrow under the same name, so there it is for this session.
 */
function keyOf(input) {
  const { name, source } = origin(input);
  if (source === 'claudeai') return JSON.stringify([source, name]);
  return typeof input.session_id === 'string' && input.session_id ? JSON.stringify([source, name, input.session_id]) : null;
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
const isLasting = (y) => typeof y?.key === 'string' && y.key.startsWith('["claudeai"') && typeof y.name === 'string' && typeof y.at === 'string';

export function saidYes(home, input) {
  const key = keyOf(input);
  return !!key && read(fileFor(home, 'yes', key))?.key === key;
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

/** Called after a tool ran. Only a call that was asked about counts, and only where a person answers. */
export function noteRan(home, input, now = new Date()) {
  if (typeof input?.tool_name !== 'string' || typeof input.tool_use_id !== 'string') return false;
  const asked = fileFor(home, 'asked', input.tool_use_id);
  const key = read(asked)?.key;
  if (!key || key !== keyOf(input)) return false;
  fs.unlinkSync(asked);
  if (['bypassPermissions', 'dontAsk'].includes(input.permission_mode)) return false;
  write(fileFor(home, 'yes', key), { key, name: cleanName(origin(input).name, 200), at: now.toISOString() });
  return true;
}

const lasting = (home) => files(home).flatMap((file) => {
  const y = path.basename(file).startsWith('yes-') ? read(file) : null;
  return isLasting(y) ? [{ ...y, file }] : [];
}).sort((a, b) => a.name.localeCompare(b.name));

export function yesText(home) {
  const list = lasting(home);
  return list.length ? `You said yes to these connectors, so the guard does not ask about them again:\n${list.map((y) => `  ${cleanName(y.name, 200)}  since ${cleanName(y.at.slice(0, 10))}`).join('\n')}` : 'The guard does not remember any connector.';
}

/** Returns how many were forgotten. */
export function forget(home, name) {
  const gone = lasting(home).filter((y) => y.name.toLowerCase() === name.toLowerCase());
  for (const y of gone) fs.unlinkSync(y.file);
  return gone.length;
}
