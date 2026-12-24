// Which part of an item changed. A saved scan keeps one short hash per part, so
// the next one can name the part without keeping what it said.
import { redact, redactArgs } from './rules.js';
import { cleanName, sha256, stableStringify } from './util.js';

const MANY = 200; // files listed one by one; above this, top folders are

const hash = (v, n = 16) => sha256(stableStringify(v ?? null)).slice(0, n);
// Four characters tell that a value changed, and are too few to work out a secret.
const secret = (v) => hash(v, 4);
const both = (shown, raw) => hash(shown) + secret(raw);

/** { label: hash } for an item, or null when it is one file or too much to list. */
export function itemParts(it) {
  if (it.tree) return treeParts(it.tree);
  const d = it.details ?? {};
  const each = (label, map) => Object.entries(map ?? {}).map(([k, v]) => [`${label} ${k}`, secret(v)]);
  if (it.kind === 'mcp-server') {
    return Object.fromEntries([
      ['command', both(redact(d.command ?? ''), d.command)],
      ['arguments', both(redactArgs(d.args ?? []), d.args)],
      ['address', both(redact(d.url ?? ''), d.url)],
      ['type', hash(d.transport)],
      ['on or off', hash(!!d.disabled)],
      ['trust', hash(!!d.trusted)],
      ...(d.headersHelper ? [['headers helper', both(redact(d.headersHelper), d.headersHelper)]] : []),
      ...each('env', d.env),
      ...each('header', d.headers),
      ...(d.envVars ?? []).map((k) => [`env ${k} passed on`, '']),
    ]);
  }
  if (it.kind === 'hook') {
    return {
      command: both(redact(d.command ?? ''), d.command), address: both(redact(d.url ?? ''), d.url), 'when it runs': hash([d.event, d.matcher]), type: hash(d.type), prompt: hash(d.prompt),
    };
  }
  if (it.kind === 'plugin') {
    return {
      version: hash(d.version), commit: hash(d.gitCommitSha), 'where it comes from': both(redact(String(d.from ?? '')), d.from), folder: hash(d.installPath), 'on or off': hash(d.enabled ?? true),
    };
  }
  return null;
}

function treeParts(tree) {
  const files = Object.entries(tree);
  if (files.length <= MANY) return Object.fromEntries(files.map(([f, h]) => [`file ${f}`, h.slice(0, 16)]));
  const top = new Map();
  for (const [f, h] of files) {
    const at = f.indexOf('/');
    const label = at === -1 ? `file ${f}` : `folder ${f.slice(0, at)}`;
    top.set(label, [...(top.get(label) ?? []), f, h]);
  }
  return top.size > MANY ? null : Object.fromEntries([...top].map(([label, all]) => [label, hash(all)]));
}

/** Labels of the parts that differ. Empty when either side is not known, as in an older saved scan. */
export function changedParts(before, after) {
  if (!before || !after || typeof before !== 'object') return [];
  const has = (o, k) => Object.hasOwn(o, k);
  return [
    ...Object.keys(after).filter((k) => !has(before, k) || before[k] !== after[k]).map((k) => (has(before, k) ? k : `${k} (new)`)),
    ...Object.keys(before).filter((k) => !has(after, k)).map((k) => `${k} (gone)`),
  ].map((k) => cleanName(k, 200));
}
