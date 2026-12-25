// Changes one setting inside the text of a JSON, JSONC or TOML file. Everything
// else stays as it is, byte for byte: comments, order, spaces and line endings.
import { isDeepStrictEqual } from 'node:util';
import { parseJson } from './util.js';
import { parseToml, valueStart } from './toml.js';

export class EditError extends Error {}

const UNSURE = 'it is written in a way Seesby cannot edit safely';
const TWICE = 'it holds the same setting twice';
const own = (o, k) => (o && typeof o === 'object' && Object.hasOwn(o, k) ? o[k] : undefined);
export const valueAt = (data, keys) => keys.reduce(own, data);

/**
 * changes: [{ keys, from, to }], where to is undefined to remove the setting.
 * Returns { text, lines }: the new text, and the line each change is on in the old one.
 * Throws an EditError unless the result differs in those settings and nothing else.
 */
export function editText(text, format, changes) {
  const { parse, locate, apply, comments } = FORMATS[format];
  try {
    if (changes.length > 200) throw new EditError('it needs more than 200 changes');
    const before = parse(text);
    const lines = changes.map(({ keys }) => text.slice(0, locate(text, keys).start).split('\n').length);
    let out = text;
    for (const c of changes) out = apply(out, locate(out, c.keys), c);

    const wanted = parse(text);
    for (const { keys, from, to } of changes) {
      const parent = valueAt(wanted, keys.slice(0, -1));
      if (valueAt(before, keys) !== from) throw new EditError(UNSURE);
      if (to === undefined) delete parent[keys.at(-1)];
      else parent[keys.at(-1)] = to;
    }
    if (!isDeepStrictEqual(parse(out), wanted) || !isDeepStrictEqual(comments(out), comments(text))) throw new EditError(UNSURE);
    return { text: out, lines };
  } catch (e) {
    throw e instanceof EditError ? e : new EditError(UNSURE);
  }
}

// ---------- JSON, with comments and trailing commas ----------

/** The members of every object with where they stand, and all comments. */
function readNodes(text) {
  let i = text.startsWith('\uFEFF') ? 1 : 0;
  const comments = [];
  const fail = () => {
    throw new EditError(UNSURE);
  };
  const skip = () => {
    for (;;) {
      while (/\s/.test(text[i] ?? '')) i++;
      const end = text.startsWith('//', i) ? text.indexOf('\n', i) : text.startsWith('/*', i) ? text.indexOf('*/', i + 2) : null;
      if (end === null) return;
      if (end === -1 && text[i + 1] === '*') fail();
      const stop = end === -1 ? text.length : text[i + 1] === '*' ? end + 2 : end;
      comments.push(text.slice(i, stop));
      i = stop;
    }
  };
  const string = () => {
    const start = i++;
    while (text[i] !== '"') {
      if (i >= text.length) fail();
      i += text[i] === '\\' ? 2 : 1;
    }
    return JSON.parse(text.slice(start, ++i));
  };
  // Reads up to the closing bracket. one: reads a single entry and returns it.
  const list = (close, one) => {
    const out = [];
    i++;
    for (skip(); text[i] !== close; skip()) {
      const entry = one();
      skip();
      entry.comma = text[i] === ',' ? i++ : null;
      out.push(entry);
      if (entry.comma === null && text[i] !== close) fail();
    }
    i++;
    return out;
  };
  const value = () => {
    const node = { start: i };
    if (text[i] === '"') string();
    else if (text[i] === '[') node.items = list(']', value);
    else if (text[i] === '{') {
      const names = new Set();
      node.members = list('}', () => {
        const start = i;
        if (text[i] !== '"') fail();
        const key = string();
        if (names.has(key)) throw new EditError(TWICE);
        names.add(key);
        skip();
        if (text[i++] !== ':') fail();
        skip();
        const v = value();
        return { key, start, value: v, end: v.end };
      });
    } else {
      const word = text.slice(i, i + 400).match(/^[-+.\w]+/);
      if (!word) fail();
      i += word[0].length;
    }
    node.end = i;
    return node;
  };
  skip();
  const root = value();
  skip();
  if (i < text.length) fail();
  return { root, comments };
}

function locateJson(text, keys) {
  let node = readNodes(text).root;
  let found;
  for (const key of keys) {
    const members = node.members ?? [];
    const at = members.findIndex((m) => m.key === key);
    if (at === -1) throw new EditError(UNSURE);
    found = { ...members[at], before: members[at - 1] };
    node = found.value;
  }
  return found;
}

