// A company's own rules: which MCP servers are allowed, and how much each rule weighs.
import { CATALOG_FILE, CatalogError, differences, listedAs, readCatalog } from './catalog.js';
import { commandSources, program, pypiName, splitWords } from './advisories.js';
import { RULES, SEVERITIES, finding } from './rules.js';
import { cleanName } from './util.js';

export class PolicyError extends Error {}
/** Where seesby check looks, in the commit a change is compared with. */
export const POLICY_FILE = '.github/seesby-policy.json';

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
// A name may say what it is: a package, an image, a host or a program.
const KIND = /^(?:(npm|pypi|image|host|program):)?(.*)$/s;
const KEYS = ['allowCatalog', 'allow', 'block', 'localPrograms', 'protectFiles', 'levels', 'message'];

/**
 * Reads a policy. A mistake stops everything: a rule that is skipped in silence protects nobody.
 * catalogText: returns the text of the team's list, for "allowCatalog", or null without one.
 */
export function readPolicy(text, name = POLICY_FILE, catalogText = () => null) {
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
    const odd = d[k].find((x) => {
      const name = x.trim().toLowerCase().match(KIND)[2];
      return !name || /\s|:\/\/|.@/.test(name) || /^(npx|uvx)$/.test(name) || (/:[^/]*$/.test(name) && !/^[\da-f:]+$/.test(name));
    });
    if (odd) no(`"${k}" has "${cleanName(odd, 200)}". Write only a package, image or host name, without a version, a port or https://.`);
  }
  if (d.protectFiles !== undefined && (!Array.isArray(d.protectFiles) || d.protectFiles.some((x) => typeof x !== 'string' || !x.trim() || /^[*/\s]*$/.test(x)))) no('"protectFiles" must be a list of file names, such as ["customers.csv", "secrets/*"].');
  if (d.localPrograms !== undefined && !['allow', 'block'].includes(d.localPrograms)) no('"localPrograms" must be "allow" or "block".');
  if (d.message !== undefined && typeof d.message !== 'string') no('"message" must be text.');
  if (d.levels !== undefined && !isObject(d.levels)) no('"levels" must be an object, such as { "SL010": "high" }.');
  for (const [rule, level] of Object.entries(d.levels ?? {})) {
    if (!Object.hasOwn(RULES, rule)) no(`there is no rule "${cleanName(rule)}".`);
    if (!SEVERITIES.includes(level)) no(`the level of ${rule} must be one of ${SEVERITIES.join(', ')}.`);
  }
  if (d.allowCatalog !== undefined && typeof d.allowCatalog !== 'boolean') no('"allowCatalog" must be true or false.');
  let catalog;
  if (d.allowCatalog) {
    const list = catalogText();
    if (list === null) no(`"allowCatalog" needs the list of your team, ${CATALOG_FILE.split('/').pop()}, in the same folder.`);
    try {
      catalog = readCatalog(list);
    } catch (e) {
      throw e instanceof CatalogError ? new PolicyError(e.message) : e;
    }
  }
  return { catalog, allow: (d.allow ?? (catalog ? [] : undefined))?.map(pattern), block: (d.block ?? []).map(pattern), protect: (d.protectFiles ?? []).map(filePattern), local: d.localPrograms ?? 'allow', levels: d.levels ?? {}, message: d.message?.trim() ?? '' };
}

/** "*.pem", "secrets/*" and the like, as a test of a whole path. A folder protects all that is in it. */
function filePattern(text) {
  const p = text.trim().replace(/\\/g, '/').replace(/^\.?\/|\/+$/g, '');
  const re = new RegExp(`(^|/)${p.split(/\*+/).map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}(/|$)`, 'i');
  return (file) => re.test(file);
}

