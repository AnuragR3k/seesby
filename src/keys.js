// Finds keys in a text by their shape. Nothing is sent anywhere to see if a key still works.
// The keys themselves must never be printed: callers say what they are for, with keyList().
import { ASK, KEY_RULES, QUIET } from './key-rules.js';

export { ASK, QUIET };

// A key may follow an escaped line break ("\nghp_...") or an escaped sign in an address (%3D).
const START = '(?:(?<![A-Za-z0-9_])|(?<=\\\\[nrt])|(?<=%[0-9A-Fa-f]{2}))';
const RULES = KEY_RULES.map(([name, has, shape, level]) => ({ name, has: has.split('|'), level, re: new RegExp(`${START}(?:${shape})(?![A-Za-z0-9])`, 'g') }));

// One pass over the text tells which rules can match at all. A text that begins with another
// one ("sk-ant-" with "sk-") is found by the short one.
const HAS = [...new Set(RULES.flatMap((r) => r.has))];
const SHORT = HAS.filter((h) => !HAS.some((o) => o !== h && h.startsWith(o)));
const QUICK = new RegExp(SHORT.map((h) => h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
const RULES_OF = new Map(SHORT.map((h) => [h, RULES.filter((r) => r.has.some((x) => x.startsWith(h)))]));
function rulesFor(text) {
  const use = new Set();
  const seen = new Set();
  QUICK.lastIndex = 0;
  for (let m; (m = QUICK.exec(text)); QUICK.lastIndex = m.index + 1) {
    if (seen.has(m[0])) continue;
    seen.add(m[0]);
    for (const r of RULES_OF.get(m[0])) if (r.has.some((h) => text.includes(h))) use.add(r);
  }
  return RULES.filter((r) => use.has(r));
}

const PRIVATE = /-----BEGIN[ A-Z0-9]{0,40}PRIVATE KEY(?: BLOCK)?-----/g;
const LOGIN = /(?<![a-z])(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?):\/\/[^\s:/@'"`]{0,128}:([^\s/@'"`]{8,256})@([A-Za-z0-9.-]{1,253})/gi;
const NEAR = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|[^.]*$)|(^|\.)(example(\.\w+)?|test|local|localhost|internal|invalid)$/i;
const EASY = /pass|secret|admin|root|user|test|postgres|change|[$<{}%*[\]]/i;

// What people write where a key belongs.
const MADE_UP = /example|sample|placeholder|dummy|fake|redacted|change_?me|replace|insert|your[_-]|not_?a?_?real|x{4}|\.{3}|\*{3}|(.)\1{5}|012345|123456789|abcdef[g0-9]|deadbeef/i;

/** How mixed the characters are, in bits for each one (Shannon). */
function mix(s) {
  const n = {};
  for (const c of s) n[c] = (n[c] ?? 0) + 1;
  return Object.values(n).reduce((sum, k) => sum - (k / s.length) * Math.log2(k / s.length), 0);
}

/** Whether it looks drawn by chance, and not like a placeholder or a name in code. */
function isReal(value, prefix) {
  const body = value.slice(value.indexOf(prefix) + prefix.length) || value;
  return !MADE_UP.test(value) && /[A-Z\d]/.test(body) && mix(body) >= (body.length < 24 ? 2.5 : 3);
}

/** The keys in a text that look real: [{ name, level, value }]. */
export function findKeys(text) {
  const out = [];
  const add = (key) => {
    if (!out.some((k) => k.value.includes(key.value))) out.push(key);
  };
  if (text.includes('PRIVATE KEY')) {
    for (const m of text.matchAll(PRIVATE)) {
      const [body] = text.slice(m.index + m[0].length, m.index + 5000).split('-----END');
      const line = body.match(/[A-Za-z0-9+/=]{40,}/)?.[0]; // code that only looks for a key has none
      if (line && /\d/.test(line) && /[a-z]/.test(line) && /[A-Z]/.test(line) && mix(line) >= 3.5) add({ name: null, value: line });
    }
  }
  for (const { name, has, level, re } of rulesFor(text)) {
    for (const [value] of text.matchAll(re)) if (isReal(value, has.find((h) => value.includes(h)))) add({ name, level, value });
  }
  if (text.includes('://')) {
    for (const [, password, host] of text.matchAll(LOGIN)) if (!NEAR.test(host) && !EASY.test(password) && isReal(password, '')) add({ name: 'database', value: password });
  }
  return out;
}

/** What the keys are for, in words: "a key for GitHub and a private key". */
export function keyList(keys) {
  const all = [...new Set(keys.map(({ name }) => (name === null ? 'a private key' : name === 'database' ? 'a database password' : `a key for ${name}`)))];
  if (all.length > 4) return `${all.slice(0, 3).join(', ')} and ${all.length - 3} more`;
  return all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0];
}

/** Takes out all that has the shape of a key, made-up ones too. */
export function hideKeys(text) {
  let out = text;
  // To its last line, or as far as it goes when the text was cut.
  if (out.includes('PRIVATE KEY')) out = out.replace(/-----BEGIN[ A-Z0-9]{0,40}PRIVATE KEY(?: BLOCK)?-----(?:(?:(?!-----)[\s\S]){0,20000}-----END[ A-Z0-9]{0,40}PRIVATE KEY(?: BLOCK)?-----|(?:\\[nr]|[A-Za-z0-9+/=\s]){0,20000})/g, '[REDACTED]');
  for (const { re } of rulesFor(out)) out = out.replace(re, '[REDACTED]');
  return out;
}

/** The start of a long text, without the word that was cut: half a key is not known as one. */
export const startOf = (text, max) => (text.length > max ? text.slice(0, max).replace(/\S{1,400}$/, '') : text);