function applyJson(text, m, { to }) {
  if (to !== undefined) return text.slice(0, m.value.start) + JSON.stringify(to) + text.slice(m.value.end);
  // The comma after it goes too, or for the last one the comma before it.
  const comma = m.comma ?? m.before?.comma ?? null;
  const cuts = [[m.start, m.end]];
  if (comma !== null) cuts.push([comma, comma + 1]);
  cuts.sort((a, b) => b[0] - a[0]);
  let out = text;
  let at = m.start;
  for (const [s, e] of cuts) {
    out = out.slice(0, s) + out.slice(e);
    if (s < at) at -= e - s;
  }
  // Then the line it leaves empty, or the space next to it.
  const line = out.lastIndexOf('\n', at - 1) + 1;
  const next = out.indexOf('\n', at);
  const starts = !out.slice(line, at).trim();
  const ends = next !== -1 && !out.slice(at, next).trim();
  if (starts && ends && line > 0) return out.slice(0, line) + out.slice(next + 1);
  if (!starts && (ends || (m.comma === null && m.before))) return out.slice(0, at).replace(/[ \t]+$/, '') + out.slice(at);
  return out.slice(0, at) + out.slice(at).replace(/^[ \t]+/, '');
}

/** Adds a setting that is not there yet, with the objects around it. Throws an EditError unless that is all that changes. */
export function addText(text, keys, value) {
  try {
    const { root, comments } = readNodes(text);
    let node = root;
    let depth = 0;
    for (; depth < keys.length; depth++) {
      const next = node.members?.find((m) => m.key === keys[depth]);
      if (!next) break;
      node = next.value;
    }
    if (!node.members || depth === keys.length) throw new EditError(UNSURE);
    const out = insertMember(text, node, keys[depth], keys.slice(depth + 1).reduceRight((v, k) => ({ [k]: v }), value));

    const wanted = parseJson(text);
    const parent = keys.slice(0, -1).reduce((o, k) => (own(o, k) === undefined ? put(o, k, {}) : o[k]), wanted);
    put(parent, keys.at(-1), value);
    if (!isDeepStrictEqual(parseJson(out), wanted) || !isDeepStrictEqual(readNodes(out).comments, comments)) throw new EditError(UNSURE);
    return out;
  } catch (e) {
    throw e instanceof EditError ? e : new EditError(UNSURE);
  }
}

/** Adds texts to the end of a list that is there. Throws an EditError unless that is all that changes. */
export function addItems(text, keys, values) {
  try {
    const { value: node } = locateJson(text, keys);
    if (!node.items || !values.length) throw new EditError(UNSURE);
    const { comments } = readNodes(text);
    const last = node.items.at(-1);
    const own = last && text.slice(text.lastIndexOf('\n', last.start - 1) + 1, last.start);
    // One under the other when the list is written so, else on the same line.
    const between = last && !own.trim() && last.start > node.start + own.length ? `${text.includes('\r\n') ? '\r\n' : '\n'}${own}` : ' ';
    const at = last ? last.end : node.start + 1;
    const out = `${text.slice(0, at)}${last ? `,${between}` : ''}${values.map((v) => JSON.stringify(v)).join(`,${between}`)}${text.slice(at)}`;

    const wanted = parseJson(text);
    valueAt(wanted, keys).push(...values);
    if (!isDeepStrictEqual(parseJson(out), wanted) || !isDeepStrictEqual(readNodes(out).comments, comments)) throw new EditError(UNSURE);
    return out;
  } catch (e) {
    throw e instanceof EditError ? e : new EditError(UNSURE);
  }
}

const put = (o, k, v) => Object.defineProperty(o, k, { value: v, enumerable: true, configurable: true, writable: true })[k];

/** Puts a member last in an object, with the spaces its neighbours have. */
function insertMember(text, node, key, value) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const unit = text.match(/\n([ \t]+)\S/)?.[1] ?? '  ';
  const indent = (at) => text.slice(text.lastIndexOf('\n', at - 1) + 1).match(/^[ \t]*/)[0];
  const last = node.members.at(-1);
  const close = node.end - 1;
  if (last && !text.slice(node.start, close).includes('\n')) {
    const at = last.comma === null ? last.end : last.comma + 1;
    return `${text.slice(0, at)}${last.comma === null ? ',' : ''} ${JSON.stringify(key)}: ${JSON.stringify(value)}${text.slice(at)}`;
  }
  const pad = last ? indent(last.start) : indent(node.start) + unit;
  const member = `${JSON.stringify(key)}: ${JSON.stringify(value, null, unit)}`.split('\n').join(eol + pad);
  // After any comment that follows the last member, which gets the comma it lacks.
  const head = text.slice(0, close).trimEnd();
  const comma = last?.comma === null;
  return `${comma ? `${head.slice(0, last.end)},${head.slice(last.end)}` : head}${eol}${pad}${member}${eol}${indent(node.start)}${text.slice(close)}`;
}

