// What the allow rules of an agent add up to, for agents that match with "*".
import { coversHome } from '../util.js';

/** "*" stands for any text. Two pointers, so many stars do not make it slow. */
export function matches(pattern, text) {
  let [p, t, star, mark] = [0, 0, -1, 0];
  while (t < text.length) {
    if (pattern[p] === '*') [star, mark] = [p++, t];
    else if (p < pattern.length && (pattern[p] === text[t] || pattern[p] === '?')) [p, t] = [p + 1, t + 1];
    else if (star !== -1) [p, t] = [star + 1, ++mark];
    else return false;
  }
  while (pattern[p] === '*') p++;
  return p === pattern.length;
}

/** Rules are compared with each other. Past this, a made-up file could stall a scan. */
export const tooMuch = (patterns) => patterns.reduce((n, p) => n + p.length + 10, 0) > 30_000;

// Stand for a tool, command, server or address nobody has a rule for.
export const SOME = { command: 'zq9 w', tool: 'zq9_w', url: 'https://zq9.example/w' };

/** "python3 *" is about the program python3 with anything after it. Otherwise null. */
export const programOf = (pattern) => pattern.match(/^(.*[^\s*:])[\s:]+\*+$/s)?.[1].trim() ?? null;

export const wideFolders = (folders, home) => folders.filter((f) => /^[/*]+$/.test(f) || coversHome(f.replace(/[\\/]\*+$/, ''), home));

/** Settings that checkSettings reads the same way for each of these agents. */
export const verdict = (v = {}) => ({ all: [], shell: [], programs: [], tools: [], sites: [], wide: [], openNet: null, secrets: [], ...v });

/** OAuth secrets of servers, as [server, value]. */
export const oauthSecrets = (servers) => Object.entries(servers ?? {})
  .map(([name, s]) => [name, s?.oauth?.clientSecret ?? s?.oauth?.client_secret]).filter(([, v]) => typeof v === 'string');
