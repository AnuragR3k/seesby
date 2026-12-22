import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

export function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** Reads JSON, tolerating // comments and trailing commas (VS Code style). */
export function readJson(file) {
  const text = readText(file);
  if (text == null) return null;
  try {
    return JSON.parse(text);
  } catch {
    try {
      return JSON.parse(stripJsonc(text));
    } catch {
      return { __parseError: true };
    }
  }
}

function stripJsonc(text) {
  let out = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      out += c;
      if (c === '\\') out += text[++i];
      else if (c === '"') q = false;
    } else if (c === '"') {
      q = true;
      out += c;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2);
      if (i === -1) break;
      i++;
    } else out += c;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

export function exists(p) {
  try {
    fs.accessSync(p);
    return true;
  } catch {
    return false;
  }
}

export function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

export function listDir(p) {
  try {
    return fs.readdirSync(p, { withFileTypes: true });
  } catch {
    return [];
  }
}

export function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

/** JSON with sorted keys, so hashes do not change when key order does. */
export function stableStringify(v) {
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
  }
  return JSON.stringify(v);
}

const MAX_FILES = 200;
const MAX_BYTES = 2 * 1024 * 1024;

/** Hash every file under a directory (bounded), following no symlinks out. */
export function hashDir(dir) {
  const h = crypto.createHash('sha256');
  let files = 0;
  let bytes = 0;
  const walk = (d, rel) => {
    for (const e of listDir(d).sort((a, b) => a.name.localeCompare(b.name))) {
      if (files >= MAX_FILES || bytes >= MAX_BYTES) return;
      if (e.name === 'node_modules' || e.name === '.git') continue;
      const full = path.join(d, e.name);
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) walk(full, r);
      else if (e.isFile()) {
        let buf;
        try {
          buf = fs.readFileSync(full);
        } catch {
          continue;
        }
        files++;
        bytes += buf.length;
        h.update(r + '\0');
        h.update(buf);
      }
    }
  };
  walk(dir, '');
  return h.digest('hex');
}

/** Text from outside, made safe for a terminal: no control or invisible characters. */
export function cleanName(s, max = 64) {
  const out = String(s).replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '?');
  return out.length > max ? out.slice(0, max - 1) + '…' : out;
}

export function tilde(p, home) {
  if (home && p.startsWith(home + path.sep)) return '~' + p.slice(home.length);
  return p;
}
