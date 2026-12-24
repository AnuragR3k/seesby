import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const MAX_READ = 200 * 1024 * 1024; // a real ~/.claude.json can hold tens of MB
const MAX_DEPTH = 200;

/** Files that are there but could not be used: too large, or a collector failed on them. See scan.js. */
export const unread = new Set();
/** The file read last, to name it when a collector fails. */
export const reading = { file: null };

/** The text of a file, or null. A device or pipe is not read: it may never end. */
export function readText(file) {
  if (unread.has(file)) return null;
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return null;
    if (st.size > MAX_READ) {
      unread.add(file);
      return null;
    }
    reading.file = file;
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** Text for any value. String() throws for { toString: 1 }. */
export function asText(v) {
  try {
    return String(v);
  } catch {
    return JSON.stringify(v);
  }
}

/** list.push(...more) fails when more is very long. */
export function add(list, more) {
  for (const x of more) list.push(x);
}

/** Whether p, with links followed, lies outside dir. */
export function outside(dir, p) {
  const [from, to] = [dir, p].map(realPath);
  const rel = path.relative(from, to);
  return rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel);
}

export function realPath(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

/** Whether a folder is the home folder or holds it. */
export function coversHome(p, home) {
  const full = p.replace(/^~(?=$|[\\/])/, () => home);
  return path.isAbsolute(full) && (home + path.sep).startsWith(path.resolve(full).replace(/[\\/]$/, '') + path.sep);
}

/** Reads JSON, tolerating // comments and trailing commas (VS Code style). */
export function readJson(file) {
  const text = readText(file);
  if (text == null) return unread.has(file) ? { __parseError: true } : null;
  try {
    const data = parseJson(text);
    return tooDeep(data) ? { __parseError: true } : data;
  } catch {
    return { __parseError: true };
  }
}

/** No real settings file is this deep, and code that calls itself would fail on it. */
function tooDeep(data) {
  let level = [data];
  for (let depth = 0; level.length; depth++) {
    if (depth > MAX_DEPTH) return true;
    const next = [];
    for (const v of level) if (v && typeof v === 'object') for (const x of Object.values(v)) if (x && typeof x === 'object') next.push(x);
    level = next;
  }
  return false;
}

/** The same for text. Windows editors may put a BOM first. Throws if it is broken. */
export function parseJson(text) {
  const t = text.replace(/^\uFEFF/, '');
  try {
    return JSON.parse(t);
  } catch {
    return JSON.parse(stripJsonc(t));
  }
}

function stripJsonc(text) {
  let out = '';
  let q = false;
  let comma = ''; // a comma and the space after it, left out before a closing bracket
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      out += c;
      if (c === '\\') out += text[++i];
      else if (c === '"') q = false;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2);
      if (i === -1) break;
      i++;
    } else if (comma && /\s/.test(c)) comma += c;
    else {
      out += /[}\]]/.test(c) ? comma.slice(1) : comma;
      comma = c === ',' ? c : '';
      if (!comma) out += c;
      q = c === '"';
    }
  }
  return out + comma;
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

const isFile = (p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};
export const inModules = (p) => /(^|\/)node_modules\//.test(p);

const MAX_FILES = 2000;
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_TEXT = 1024 * 1024;
const SCRIPT = /\.(sh|bash|zsh|fish|ps1|psm1|bat|cmd|py|js|mjs|cjs|ts|rb|pl|php|lua|applescript|scpt)$/i;
const DOC = /\.(md|mdc|txt|rst|html?|ya?ml|json|toml)$/i;

// Shells skip NUL bytes, and Windows scripts may be UTF-16.
const readable = (buf) => buf.toString('utf8').replaceAll('\0', '');

/** 'script', 'doc' or null for a file an agent might run or read. */
function textType(name, buf) {
  if (buf.length > MAX_TEXT) return null;
  if (SCRIPT.test(name)) return 'script';
  if (buf.includes(0)) return null;
  if ( buf.toString('latin1', 0, 2) === '#!') return 'script';
  return DOC.test(name) ? 'doc' : null;
}

/**
 * Hash every file under a directory, linked files included, and return the
 * text of its scripts and documents. Past the limits only names and sizes count.
 * tree: the hash of each file, by path.
 * A link to a folder counts by where it points. more: holds links or node_modules,
 * which versions up to 0.7.0 left out of the hash.
 */
