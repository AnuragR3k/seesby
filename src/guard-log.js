// What the guard stopped or asked about on this computer: ~/.seesby/guard.log, one JSON per line.
import fs from 'node:fs';
import path from 'node:path';
import { hideKeys, startOf } from './keys.js';
import { redact } from './rules.js';
import { cleanName } from './util.js';

const MAX = 1024 * 1024;
const fileIn = (home) => path.join(home, '.seesby', 'guard.log');

const about = ({ tool_input: i }) => [i?.command, i?.file_path, i?.notebook_path, i?.path].find((x) => typeof x === 'string') ?? '';

/** A log that cannot be written must not change the answer. */
export function noteStop(home, input, { decision, reason }, now = new Date()) {
  const file = fileIn(home);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    if (fs.existsSync(file) && fs.statSync(file).size > MAX) fs.renameSync(file, `${file}.old`);
    fs.appendFileSync(file, JSON.stringify({ at: now.toISOString(), tool: cleanName(input.tool_name, 200), decision, reason: cleanName(hideKeys(reason), 400), what: cleanName(redact(startOf(about(input), 2000)), 300) }) + '\n', { mode: 0o600 });
  } catch { /* the answer counts more */ }
}

/** The newest entries first. */
export function readStops(home, max = 50) {
  const read = (f) => {
    try {
      return fs.readFileSync(f, 'utf8').split('\n');
    } catch {
      return [];
    }
  };
  return [...read(`${fileIn(home)}.old`), ...read(fileIn(home))].flatMap((l) => {
    try {
      const e = JSON.parse(l);
      return typeof e?.at === 'string' && typeof e.reason === 'string' ? [e] : [];
    } catch {
      return []; // a line cut short
    }
  }).slice(-max).reverse();
}

/** The time on this computer's own clock, as "seesby activity" shows it. */
const local = (at) => {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return at.slice(0, 16);
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
};

export const stopsText = (list) => (list.length
  ? list.map((e) => `${cleanName(local(e.at))}  ${e.decision === 'deny' ? 'Stopped' : 'Asked  '}  ${cleanName(e.tool ?? '', 100)}  ${cleanName(e.what ?? '', 300)}\n    ${cleanName(e.reason.replace(/^Seesby: /, '').replace(/ If the user wants this, .*$/, ''), 400)}`).join('\n')
  : 'The guard has not stopped anything yet.');