const KINDS = { npm: 'package', pypi: 'package', image: 'image', host: 'address', program: 'local program' };
const imageName = (s) => s.replace(/^docker\.io\//, '').replace(/^library\//, '');

/** "@corp/*", "npm:left-pad" and the like, as a test of an identity. */
function pattern(entry) {
  const [, kind, text] = entry.trim().toLowerCase().match(KIND);
  const plain = star(imageName(text));
  const python = star(pypiName(text));
  return (id) => {
    if (id.name === null || (kind && (KINDS[kind] !== id.what || (id.ecosystem && id.ecosystem.toLowerCase() !== kind)))) return false;
    return (id.ecosystem === 'PyPI' ? python : plain)(id.name.toLowerCase());
  };
}

/** The star is the only special sign. */
function star(s) {
  const parts = s.split(/\*+/);
  return (n) => {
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

function hostOf(url) {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
    return /[${}]/.test(host) ? null : host || null;
  } catch {
    return null;
  }
}

const DOCKER_FLAGS = new Set('detach disable-content-trust help init interactive no-healthcheck no-hosts oom-kill-disable privileged publish-all quiet read-only replace rm rmi sig-proxy tls-verify tty use-api-socket'.split(' '));
const DOCKER_VALUES = new Set('add-host annotation attach blkio-weight cap-add cap-drop cgroup-parent cgroupns cidfile config context cpu-period cpu-quota cpu-rt-period cpu-rt-runtime cpu-shares cpus cpuset-cpus cpuset-mems detach-keys device device-cgroup-rule dns dns-option dns-search domainname entrypoint env env-file expose gpus group-add health-cmd health-interval health-retries health-start-interval health-start-period health-timeout host hostname ip ip6 ipc isolation label label-file link link-local-ip log-driver log-level log-opt mac-address memory memory-reservation memory-swap memory-swappiness mount name net net-alias network network-alias oom-score-adj pid pids-limit platform publish pull restart runtime secret security-opt shm-size stop-signal stop-timeout storage-opt sysctl tmpfs ulimit user userns uts volume volume-driver volumes-from workdir'.split(' '));

/** The image in "docker run ...", or null when an option leaves doubt about which word it is. */
function imageOf(args) {
  let run = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--') && a.length > 2) {
      const [name, inline] = a.slice(2).split(/=(.*)/s);
      if (inline !== undefined || DOCKER_FLAGS.has(name)) continue;
      if (!DOCKER_VALUES.has(name)) return null;
      i++;
    } else if (/^-[^-]/.test(a)) {
      // Letters may stand together, and the first that takes a value takes the rest: -itv/a:/b.
      if (/^-[itdPqD]*[aceHhlmpuvw]$/.test(a)) i++;
      else if (!/^-[itdPqD]*([aceHhlmpuvw].*)?$/s.test(a)) return null;
    } else if (!run) {
      if (a === 'container' || a === 'image') continue;
      if (a !== 'run' && a !== 'create') return null;
      run = true;
    } else return a === '--' ? null : imageName(a.replace(/@.*$/, '').replace(/:[^/:]*$/, '')).toLowerCase();
  }
  return null;
}

const SHELL = /^(ba|z|da|k|fi)?sh$/;

