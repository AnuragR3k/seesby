// The part of YAML that agents' permission files and front matter use: maps, lists,
// [a, b] and {a: b}, quotes, comments and | or > text. Anchors and tags are not read.
import { readText } from './util.js';

const MAX_TEXT = 1024 * 1024;
const MAX_DEPTH = 40;

/** Like readJson: null without a file, { __parseError: true } when it cannot be read as YAML. */
export function readYaml(file) {
  const text = readText(file);
  return text == null ? null : tryYaml(text);
}

/** The settings between the first two --- lines of a Markdown file, or null. */
export function frontMatter(text) {
  const lines = text.slice(0, MAX_TEXT).replace(/^\uFEFF/, '').split(/\r?\n/);
  const end = lines[0]?.trimEnd() === '---' ? lines.findIndex((l, i) => i && l.trimEnd() === '---') : -1;
  return end === -1 ? null : tryYaml(lines.slice(1, end).join('\n'));
}

function tryYaml(text) {
  if (text.length > MAX_TEXT) return { __parseError: true };
  try {
    return parseYaml(text);
  } catch {
    return { __parseError: true };
  }
}

export function parseYaml(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  let at = 0;
  const indentOf = (l) => l.length - l.trimStart().length;
  const next = () => {
    while (at < lines.length && (/^\s*(#|$)/.test(lines[at]) || /^(---|\.\.\.)\s*$/.test(lines[at]))) at++;
    if (at >= lines.length) return -1;
    if (/^ *\t/.test(lines[at])) throw new Error('tab');
    return indentOf(lines[at]);
  };

  const block = (indent, depth) => {
    if (depth > MAX_DEPTH) throw new Error('depth');
    if (/^-(\s|$)/.test(lines[at].trimStart())) return blockList(indent, depth);
    return keyEnd(lines[at].trimStart()) === -1 ? value(lines[at++].trim(), indent - 1, depth) : blockMap(indent, depth);
  };
  const blockList = (indent, depth) => {
    const out = [];
    while (next() === indent && /^-(\s|$)/.test(lines[at].trimStart())) {
      const rest = lines[at].trimStart().slice(1);
      if (!rest.trim() || rest.trim().startsWith('#')) {
        at++;
        out.push(next() > indent ? block(indentOf(lines[at]), depth + 1) : null);
      } else {
        // "- a: b" opens a map that starts where its first key stands.
        const inner = indent + 1 + indentOf(rest);
        lines[at] = ' '.repeat(inner) + rest.trimStart();
        out.push(block(inner, depth + 1));
      }
    }
    if (next() > indent) throw new Error('indent');
    return out;
  };
  const blockMap = (indent, depth) => {
    const out = {};
    while (next() === indent && !/^-(\s|$)/.test(lines[at].trimStart())) {
      const line = lines[at++].trimStart();
      const end = keyEnd(line);
      if (end === -1) throw new Error('key');
      const rest = line.slice(end + 1).trim();
      let v = null;
      if (rest && !rest.startsWith('#')) v = value(rest, indent, depth);
      else {
        const n = next();
        if (n > indent || (n === indent && /^-(\s|$)/.test(lines[at].trimStart()))) v = block(n, depth + 1);
      }
      put(out, scalar(line.slice(0, end).trim()), v);
    }
    if (next() > indent) throw new Error('indent');
    return out;
  };
  /** What follows "key:" or "- ", with the lines below that belong to it. */
  const value = (first, indent, depth) => {
    if (/^[|>][-+\d]*\s*(#.*)?$/.test(first)) {
      const own = [];
      while (at < lines.length && (!lines[at].trim() || indentOf(lines[at]) > indent)) own.push(lines[at++]);
      const cut = Math.min(...own.filter((l) => l.trim()).map(indentOf));
      return own.map((l) => l.slice(cut)).join(first[0] === '|' ? '\n' : ' ').trimEnd();
    }
    if (/^[[{]/.test(first)) {
      const own = [first];
      for (const open = openBrackets(); !open(own.at(-1)); own.push(lines[at++])) if (at >= lines.length) throw new Error('bracket');
      return flow(own.join('\n'), depth);
    }
    if (/^["']/.test(first)) {
      const own = [first];
      for (let l = first; closing(l, 0) === -1; own.push(l.slice(1))) {
        if (at >= lines.length) throw new Error('quote');
        l = first[0] + lines[at++].trim();
      }
      return scalar(own.join(' '));
    }
    const own = [plain(first)];
    while (at < lines.length && lines[at].trim() && indentOf(lines[at]) > indent && !/^\s*#/.test(lines[at])) {
      if (keyEnd(lines[at].trim()) !== -1) throw new Error('indent');
      own.push(plain(lines[at++].trim()));
    }
    return scalar(own.join(' '));
  };

  const n = next();
  if (n === -1) return null;
  const out = block(n, 0);
  if (next() !== -1) throw new Error('rest');
  return out;
}

// Defined, not assigned: a key may be called __proto__.
const put = (o, k, value) => Object.defineProperty(o, String(k), { value, enumerable: true, writable: true, configurable: true });
const plain = (s) => s.replace(/(^|\s)#.*/, '').trimEnd();

/** Where the ":" after a key is, or -1. */
function keyEnd(line) {
  if (/^["']/.test(line)) {
    const end = closing(line, 0);
    return end !== -1 && line.slice(end + 1).trimStart()[0] === ':' ? line.indexOf(':', end) : -1;
  }
  return /^[[{]/.test(line) ? -1 : line.search(/:(\s|$)/);
}

function closing(s, from) {
  const q = s[from];
  for (let i = from + 1; i < s.length; i++) {
    if (q === '"' && s[i] === '\\') i++;
    else if (s[i] === q && q === "'" && s[i + 1] === q) i++;
    else if (s[i] === q) return i;
  }
  return -1;
}

function scalar(s) {
  if (/^["']/.test(s)) {
    const end = closing(s, 0);
    if (end === -1 || !/^\s*(#.*)?$/.test(s.slice(end + 1))) throw new Error('quote');
    const inner = s.slice(1, end);
    return s[0] === "'" ? inner.replaceAll("''", "'") : inner.replace(/\\(.)/g, (m, c) => ({ n: '\n', t: '\t' })[c] ?? c);
  }
  if (/^[&*!%@`]/.test(s)) throw new Error('not supported');
  if (/^(null|~|)$/.test(s)) return null;
  return s === 'true' ? true : s === 'false' ? false : s;
}

/** A function to give line after line, true once every bracket is closed. */
function openBrackets() {
  let depth = 0;
  return (line) => {
    for (let i = 0; i < line.length; i++) {
      if ((line[i] === '"' || line[i] === "'") && /[\s[{,:]/.test(line[i - 1] ?? ' ')) {
        const end = closing(line, i);
        if (end === -1) throw new Error('quote');
        i = end;
      } else if (line[i] === '#' && /\s/.test(line[i - 1] ?? ' ')) break;
      else if ('[{'.includes(line[i])) depth++;
      else if (']}'.includes(line[i])) depth--;
    }
    return depth <= 0;
  };
}

function flow(s, depth) {
  let i = 0;
  const skip = () => {
    for (; i < s.length; i++) {
      if (s[i] === '#' && /\s/.test(s[i - 1] ?? ' ')) while (i < s.length && s[i] !== '\n') i++;
      else if (!/\s/.test(s[i])) return;
    }
  };
  const word = (stop) => {
    if (s[i] === '"' || s[i] === "'") {
      const end = closing(s, i);
      if (end === -1) throw new Error('quote');
      const v = scalar(s.slice(i, end + 1));
      i = end + 1;
      return v;
    }
    const from = i;
    while (i < s.length && !stop(s[i], s[i + 1]) && !(s[i] === '#' && /\s/.test(s[i - 1] ?? ' '))) i++;
    return scalar(s.slice(from, i).trim());
  };
  const any = (d) => {
    if (d > MAX_DEPTH) throw new Error('depth');
    skip();
    if (s[i] === '[' || s[i] === '{') {
      const [map, end] = s[i++] === '{' ? [true, '}'] : [false, ']'];
      const out = map ? {} : [];
      for (skip(); s[i] !== end; skip()) {
        if (i >= s.length) throw new Error('bracket');
        if (map) {
          const key = word((c, after) => ',}'.includes(c) || (c === ':' && /[\s,}]/.test(after ?? ' ')));
          skip();
          put(out, key, s[i] === ':' ? (i++, any(d + 1)) : null);
        } else out.push(any(d + 1));
        skip();
        if (s[i] === ',') i++;
        else if (s[i] !== end) throw new Error('comma');
      }
      i++;
      return out;
    }
    return word((c) => ',]}'.includes(c));
  };
  const out = any(depth);
  skip();
  if (i < s.length) throw new Error('rest');
  return out;
}
