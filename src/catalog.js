// The team's list of approved MCP servers, one shared file: .github/seesby-catalog.json.
// It never holds a secret, only ${NAMES} that each person sets on their own computer.
import { mcpServerItems } from './inventory.js';
import { isSecretEntry, redact, redactArgs, SECRET_KEY } from './rules.js';
import { cleanName } from './util.js';

export class CatalogError extends Error {}
export const CATALOG_FILE = '.github/seesby-catalog.json';

const KEYS = ['about', 'command', 'args', 'env', 'type', 'url', 'headers'];
export const SERVER_NAME = /^[A-Za-z0-9][\w.-]{0,63}$/;
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isTextMap = (v) => isObject(v) && Object.values(v).every((x) => typeof x === 'string');

/** Reads the list as a Map of name to server. A mistake stops everything, as in a policy. */
export function readCatalog(text, name = CATALOG_FILE) {
  const no = (why) => {
    throw new CatalogError(`${cleanName(name, 400)}: ${why}`);
  };
  let d;
  try {
    d = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    no('this is not valid JSON.');
  }
  if (!isObject(d) || !isObject(d.servers) || Object.keys(d).length > 1) no('this must be an object with "servers" and nothing else.');
  const out = new Map();
  for (const [server, s] of Object.entries(d.servers)) {
    const at = `"${cleanName(server)}"`;
    if (!SERVER_NAME.test(server)) no(`${at} is not a name Seesby can use. Use letters, numbers, dots, - and _.`);
    if (!isObject(s)) no(`${at} must be an object.`);
    const extra = Object.keys(s).find((k) => !KEYS.includes(k));
    if (extra) no(`${at} has "${cleanName(extra)}", which is not known. Use ${KEYS.join(', ')}.`);
    for (const k of ['about', 'command', 'url']) if (s[k] !== undefined && (typeof s[k] !== 'string' || !s[k].trim())) no(`"${k}" of ${at} must be text.`);
    if (!s.command === !s.url) no(`${at} needs a "command" or a "url", and not both.`);
    for (const k of s.command ? ['type', 'headers'] : ['args', 'env']) if (s[k] !== undefined) no(`"${k}" of ${at} does not go with a "${s.command ? 'command' : 'url'}".`);
    if (s.args !== undefined && !(Array.isArray(s.args) && s.args.every((a) => typeof a === 'string'))) no(`"args" of ${at} must be a list of texts.`);
    for (const k of ['env', 'headers']) if (s[k] !== undefined && !isTextMap(s[k])) no(`"${k}" of ${at} must hold only texts.`);
    if (s.type !== undefined && !['http', 'sse'].includes(s.type)) no(`"type" of ${at} must be "http" or "sse".`);
    out.set(server, s);
  }
  return out;
}

// ---------- comparing ----------

/** Cursor and VS Code write ${env:NAME} for what Claude Code writes as ${NAME}. */
const plain = (s) => s.replace(/\$\{env:(\w+)\}/g, '${$1}');
const same = (a, b) => plain(a) === plain(b);
/** A value the team left open: "${TOKEN}" or "Bearer ${TOKEN}". */
const isOpen = (v) => /^(?:(?:Bearer|Basic|token) +)?\$\{\w+\}$/i.test(plain(v));