/** The commands inside bash -c "..." or cmd /c ..., or null when this is no such wrapper. */
function wrapped([command, ...args]) {
  const name = program(command);
  if (name === 'cmd') {
    const at = args.findIndex((a) => /^\/[ck]$/i.test(a));
    return at === -1 ? null : split(args.slice(at + 1).join(' '));
  }
  const at = SHELL.test(name) ? args.findIndex((a) => /^-[a-z]*c$/.test(a)) : -1;
  return at === -1 || !args[at + 1] ? null : split(args[at + 1]);
}
const split = (text) => (/[`(]/.test(text) ? null : text.split(/[;&|\n]+/).map((t) => splitWords([t])).filter((w) => w.length));

/** What one command runs. Everything it names counts, and null stands for what cannot be named. */
function commandIds(words, env, depth = 0) {
  const inner = depth < 5 ? wrapped(words) : null;
  if (inner?.length) return inner.flatMap((w) => commandIds(w, env, depth + 1));
  const name = program(words[0]);
  if (/[${}]/.test(name)) return [{ what: 'local program', name: null }];

  const all = splitWords(words);
  const packages = commandSources(words, env).map((p) => ({ what: 'package', name: p?.name ?? null, ecosystem: p?.ecosystem }));
  const images = all.flatMap((w, i) => (['docker', 'podman'].includes(program(w)) && (i === 0 || all[i + 1] === 'run') ? [{ what: 'image', name: imageOf(all.slice(i + 1)) }] : []));
  const addresses = packages.some((p) => BRIDGES.has(p.name)) ? all.flatMap((w) => w.match(/https?:\/\/[^\s"']+/gi) ?? []).map((u) => ({ what: 'address', name: hostOf(u.replace(/\}$/, '')) })) : [];
  // A bridge that names neither an address nor another package goes somewhere we cannot see.
  if (packages.some((p) => BRIDGES.has(p.name)) && !addresses.length && packages.length === 1 && !images.length) addresses.push({ what: 'address', name: null });
  // npx, uvx and docker are judged by what they run, everything else also by its own name.
  const runs = commandSources([words[0], ...words.slice(1).map((w) => (/\s/.test(w) ? '-' : w))]).length && ['npx', 'bunx', 'pnpx', 'npm', 'pnpm', 'yarn', 'bun', 'uvx', 'uv', 'pipx'].includes(name);
  return [...(runs || ['docker', 'podman'].includes(name) ? [] : [{ what: 'local program', name }]), ...images, ...packages, ...addresses];
}

/**
 * What a server really is, never the name someone gave it: [{ what, name }].
 * name is null when it has a source that cannot be named, such as a Git address.
 */
export function identities(item) {
  const d = item.details;
  const all = [
    ...(d.command ? commandIds([d.command, ...d.args], d.env) : []),
    ...(d.url || !d.command ? [{ what: 'address', name: d.url ? hostOf(d.url) : null }] : []),
    ...(d.headersHelper ? commandIds([d.headersHelper].flatMap((w) => splitWords([w])), {}) : []),
  ];
  return [...new Map(all.map((id) => [JSON.stringify(id), id])).values()];
}

/** Servers the policy does not want. One that is switched off is not used, but Claude Code does not know that setting. */
export function checkPolicy(item, policy) {
  if (item.kind !== 'mcp-server' || (item.details.disabled && item.client !== 'claude-code')) return [];
  const all = identities(item);
  const say = (rule, id, why) => [finding(rule, item, `${id.name ? `The ${id.what} ${cleanName(id.name, 200)}` : `It runs or reaches something (${id.what}) that cannot be named for sure, so it cannot be on a list`}${why}.${policy.message ? ` ${cleanName(policy.message, 300)}` : ''}`)];
  const listed = (tests, id) => tests.some((t) => t(id));
  const blocked = all.find((id) => listed(policy.block, id));
  if (blocked) return say('SL091', blocked, ' is blocked');
  if (policy.catalog && listedAs(item.details, policy.catalog) !== undefined) return [];
  const missing = all.find((id) => (id.what === 'local program' && id.name !== null ? policy.local === 'block' && !listed(policy.allow ?? [], id) : policy.allow && !listed(policy.allow, id)));
  // One that carries a name from the team's list but is another server deserves a word.
  const name = item.details.called ?? item.name;
  const twin = policy.catalog?.get(name);
  const differs = twin ? `. It is not the ${cleanName(name)} your team approved: ${differences(item.details, twin).join(', ')}` : '';
  return missing ? say('SL090', missing, `${missing.name ? ' is not on the list' : ''}${differs}`) : [];
}

export const withLevels = (f, policy) => (Object.hasOwn(policy.levels, f.rule) ? { ...f, severity: policy.levels[f.rule] } : f);
