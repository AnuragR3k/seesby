// Minimal TOML reader: enough for agent config files (tables, dotted/quoted
// keys, strings, numbers, booleans, arrays, inline tables). Not a full TOML
// implementation: a line that is no table and no value is skipped.
import { readText } from './util.js';

// No prototype: a key may be called __proto__.
const table = () => Object.create(null);

/**
 * note: called with { header, array, keys, line } for each table and { keys, line } for each value.
 * Throws on a string, array or value that cannot be read.
 */
export function parseToml(source, note = () => {}) {
  const text = source.replace(/\r\n/g, '\n');
  const root = table();
  let current = root;
  let line = 0;

  for (let i = 0; i < text.length; i++) {
    const { code, end } = statement(text, i);
    const at = line;
    line += text.slice(i, end + 1).split('\n').length - 1;
    i = end;
    if (!code) continue;

    const arrTable = code.match(/^\[\[(.+)\]\]$/);
    if (arrTable) {
      const keys = splitKey(arrTable[1]);
      note({ header: true, array: true, keys, line: at });
      const parent = ensurePath(root, keys.slice(0, -1));
      const last = keys[keys.length - 1];
      if (!Array.isArray(parent[last])) parent[last] = [];
      const obj = table();
      parent[last].push(obj);
      current = obj;
      continue;
    }

    const header = code.match(/^\[(.+)\]$/);
    if (header) {
      const keys = splitKey(header[1]);
      note({ header: true, keys, line: at });
      current = ensurePath(root, keys);
      continue;
    }

    const eq = findTopLevel(code, '=');
    if (eq === -1) continue;
    const keys = splitKey(code.slice(0, eq));
    note({ keys, line: at });
    const value = parseValue(code.slice(eq + 1));
    ensurePath(current, keys.slice(0, -1))[keys[keys.length - 1]] = value;
  }
  return JSON.parse(JSON.stringify(root)); // plain objects again, with __proto__ as an ordinary key
}

/** Where the value on a line starts, or -1. */
export const valueStart = (line) => findTopLevel(line, '=') + 1 || -1;

/** Where the string that starts at i ends: "a", 'a', """a""" or '''a'''. Throws if it does not. */
function stringEnd(s, i) {
  const q = s[i];
  const long = s.startsWith(q.repeat(3), i);
  for (let j = i + (long ? 3 : 1); j < s.length; j++) {
    if (s[j] === '\n' && !long) break;
    if (s[j] === '\\' && q === '"' && (long || s[j + 1] !== '\n')) j++;
    else if (s[j] === q && !long) return j + 1;
    else if (long && s.startsWith(q.repeat(3), j)) {
      j += 3;
      for (let n = 0; n < 2 && s[j] === q; n++) j++; // up to two quotes more belong to the text
      return j;
    }
  }
  throw new Error('unclosed string');
}

/** The statement at i without its comments, and the line end after it. Lines go on inside brackets and long strings. */
function statement(text, i) {
  let code = '';
  let from = i;
  let depth = 0;
  while (i < text.length && (depth > 0 || text[i] !== '\n')) {
    const c = text[i];
    if (c === '"' || c === "'") {
      i = stringEnd(text, i);
      continue;
    }
    if (c === '#') {
      code += text.slice(from, i);
      while (i < text.length && text[i] !== '\n') i++;
      from = i;
      continue;
    }
    if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') depth--;
    i++;
  }
  if (depth > 0) throw new Error('unclosed bracket');
  return { code: (code + text.slice(from, i)).trim(), end: i };
}

function findTopLevel(s, ch, i = 0) {
  while (i < s.length && s[i] !== ch) i = s[i] === '"' || s[i] === "'" ? stringEnd(s, i) : i + 1;
  return i < s.length ? i : -1;
}

function splitKey(raw) {
  const keys = [];
  for (let i = 0; i <= raw.length; i++) {
    const dot = findTopLevel(raw, '.', i);
    const end = dot === -1 ? raw.length : dot;
    const key = raw.slice(i, end).trim();
    const quoted = key[0] === '"' || key[0] === "'";
    if (!key || (quoted ? stringEnd(key, 0) !== key.length : /["'\s]/.test(key))) throw new Error('bad key');
    keys.push(quoted ? stringText(key) : key);
    i = end;
  }
  return keys;
}

function ensurePath(obj, keys) {
  let cur = obj;
  for (const k of keys) {
    if (cur[k] === undefined || typeof cur[k] !== 'object' || cur[k] === null) cur[k] = table();
    else if (Array.isArray(cur[k])) {
      cur = cur[k][cur[k].length - 1];
      continue;
    }
    cur = cur[k];
  }
  return cur;
}

function parseValue(s) {
  const p = { s, i: 0 };
  const v = readValue(p);
  if (s.slice(p.i).trim()) throw new Error('text after a value');
  return v;
}

function skipWs(p) {
  while (p.i < p.s.length && /[\s,]/.test(p.s[p.i])) p.i++;
}

function readValue(p) {
  skipWs(p);
  const s = p.s;
  const c = s[p.i];
  if (c === '"' || c === "'") {
    const start = p.i;
    p.i = stringEnd(s, start);
    return stringText(s.slice(start, p.i));
  }
  if (c === '[') {
    p.i++;
    const arr = [];
    for (;;) {
      skipWs(p);
      if (p.i >= s.length) throw new Error('unterminated array');
      if (s[p.i] === ']') { p.i++; return arr; }
      arr.push(readValue(p));
    }
  }
  if (c === '{') {
    p.i++;
    const obj = table();
    for (;;) {
      skipWs(p);
      if (p.i >= s.length) throw new Error('unterminated table');
      if (s[p.i] === '}') { p.i++; return obj; }
      const eq = findTopLevel(s, '=', p.i);
      if (eq === -1) throw new Error('bad inline table');
      const keys = splitKey(s.slice(p.i, eq));
      p.i = eq + 1;
      const v = readValue(p);
      ensurePath(obj, keys.slice(0, -1))[keys[keys.length - 1]] = v;
    }
  }
  // A date may have a space before its time.
  const m = s.slice(p.i, p.i + 400).match(/^(\d{4}-\d\d-\d\d \d\d:)?[^,\]}\s]+/);
  if (!m) throw new Error('bad value');
  p.i += m[0].length;
  const tok = m[0];
  if (tok === 'true') return true;
  if (tok === 'false') return false;
  if (/^[+-]?\d[\d_]*(\.\d[\d_]*)?([eE][+-]?\d[\d_]*)?$/.test(tok)) return Number(tok.replace(/_/g, ''));
  return tok;
}

/** What a string with its quotes stands for. */
function stringText(raw) {
  const long = raw.length > 5 && raw.startsWith(raw[0].repeat(3));
  const s = long ? raw.slice(3, -3).replace(/^\n/, '') : raw.slice(1, -1);
  return raw[0] === '"' ? unescape(s) : s;
}

function unescape(s) {
  return s.replace(/\\(u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|[ \t]*\n\s*|.)/g, (_, e) => {
    if (e.includes('\n')) return ''; // a backslash at the end of a line joins it to the next
    if (e.length > 1) return String.fromCodePoint(parseInt(e.slice(1), 16));
    return { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', b: '\b', f: '\f' }[e] ?? e;
  });
}

/** null when the file is missing, { __parseError: true } when it is broken. */
export function readToml(file) {
  const text = readText(file);
  if (text == null) return null;
  try {
    return parseToml(text);
  } catch {
    return { __parseError: true };
  }
}
