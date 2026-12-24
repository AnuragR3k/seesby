// A company's own rules: which MCP servers are allowed, and how much each rule weighs.
import { commandSources } from './advisories.js';
import { RULES, SEVERITIES, finding } from './rules.js';
import { cleanName } from './util.js';

export class PolicyError extends Error {}
/** Where seesby check looks, in the commit a change is compared with. */
export const POLICY_FILE = '.github/seesby-policy.json';

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const KEYS = ['allow', 'block', 'localPrograms', 'levels', 'message'];

/** Reads a policy. A mistake stops everything: a rule that is skipped in silence protects nobody. */
export function readPolicy(text, name = POLICY_FILE) {
  const no = (why) => {
    throw new PolicyError(`${cleanName(name, 400)}: ${why}`);
  };
  let d;
  try {
    d = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    no('this is not valid JSON.');
  }
  if (!isObject(d)) no('this must be an object, such as { "allow": ["mcp.example.com"] }.');
  const extra = Object.keys(d).find((k) => !KEYS.includes(k));
  if (extra) no(`"${cleanName(extra)}" is not known. Use ${KEYS.join(', ')}.`);
  for (const k of ['allow', 'block']) {
    if (d[k] === undefined) continue;
    if (!Array.isArray(d[k]) || d[k].some((x) => typeof x !== 'string' || !x.trim())) no(`"${k}" must be a list of names.`);
    const odd = d[k].find((x) => /\s|:\/\/|^npx$|^uvx$/.test(x.trim()) || /.@/.test(x));
    if (odd) no(`"${k}" has "${cleanName(odd, 200)}". Write only a package, image or host name, without a version or https://.`);
  }
  if (d.localPrograms !== undefined && !['allow', 'block'].includes(d.localPrograms)) no('"localPrograms" must be "allow" or "block".');
  if (d.message !== undefined && typeof d.message !== 'string') no('"message" must be text.');
  if (d.levels !== undefined && !isObject(d.levels)) no('"levels" must be an object, such as { "SL010": "high" }.');
  for (const [rule, level] of Object.entries(d.levels ?? {})) {
    if (!Object.hasOwn(RULES, rule)) no(`there is no rule "${cleanName(rule)}".`);
    if (!SEVERITIES.includes(level)) no(`the level of ${rule} must be one of ${SEVERITIES.join(', ')}.`);
  }
  return { allow: d.allow?.map(pattern), block: (d.block ?? []).map(pattern), local: d.localPrograms ?? 'allow', levels: d.levels ?? {}, message: d.message?.trim() ?? '' };
}

/** "@corp/*" and the like, as a test. The star is the only special sign. */
function pattern(s) {
  const parts = s.trim().toLowerCase().split(/\*+/);
  return (name) => {
    const n = name.toLowerCase();
    if (parts.length === 1) return n === parts[0];
    const last = parts.at(-1);
    if (!n.startsWith(parts[0])) return false;
    let at = parts[0].length;
    for (const p of parts.slice(1, -1)) {
      const next = n.indexOf(p, at);
      if (next === -1) return false;
      at = next + p.length;
    }
    return n.length - last.length >= at && n.endsWith(last);
  };
}

// Programs that only pass everything on to the address they are given.
const BRIDGES = new Set(['mcp-remote', 'supergateway', 'mcp-proxy', 'fastmcp-remote']);
const base = (w) => w.split(/[\\/]/).pop().replace(/\.(cmd|exe)$/i, '').toLowerCase();

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^\[|\]$/g, '') || null;
  } catch {
    return null;
  }
}

/** The image in "docker run ...". Options take a value unless they are known not to. */
function imageOf(args) {
  const at = args.findIndex((a) => a === 'run' || a === 'create');
  if (at === -1) return null;
  for (let i = at + 1; i < args.length; i++) {
    if (!args[i].startsWith('-')) return args[i].replace(/^docker\.io\//, '').replace(/@.*$/, '').replace(/:[^/:]*$/, '');
    if (!args[i].includes('=') && !/^(-[itdPq]+|--(rm|init|interactive|tty|detach|privileged|read-only|quiet|publish-all|no-healthcheck|oom-kill-disable))$/.test(args[i])) i++;
  }
  return null;
}

/**
 * What a server really is, never the name someone gave it: [{ what, name }].
 * name is null when it has a source that cannot be named, such as a Git address.
 */
export function identities(item) {
  const d = item.details;
  if (d.url) return [{ what: 'address', name: hostOf(d.url) }];
  if (!d.command) return [{ what: 'address', name: null }];
  const words = [d.command, ...d.args];
  const packages = commandSources(words);
  if (packages.length) {
    const bridged = packages.some((p) => BRIDGES.has(p?.name)) ? words.filter((w) => /^https?:\/\//i.test(w)).map((w) => ({ what: 'address', name: hostOf(w) })) : [];
    return [...packages.map((p) => ({ what: 'package', name: p?.name ?? null })), ...bridged];
  }
  const program = base(d.command);
  if (['docker', 'podman'].includes(program)) return [{ what: 'image', name: imageOf(d.args) }];
  return [{ what: 'local program', name: program }];
}

/** Servers the policy does not want. Off is fine: a server that is switched off is not used. */
export function checkPolicy(item, policy) {
  if (item.kind !== 'mcp-server' || item.details.disabled) return [];
  const all = identities(item);
  const say = (rule, id, why) => [finding(rule, item, `${id.name ? `The ${id.what} ${cleanName(id.name, 200)}` : `Its ${id.what} has no name that could be on a list`}${why}.${policy.message ? ` ${cleanName(policy.message, 300)}` : ''}`)];
  const listed = (tests, id) => id.name !== null && tests.some((t) => t(id.name));
  const blocked = all.find((id) => listed(policy.block, id));
  if (blocked) return say('SL091', blocked, ' is blocked');
  const missing = all.find((id) => (id.what === 'local program' ? policy.local === 'block' && !listed(policy.allow ?? [], id) : policy.allow && !listed(policy.allow, id)));
  return missing ? say('SL090', missing, missing.name ? ' is not on the list' : '') : [];
}

export const withLevels = (f, policy) => (Object.hasOwn(policy.levels, f.rule) ? { ...f, severity: policy.levels[f.rule] } : f);