/** What a server someone has does differently from the one on the list. Values are never named. */
export function differences(details, server) {
  const out = [];
  let { command, args } = details;
  // On Windows, npx has to be started through cmd.
  if (command && /^cmd(\.exe)?$/i.test(command) && /^\/c$/i.test(args[0] ?? '') && args[1] && !args.slice(1).some((a) => /[&|<>^%"\r\n]/.test(a))) [command, args] = [args[1], args.slice(2)];
  const wanted = server.args ?? [];
  if (!same(command ?? '', server.command ?? '')) out.push('command');
  if (args.length !== wanted.length || args.some((a, i) => !same(a, wanted[i]))) out.push('arguments');
  if (!same(details.url ?? '', server.url ?? '')) out.push('address');
  if (details.headersHelper) out.push('headers helper');
  if (details.cwd) out.push('start folder');

  const compare = (what, has, list, fold) => {
    const left = new Map(Object.entries(list ?? {}).map(([k, v]) => [fold(k), v]));
    for (const [k, v] of has) {
      const expected = left.get(fold(k));
      left.delete(fold(k));
      if (expected === undefined || (!isOpen(expected) && (v === null || !same(v, expected)))) out.push(`${what} ${cleanName(k)}`);
    }
    // One that is still to be filled in changes nothing. One with a fixed value might.
    for (const [k, v] of left) if (!isOpen(v)) out.push(`${what} ${cleanName(k)}`);
  };
  compare('env', [...Object.entries(details.env), ...details.envVars.map((k) => [k, null])], server.env, (k) => k);
  compare('header', Object.entries(details.headers), server.headers, (k) => k.toLowerCase());
  return out;
}

/** The name on the list of exactly this server, whatever it is called here, or undefined. */
export const listedAs = (details, catalog) => [...catalog].find(([, s]) => !differences(details, s).length)?.[0];

/** As an item, to run the checks of a scan on it. */
export const asItem = (name, server) => mcpServerItems({ [name]: server }, { client: 'shared', scope: 'user', source: CATALOG_FILE })[0];

/** The ${NAMES} a person has to set. */
export const openNames = (server) => [...new Set([...JSON.stringify({ ...server, about: '' }).matchAll(/\$\{(?:env:)?(\w+)\}/g)].map((m) => m[1]))];

// ---------- putting a server on the list ----------

// A key inside an address or argument has no name to know it by, only its looks.
const RANDOM = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-|(?=[A-Za-z]*\d)(?=\d*[A-Za-z])[A-Za-z0-9]{20,}/i;
const OWN_FOLDER = /^(--?[\w-]+=)?(~[\\/]|\/(?!\/)|[A-Za-z]:[\\/]|\\\\)|file:\/\//;
const shout = (s) => s.replace(/\W+/g, '_').replace(/^(?=\d)/, '_').toUpperCase();

/** A server from someone's settings, fit to share. Every env and header value becomes a ${NAME}. */
export function shareable(name, details, about) {
  const no = (why) => {
    throw new CatalogError(`${cleanName(name)} cannot be shared as it is: ${why}`);
  };
  const { command, args, url } = details;
  if (!SERVER_NAME.test(name)) no('its name has other signs than letters, numbers, dots, - and _.');
  if (!command === !url) no('it needs a command or an address, and not both.');
  if (details.headersHelper) no('it runs a program to make its headers.');
  if (details.cwd) no('it starts in a folder of its own.');
  if ([command ?? '', ...args].some((a) => OWN_FOLDER.test(a))) no('it names a folder on this computer, which others do not have.');
  const hides = args.some((a, i) => redactArgs(args)[i] !== a && !/\$\{[\w:]+\}/.test(a)) || [command ?? '', ...args, url ?? ''].some((a) => RANDOM.test(a) || redact(a) !== a);
  if (hides || secretInUrl(url)) no('its arguments or address seem to hold a key or password. Move that to an env setting or a header first.');

  const open = (values, nameFor) => Object.fromEntries(Object.entries(values).map(([k, v]) => {
    if (isOpen(v)) return [k, plain(v)];
    if (/^(true|false|0|1)$/i.test(v) && !isSecretEntry(k, v)) return [k, v]; // such as READ_ONLY=true
    const scheme = v.match(/^(Bearer|Basic|token) +/i)?.[0] ?? '';
    return [k, `${scheme}\${${shout(nameFor(k))}}`];
  }));
  const env = open({ ...Object.fromEntries(details.envVars.map((k) => [k, ''])), ...details.env }, (k) => k);
  const headers = open(details.headers, (k) => (/^authorization$/i.test(k) ? `${name}_TOKEN` : `${name}_${k}`));
  return {
    ...(about ? { about } : {}),
    ...(command ? { command: plain(command), ...(args.length ? { args: args.map(plain) } : {}), ...(Object.keys(env).length ? { env } : {}) } : {
      ...(details.transport === 'sse' ? { type: 'sse' } : {}), url: plain(url), ...(Object.keys(headers).length ? { headers } : {}),
    }),
  };
}

function secretInUrl(url) {
  if (!url) return false;
  try {
    const u = new URL(url);
    return !!(u.username || u.password) || [...u.searchParams.keys()].some((k) => SECRET_KEY.test(k));
  } catch {
    return true;
  }
}

// ---------- writing it the way each agent reads it ----------

const forEditor = (s) => s.replace(/\$\{(\w+)\}/g, '${env:$1}');
const mapText = (v, f) => (typeof v === 'string' ? f(v) : Array.isArray(v) ? v.map((x) => mapText(x, f)) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapText(x, f)])));

/** Agents Seesby can add a server to: the project file, the key that holds the servers, and how one is written. */
export const AGENTS = {
  'claude-code': { file: '.mcp.json', key: 'mcpServers', write: ({ about, ...s }) => mapText(s.url ? { type: 'http', ...s } : s, plain) },
  cursor: { file: '.cursor/mcp.json', key: 'mcpServers', write: ({ about, type, ...s }) => mapText(mapText(s, plain), forEditor) },
  vscode: { file: '.vscode/mcp.json', key: 'servers', write: ({ about, ...s }) => mapText(mapText({ type: s.url ? 'http' : 'stdio', ...s }, plain), forEditor) },
};