export function readTree(dir) {
  const h = crypto.createHash('sha256');
  let files = 0;
  let bytes = 0;
  const texts = [];
  const tree = {};
  let big = false;
  let more = false;
  // Defined, not assigned: a file may be called __proto__.
  const note = (r, data) => Object.defineProperty(tree, r, { value: sha256(data), enumerable: true });
  const walk = (d, rel) => {
    // node_modules last: it must not use up the limits before the item's own files.
    const last = (e) => e.name === 'node_modules';
    for (const e of listDir(d).sort((a, b) => last(a) - last(b) || a.name.localeCompare(b.name))) {
      if (e.name === '.git') continue;
      if (last(e) || e.isSymbolicLink()) more = true;
      const full = path.join(d, e.name);
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) walk(full, r);
      else if (e.isSymbolicLink() && !isFile(full)) {
        const to = fs.readlinkSync(full);
        h.update(`${r}\0link ${to}\0`);
        note(r, `link ${to}`);
      } else if (e.isFile() || e.isSymbolicLink()) {
        let buf;
        try {
          if (files >= 200 || bytes >= 2 * 1024 * 1024) big = true; // where 0.1.0 previews stopped reading
          if (files >= MAX_FILES || bytes >= MAX_BYTES) {
            const { size } = fs.statSync(full);
            h.update(`${r}\0${size}\0`);
            note(r, `size ${size}`);
            continue;
          }
          buf = fs.readFileSync(full);
        } catch {
          continue;
        }
        files++;
        bytes += buf.length;
        h.update(r + '\0');
        h.update(buf);
        note(r, buf);
        const type = textType(e.name, buf);
        if (type) texts.push({ path: r, text: readable(buf), type });
      }
    }
  };
  walk(dir, '');
  return { hash: h.digest('hex'), files: texts, big, more, tree };
}

const SYSTEM_DIR = /^(\/usr|\/bin|\/sbin|\/opt\/homebrew|\/nix|[A-Za-z]:\\Windows)[\\/]/i;

/**
 * Script files a shell command names: [{ path, hash, text }]. Other files, such
 * as logs, and programs in system folders are left out. command may be a list of
 * words that are not split further, as for an MCP server.
 */
export function commandScripts(command, { home, project, pluginRoot, cwd = project }) {
  const vars = { HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: project, CLAUDE_PLUGIN_ROOT: pluginRoot, GEMINI_PROJECT_DIR: project, PLUGIN_ROOT: pluginRoot, COPILOT_PLUGIN_ROOT: pluginRoot, CURSOR_PLUGIN_ROOT: pluginRoot, CURSOR_PROJECT_DIR: project, DEVIN_PROJECT_DIR: project, ROOT_WORKSPACE_PATH: project, workspaceFolder: project, userHome: home };
  const words = (s) => (s.match(/(?:[^\s"';&|()<>]|"[^"]*"|'[^']*')+/g) ?? []).map((w) => w.replace(/["']/g, ''));
  const all = Array.isArray(command) ? command : words(command).flatMap((w) => (/\s/.test(w) ? [w, ...words(w)] : [w]));
  const out = new Map();
  for (const w of all) {
    const p = w.replace(/^~(?=[\\/])/, () => home ?? '~').replace(/\$\{?(\w+)\}?|%(\w+)%/g, (m, a, b) => vars[a ?? b] ?? m);
    const file = path.isAbsolute(p) ? p : cwd && /[\\/.]/.test(p) ? path.join(cwd, p) : null;
    if (!file || out.has(file) || SYSTEM_DIR.test(file)) continue;
    try {
      const st = fs.statSync(file);
      if (!st.isFile()) continue;
      if (st.size > MAX_BYTES) {
        if (st.mode & 0o111) out.set(file, { path: file, hash: `size:${st.size}`, text: '' });
        continue;
      }
      const buf = fs.readFileSync(file);
      const type = textType(file, buf);
      if (type === 'script' || (st.mode & 0o111 && type !== 'doc')) out.set(file, { path: file, hash: sha256(buf), text: (buf.includes(0) && type !== 'script') || buf.length > MAX_TEXT ? '' : readable(buf) });
    } catch { /* missing or unreadable */ }
  }
  return [...out.values()];
}

/** Text from outside, made safe for a terminal: no control or invisible characters. */
export function cleanName(s, max = 64) {
  const out = String(s).replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '?');
  return out.length > max ? out.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '') + '…' : out;
}

/** A name without the long ID folders that synced skills sit in. */
export function shortName(name) {
  const parts = String(name).split('/');
  return parts.filter((p, i) => i === parts.length - 1 || !/^[0-9a-f]{8}[0-9a-f_-]{16,}$/i.test(p)).join('/');
}

export function tilde(p, home) {
  if (home && p.startsWith(home + path.sep)) return '~' + p.slice(home.length);
  return p;
}
