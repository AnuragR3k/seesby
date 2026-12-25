// seesby send: gives this computer's scan to the team server, and to nobody else.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { cleanName } from './util.js';

export class SendError extends Error {}

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/** Where to send to. The key and the scan never travel unencrypted, except on this computer. */
export function serverUrl(text) {
  let u;
  try {
    u = new URL(text);
  } catch {
    throw new SendError(`"${cleanName(text ?? '', 200)}" is not an address. Use one such as https://seesby.example.com`);
  }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOCAL.test(u.hostname))) throw new SendError('The address must start with https://, so that nobody on the way can read the scan.');
  if (u.username || u.password) throw new SendError('Leave the name and password out of the address.');
  return new URL('api/scans', `${u.origin}${u.pathname.replace(/\/*$/, '/')}`);
}

/** A random name for this computer, kept beside the saved scan, so that no other can replace its entry. */
export function computerId(file) {
  try {
    const { id } = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (/^[\w-]{32,100}$/.test(id)) return id;
  } catch { /* the first time */ }
  const id = randomBytes(32).toString('base64url');
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify({ id }) + '\n', { mode: 0o600 });
  return id;
}

const MAX_REPLY = 2 * 1024 * 1024;

/** The reply as JSON, or undefined. Reads no more than rules could ever need. */
async function readReply(res) {
  const parts = [];
  let size = 0;
  try {
    for await (const d of res.body) {
      size += d.length;
      if (size > MAX_REPLY) return undefined; // leaving the loop ends the download
      parts.push(d);
    }
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    return undefined;
  }
}

async function ask(url, key, options = {}, timeout = 30_000) {
  let res;
  try {
    res = await fetch(url, {
      ...options, redirect: 'error', signal: AbortSignal.timeout(timeout), headers: { Authorization: `Bearer ${key}`, ...options.headers },
    });
  } catch (e) {
    throw new SendError(`Could not reach ${url.host}: ${cleanName(e.cause?.code ?? e.cause?.message ?? e.message, 200)}.`);
  }
  if (res.ok) return res;
  const why = (await readReply(res))?.error;
  throw new SendError(typeof why === 'string' ? `${url.host} said: ${cleanName(why, 300)}` : `${url.host} answered with ${res.status}. Is this a Seesby server?`);
}

/** The company's rules, as { policy, catalog }, or null when the server has none. */
export async function fetchRules({ url, key }) {
  const res = await ask(new URL('rules', url), key);
  const d = await readReply(res);
  // Only a clear "no rules" may drop the ones this computer has.
  if (!d || typeof d !== 'object' || !('rules' in d) || (d.rules !== null && typeof d.rules?.policy !== 'string')) throw new SendError(`${url.host} did not say whether there are rules. Is this a Seesby server?`);
  return d.rules && { policy: d.rules.policy, catalog: typeof d.rules.catalog === 'string' ? d.rules.catalog : null };
}

/** rules: which rules the scan was made with. stops: from stopsToSend(). */
export async function sendScan({ url, key, id, name, scan, rules = null, stops }) {
  const res = await ask(url, key, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Seesby-Computer': id }, body: JSON.stringify({ name, scan, rules, stops }) });
  await res.body?.cancel();
}