// ---------- MCP servers, and removing what was added ----------

/** Removes one setting or list entry. keys may end in the place in a list. Throws an EditError unless that is all that changes. */
export function removeText(text, keys) {
  try {
    const { root, comments } = readNodes(text);
    let node = root;
    let found;
    for (const key of keys) {
      const list = node.items ?? node.members ?? [];
      const at = node.items ? key : list.findIndex((m) => m.key === key);
      if (!list[at]) throw new EditError(UNSURE);
      found = { ...list[at], before: list[at - 1] };
      node = node.items ? found : found.value;
    }
    const out = applyJson(text, found, {});

    const wanted = parseJson(text);
    const parent = valueAt(wanted, keys.slice(0, -1));
    if (Array.isArray(parent)) parent.splice(keys.at(-1), 1);
    else delete parent[keys.at(-1)];
    if (!isDeepStrictEqual(parseJson(out), wanted) || !isDeepStrictEqual(readNodes(out).comments, comments)) throw new EditError(UNSURE);
    return out;
  } catch (e) {
    throw e instanceof EditError ? e : new EditError(UNSURE);
  }
}

const STRING = /"(?:[^"\\\n]|\\.)*"|'[^'\n]*'/y;
const GAP = /(?:\s|\/\/.*|\/\*[^]*?\*\/|#.*)*/y; // spaces and comments, of JSON and of TOML
const match = (re, text, at) => {
  re.lastIndex = at;
  return re.exec(text)?.[0];
};

/** Where each text in the list that opens at "open" starts and ends. */
function listItems(text, open) {
  if (text[open] !== '[') throw new EditError(UNSURE);
  const items = [];
  let i = open + 1;
  for (;;) {
    i += match(GAP, text, i).length;
    if (text[i] === ']') return items;
    const s = match(STRING, text, i);
    if (!s) throw new EditError(UNSURE);
    items.push([i, (i += s.length)]);
    i += match(GAP, text, i).length;
    if (text[i] === ',') i++;
    else if (text[i] !== ']') throw new EditError(UNSURE);
  }
}

/** Where the value of a setting starts, or null when it is not there. */
function valueFrom(text, format, keys) {
  if (format === 'json') return valueAt(parseJson(text), keys) === undefined ? null : locateJson(text, keys).value.start;
  const line = tomlLine(text, keys);
  if (line === -1) return null;
  const rows = text.split('\n');
  const from = valueStart(rows[line]);
  return rows.slice(0, line).reduce((n, r) => n + r.length + 1, 0) + from + rows[line].slice(from).match(/^\s*/)[0].length;
}

/**
 * Gives an MCP server another command: the first "drop" arguments go, and "put" comes in front.
 * keys lead to the server. Throws an EditError unless that is all that changes.
 */
export function editServer(text, format, keys, { command, drop = 0, put = [] }) {
  const { parse, comments } = FORMATS[format];
  try {
    const at = valueFrom(text, format, [...keys, 'command']);
    const old = at === null ? undefined : match(STRING, text, at);
    if (!old) throw new EditError(UNSURE);
    // The same quotes as before, so that turning it back gives the same file.
    const quote = (s) => (old[0] === "'" && !/['\n]/.test(s) ? `'${s}'` : JSON.stringify(s));
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const cuts = [[at, at + old.length, quote(command)]];
    const list = valueFrom(text, format, [...keys, 'args']);
    if (list === null) {
      // After the command: in JSON right behind it, in TOML on the next line.
      const end = format === 'json' ? at + old.length : (text + '\n').indexOf('\n', at) - (eol === '\r\n' && text.includes('\n', at) ? 1 : 0);
      const args = `[${put.map(quote).join(', ')}]`;
      cuts.push([end, end, format === 'json' ? `, "args": ${args}` : `${eol}args = ${args}`]);
    } else {
      const items = listItems(text, list);
      if (drop > items.length) throw new EditError(UNSURE);
      if (drop) {
        const [from, to] = [items[0][0], drop < items.length ? items[drop][0] : items[drop - 1][1]];
        if (text.slice(from, to).replace(new RegExp(STRING.source, 'g'), '').replace(/[\s,]/g, '')) throw new EditError(UNSURE);
        cuts.push([from, to, '']);
      }
      if (put.length) {
        const first = items[0]?.[0] ?? list + 1;
        const indent = text.slice(text.lastIndexOf('\n', first) + 1, first);
        // One under the other when the list is written so, else on the same line.
        const sep = items.length && !indent.trim() ? `,${eol}${indent}` : ', ';
        cuts.push([first, first, put.map(quote).join(sep) + (items.length ? sep : '')]);
      }
    }
    let out = text;
    for (const [s, e, add] of cuts.sort((a, b) => b[0] - a[0])) out = out.slice(0, s) + add + out.slice(e);

    const wanted = parse(text);
    const server = valueAt(wanted, keys);
    server.args = [...put, ...(server.args ?? []).slice(drop)];
    server.command = command;
    if (!isDeepStrictEqual(parse(out), wanted) || !isDeepStrictEqual(comments(out), comments(text))) throw new EditError(UNSURE);
    return out;
  } catch (e) {
    throw e instanceof EditError ? e : new EditError(UNSURE);
  }
}

// ---------- TOML: only text values on one line ----------

/** Adds "name = true" or "name = false" to a [table], and the table if it is not there. keys: [table, name]. */
export function addToml(text, [name, key], value) {
  try {
    if (typeof value !== 'boolean') throw new EditError(UNSURE);
    let table = [];
    let line = -1;
    parseToml(text, (n) => {
      if (n.header || n.array) table = n.keys;
      // Written as name.key = ... or name = { ... }, where a [table] may not follow.
      else if (!table.length && n.keys[0] === name) throw new EditError(UNSURE);
      if ((n.header || n.array) && n.keys.length === 1 && n.keys[0] === name) {
        if (n.array || line !== -1) throw new EditError(UNSURE);
        line = n.line;
      }
    });
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const rows = text.split('\n');
    const entry = `${key} = ${value}`;
    let out;
    if (line === -1) out = `${text}${text && !text.endsWith('\n') ? eol : ''}${text.trim() ? eol : ''}[${name}]${eol}${entry}${eol}`;
    else {
      const end = line === rows.length - 1;
      rows.splice(line + 1, 0, end ? entry : `${entry}${eol === '\r\n' ? '\r' : ''}`);
      if (end && eol === '\r\n') rows[line] += '\r';
      out = rows.join('\n');
    }
    const wanted = parseToml(text);
    put(own(wanted, name) ?? put(wanted, name, {}), key, value);
    if (!isDeepStrictEqual(parseToml(out), wanted)) throw new EditError(UNSURE);
    return out;
  } catch (e) {
    throw e instanceof EditError ? e : new EditError(UNSURE);
  }
}

/** The line a TOML setting is on, or -1. */
function tomlLine(text, keys) {
  const lists = new Map(); // how often each [[name]] was seen
  const seen = new Set();
  const full = (names) => names.reduce((out, k) => {
    const id = JSON.stringify([...out, k]);
    return [...out, k, ...(lists.has(id) ? [lists.get(id)] : [])];
  }, []);
  let table = [];
  let line = -1;
  parseToml(text, (n) => {
    if (n.array) {
      const id = JSON.stringify([...full(n.keys.slice(0, -1)), n.keys.at(-1)]);
      lists.set(id, (lists.get(id) ?? -1) + 1);
      table = full(n.keys);
      return;
    }
    const at = n.header ? full(n.keys) : [...table, ...n.keys];
    const id = `${n.header ? 'table' : 'value'} ${JSON.stringify(at)}`;
    if (seen.has(id)) throw new EditError(TWICE);
    seen.add(id);
    if (n.header) table = at;
    else if (isDeepStrictEqual(at, keys)) line = n.line;
  });
  return line;
}

function locateToml(text, keys) {
  const line = tomlLine(text, keys);
  if (line === -1) throw new EditError(UNSURE);
  const rows = text.split('\n');
  const begin = rows.slice(0, line).reduce((n, r) => n + r.length + 1, 0);
  const from = valueStart(rows[line]);
  const m = rows[line].slice(from).match(/^(\s*)(["'])[\w-]*\2(?=\s*(#[^]*)?$)/);
  if (from === -1 || !m) throw new EditError(UNSURE);
  const start = begin + from + m[1].length;
  return { start, end: begin + from + m[0].length, quote: m[2] };
}

function applyToml(text, { start, end, quote }, { to }) {
  if (typeof to !== 'string' || !/^[\w-]+$/.test(to)) throw new EditError(UNSURE);
  return text.slice(0, start) + quote + to + quote + text.slice(end);
}

const FORMATS = {
  json: { parse: parseJson, locate: locateJson, apply: applyJson, comments: (t) => readNodes(t).comments },
  toml: { parse: (t) => parseToml(t), locate: locateToml, apply: applyToml, comments: () => null },
};
