// What "seesby send" tells the team server about the guard: each thing it stopped or asked
// about, and how many actions there were. Never the command itself, which stays in
// ~/.seesby/record.jsonl on this computer.
import { readRecord } from './record.js';

export const STOP_DAYS = 30;
const MAX_STOPS = 500;
const DAY = 86_400_000;

/**
 * { days: [{ day, client, actions, stopped, asked }], list: [{ at, client, server, tool, result, reason }] },
 * the newest first. Always the last 30 days, in UTC: the server knows what it already has, so a
 * lost or repeated send changes nothing. The counts hold also when the list is cut.
 */
export function stopsToSend(home, now = new Date()) {
  const since = new Date(Math.floor(now.getTime() / DAY) * DAY - (STOP_DAYS - 1) * DAY);
  const days = new Map();
  const list = [];
  for (const { at, client = null, server, tool, result, reason } of readRecord(home, { max: Infinity, since })) {
    const day = at.slice(0, 10);
    const key = `${day} ${client}`;
    if (!days.has(key)) days.set(key, { day, client, actions: 0, stopped: 0, asked: 0 });
    const n = days.get(key);
    n.actions++;
    if (result !== 'stopped' && result !== 'asked') continue;
    n[result]++;
    if (list.length < MAX_STOPS) list.push({ at, client, server, tool, result, reason });
  }
  return { days: [...days.values()], list };
}
