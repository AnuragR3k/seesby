// Minimal TOML reader: enough for agent config files (tables, dotted/quoted
// keys, strings, numbers, booleans, arrays, inline tables). Not a full TOML
// implementation; unknown syntax is skipped rather than thrown.
import { readText } from './util.js';

// No prototype: a key may be called __proto__.
const table = () => Object.create(null);

/** note: called with { header, array, keys, line } for each table and { keys, line } for each value. */
export function parseToml(text, note = () => {}) {
  const root = table();
  let current = root;
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    let line = stripComment(lines[i]).trim();
    if (!line) continue;

    const arrTable = line.match(/^\[\[(.+)\]\]$/);
    if (arrTable) {
      const keys = splitKey(arrTable[1]);
      note({ header: true, array: true, keys, line: i });
      const parent = ensurePath(root, keys.slice(0, -1));
      const last = keys[keys.length - 1];
      if (!Array.isArray(parent[last])) parent[last] = [];
      const obj = table();
      parent[last].push(obj);
      current = obj;
      continue;
    }

    const header = line.match(/^\[(.+)\]$/);
    if (header) {
      const keys = splitKey(header[1]);
      note({ header: true, keys, line: i });
      current = ensurePath(root, keys);
      continue;
    }

    const eq = findTopLevel(line, '=');
    if (eq === -1) continue;
    const keys = splitKey(line.slice(0, eq));
    note({ keys, line: i });
    let rest = line.slice(eq + 1).trim();

    // Multi-line arrays and strings.
    while (needsMore(rest) && i + 1 < lines.length) {
      i++;
      rest += '\n' + (rest.startsWith('"""') || rest.startsWith("'''") ? lines[i] : stripComment(lines[i]));
    }

    let value;
    try {
      value = parseValue(rest.trim());
    } catch {
      continue;
    }
    const target = ensurePath(current, keys.slice(0, -1));
    target[keys[keys.length - 1]] = value;
  }
  return JSON.parse(JSON.stringify(root)); // plain objects again, with __proto__ as an ordinary key
}

/** Where the value on a line starts, or -1. */
export const valueStart = (line) => findTopLevel(line, '=') + 1 || -1;

function needsMore(s) {
  if (s.startsWith('"""')) return !(s.length > 3 && s.slice(3).includes('"""'));
  if (s.startsWith("'''")) return !(s.length > 3 && s.slice(3).includes("'''"));
  let depth = 0;
  let q = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '\\' && q === '"') i++;
      else if (c === q) q = null;
    } else if (c === '"' || c === "'") q = c;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') depth--;
  }
  return depth > 0;
}

function stripComment(line) {
  let q = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '\\' && q === '"') i++;
      else if (c === q) q = null;
    } else if (c === '"' || c === "'") q = c;
    else if (c === '#') return line.slice(0, i);
  }
  return line;
}

function findTopLevel(s, ch) {
  let q = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '\\' && q === '"') i++;
      else if (c === q) q = null;
    } else if (c === '"' || c === "'") q = c;
    else if (c === ch) return i;
  }
  return -1;
}

function splitKey(raw) {
  const keys = [];
  let buf = '';
  let q = null;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (q) {
      if (c === '\\' && q === '"') { buf += raw[++i]; continue; }
      if (c === q) { q = null; continue; }
      buf += c;
    } else if (c === '"' || c === "'") q = c;
    else if (c === '.') { keys.push(buf.trim()); buf = ''; }
    else buf += c;
  }
  keys.push(buf.trim());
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
  return v;
}

function skipWs(p) {
  while (p.i < p.s.length && /[\s,]/.test(p.s[p.i])) p.i++;
}

function readValue(p) {
  skipWs(p);
  const s = p.s;
  if (s.startsWith('"""', p.i)) {
    const end = s.indexOf('"""', p.i + 3);
    const v = s.slice(p.i + 3, end).replace(/^\n/, '');
    p.i = end + 3;
    return unescape(v);
  }
  if (s.startsWith("'''", p.i)) {
    const end = s.indexOf("'''", p.i + 3);
    const v = s.slice(p.i + 3, end).replace(/^\n/, '');
    p.i = end + 3;
    return v;
  }
  const c = s[p.i];
  if (c === '"') {
    let j = p.i + 1;
    let out = '';
    while (j < s.length && s[j] !== '"') {
      if (s[j] === '\\') { out += s[j] + s[j + 1]; j += 2; continue; }
      out += s[j++];
    }
    p.i = j + 1;
    return unescape(out);
  }
  if (c === "'") {
    const end = s.indexOf("'", p.i + 1);
    const v = s.slice(p.i + 1, end);
    p.i = end + 1;
    return v;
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
      const eq = findTopLevel(s.slice(p.i), '=');
      if (eq === -1) throw new Error('bad inline table');
      const keys = splitKey(s.slice(p.i, p.i + eq));
      p.i += eq + 1;
      const v = readValue(p);
      const t = ensurePath(obj, keys.slice(0, -1));
      t[keys[keys.length - 1]] = v;
    }
  }
  const m = s.slice(p.i).match(/^[^,\]\}\s]+/);
  if (!m) throw new Error('bad value');
  p.i += m[0].length;
  const tok = m[0];
  if (tok === 'true') return true;
  if (tok === 'false') return false;
  if (/^[+-]?\d[\d_]*(\.\d+)?([eE][+-]?\d+)?$/.test(tok)) return Number(tok.replace(/_/g, ''));
  return tok;
}

function unescape(s) {
  return s.replace(/\\(u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|.)/g, (_, e) => {
    if (e[0] === 'u' || e[0] === 'U') return String.fromCodePoint(parseInt(e.slice(1), 16));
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
