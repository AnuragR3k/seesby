// What "seesby guard" says about commands and files, before Claude Code runs a command or
// opens a file. It is a net for accidents and simple attacks, not a wall: a program that
// an agent writes and starts can still do anything that the user can.
import fs from 'node:fs';
import path from 'node:path';
import { gitStep, keysInCommit } from './guard-commit.js';
import { cloudKeys } from './guard-cloud.js';
import { BOMB, danger, dangerTogether } from './guard-danger.js';
import { ASK, QUIET, findKeys, hideKeys, keyList } from './keys.js';
import { PIPE_TO_SHELL } from './text.js';
import { commands, innerCode, programs } from './shell-words.js';
import { cleanName, tilde } from './util.js';

export class GuardError extends Error {}
const MAX_COMMAND = 100_000;

const deny = (reason) => ({ decision: 'deny', reason: `Seesby: ${reason} If the user wants this, they can do it themselves in a terminal. Do not try another way.` });
const ask = (reason) => ({ decision: 'ask', reason: `Seesby: ${reason}` });
const worst = (list) => list.find((d) => d?.decision === 'deny') ?? list.find(Boolean) ?? null;

// Files that hold keys and passwords. Paths are compared with "/" and without regard to case.
const KEYS = [
  [/(^|\/)\.ssh\/(?!(config|known_hosts|authorized_keys)([\w.-]*)$|[^/]*\.pub$)[^/]+$/i, 'an SSH key'],
  [/(^|\/)(\.ssh|\.gnupg)\/?$/i, 'the folder with your keys'],
  [/(^|\/)\.gnupg\/(private-keys|secring|.*\.key$)/i, 'a private key'],
  [/(^|\/)id_(rsa|dsa|ecdsa|ed25519)(_sk)?$/i, 'an SSH key'],
  [/(^|\/)\.aws\/(credentials|sso\/cache|cli\/cache)/i, 'your AWS keys'],
  [/(^|\/)(\.config\/)?gcloud\/(credentials\.db|access_tokens\.db|legacy_credentials|application_default_credentials\.json)/i, 'your Google Cloud keys'],
  [/(^|\/)\.azure\/(accessTokens|msal_token_cache|service_principal)/i, 'your Azure keys'],
  [/(^|\/)\.kube\/config$/i, 'the keys of your clusters'],
  [/(^|\/)\.docker\/config\.json$/i, 'your Docker passwords'],
  [/(^|\/)[._]netrc$/i, 'saved passwords'],
  [/(^|\/)\.(git-credentials|pgpass|my\.cnf|pypirc|npmrc|cargo\/credentials(\.toml)?|vault-token|terraform\.d\/credentials[\w.]*)$/i, 'saved passwords or tokens'],
  [/(^|\/)\.config\/(gh\/hosts\.yml|git\/credentials|op\/)/i, 'saved passwords or tokens'],
  [/(^|\/)(\.password-store|keyrings|Library\/Keychains)(\/|$)/i, 'your password store'],
  [/(^|\/)(Login Data|logins\.json|key4\.db|Cookies|cookies\.sqlite)$/i, 'the passwords or cookies of a browser'],
  [/(^|\/)\.(claude\/\.credentials|codex\/auth|gemini\/oauth_creds)\.json$/i, 'the sign-in of an AI agent'],
  [/(^|\/)etc\/(shadow|gshadow|sudoers(\.d\/[^/]+)?)$/i, 'the passwords of this computer'],
  [/\.(kdbx|p12|pfx|jks|keystore)$/i, 'a store of keys or passwords'],
];
// A .env in a project often has to be read, so a person decides.
const ENV = /(^|\/)\.env(\.(?!example$|sample$|template$|dist$|defaults?$|test$)[\w-]+)*$|(^|\/)\.envrc$/i;
const OURS = /(^|\/)\.(seesby|strayload)(\/|$)/i;
const SETTINGS = /(^|\/)(\.claude\/settings(\.local)?\.json|\.claude\.json|managed-settings\.json|managed-settings\.d\/.*|\.codex\/(hooks\.json|config\.toml)|\.cursor\/(hooks|mcp|permissions|cli-config|cli|sandbox)\.json)$/i;
// Files that are run by themselves later, by a shell, the system or Git.
const STARTS = /(^|\/)(\.(bashrc|bash_profile|bash_login|profile|zshrc|zprofile|zshenv|zlogin)|\.config\/fish\/config\.fish|\.ssh\/authorized_keys|\.ssh\/config|\.config\/(autostart|systemd\/user)\/.+|Library\/LaunchAgents\/.+|etc\/(cron[\w.]*|crontab|profile|rc\.local|systemd)(\/.*)?|\.git\/hooks\/[^/]+(?<!\.sample)|Microsoft\.PowerShell_profile\.ps1|Start Menu\/Programs\/Startup\/.+)$/i;

/** A path as a shell would open it, where that can be told: ~ and $HOME filled in, ".." taken out. */
function resolve(word, { cwd, home }) {
  let p = word.replace(/^file:\/\//, '').replace(/^~(?=[\\/]|$)/, () => home).replace(/^(\$HOME|\$\{HOME\}|\$env:USERPROFILE|%USERPROFILE%)(?=[\\/]|$)/i, () => home);
  if (/^[\w$({]/.test(p) && /^\$/.test(p)) return p; // another variable: not known here
  p = path.isAbsolute(p) || /^[A-Za-z]:/.test(p) ? p : path.join(cwd, p);
  return path.normalize(p);
}
const slashes = (p) => p.replace(/\\/g, '/');

const DISK_MS = 3000; // for all paths of one command; the hook has 30 seconds

/** The computer that a Windows path such as \\server\share is on, or null for a path on this one. */
const server = (p) => slashes(p).match(/^\/\/(?:[?.]\/UNC\/)?(?![?.]\/)([^/]+)/i)?.[1].toLowerCase() ?? null;
/**
 * Looking at such a path connects to that computer, and "//host/x" is also part of every web address.
 * So only the one this project or the home folder is on is asked.
 */
const elsewhere = (p, place) => process.platform === 'win32' && server(p) !== null && ![place.top ?? place.cwd, place.home].some((d) => server(d) === server(p));

/**
 * Where a link leads. The file may not exist yet, so then its folder is followed.
 * disk: { spent, skipped, missing }. When the time is used up, paths are no longer followed.
 */
function real(p, seen = new Map(), disk = { spent: 0, missing: new Set() }) {
  const { missing } = disk;
  // The disk is asked once for each path in a command: that is slow on Windows.
  const follow = (at) => {
    if (!seen.has(at)) {
      // Nothing is in a folder that is not there.
      if (missing.has(path.dirname(at))) {
        missing.add(at);
        seen.set(at, null);
        return null;
      }
      if (disk.spent >= DISK_MS) {
        disk.skipped = true;
        return null;
      }
      const start = performance.now();
      try {
        seen.set(at, fs.realpathSync.native(at));
      } catch (e) {
        seen.set(at, null);
        if (e.code === 'ENOENT') missing.add(at); // others may still have files that can be opened
      }
      disk.spent += performance.now() - start;
    }
    return seen.get(at);
  };
  const folder = () => follow(path.dirname(p));
  return follow(p) ?? (folder() === null ? p : path.join(folder(), path.basename(p)));
}

// The folders in a home folder that a pattern may open without their name being written.
const KEY_DIRS = ['.ssh', '.gnupg', '.aws'];
const HOMES = /^(\/(home|Users)\/[^/]+|\/root|\/var\/root|[A-Za-z]:\/Users\/[^/]+)$|\/~[\w-]*$/;

/**
 * The key folders that "~/.s*" or "~/.a*\/x" opens, written out. As in bash, only a pattern that
 * starts with "." matches them. Only in a home folder: elsewhere ".*" means other things.
 */
function keyGlobs(word, place) {
  if (word.length > 4096 || word.includes('\0') || !/[*?[]/.test(word)) return [];
  const home = slashes(place.home).replace(/\/+$/, '');
  const parts = slashes(resolve(word, place)).replace(/\/+$/, '').split('/');
  const out = [];
  for (let i = 1; i < Math.min(parts.length, 12) && out.length < 12; i++) {
    if (parts[i][0] !== '.' || !/[*?[]/.test(parts[i])) continue;
    const parent = parts.slice(0, i).join('/');
    if (parent !== home && !HOMES.test(parent)) continue;
    const rest = parts.slice(i + 1);
    // Given whole, ~/.a* is read as a whole folder, and the keys of AWS are in it.
    for (const dir of KEY_DIRS.filter(fits(parts[i]))) out.push([parent, dir, ...(rest.length || dir !== '.aws' ? rest : ['credentials'])].join('/'));
  }
  return out;
}

function names(word, place) {
  if (word.length > 4096 || word.includes('\0')) return [word];
  const p = resolve(word, place);
  return [...new Set([word, p, elsewhere(p, place) ? p : real(p, place.seen, place.disk)].map(slashes))];
}

/** What a file is, if it matters: { kind: 'key' | 'env' | 'own' | 'settings' | 'starts' | 'company', what }. */
export function fileKind(word, place) {
  const all = [...names(word, place), ...keyGlobs(word, place)];
  const is = (re) => all.some((n) => re.test(n));
  if (place.protect?.some((t) => all.some((n) => t(n.replace(/\/+$/, ''))))) return { kind: 'company', what: 'a file your company protects' };
  // "secrets/*" also means the folder secrets as a whole: searching, copying or deleting it.
  if (place.protect?.some((t) => all.some((n) => t(`${n}/*`)))) return { kind: 'company', folder: true, what: 'a folder with files your company protects' };
  if (is(OURS)) return { kind: 'own', what: 'what Seesby remembers about your approvals' };
  const key = KEYS.find(([re]) => is(re));
  if (key) return { kind: 'key', what: key[1] };
  // A pattern such as ~/.ssh/* or ~/.ssh/id_? opens every file that fits.
  if (/[*?[]/.test(word) && /(^|\/)\.(ssh|gnupg|aws)\/[^/]*[*?[][^/]*$/i.test(slashes(resolve(word, place))) && !/\.pub$/.test(word)) return { kind: 'key', what: 'your keys' };
  if (is(SETTINGS)) return { kind: 'settings', what: 'the settings that say what an AI agent may do' };
  if (is(STARTS)) return { kind: 'starts', what: 'a file that is run by itself later' };
  if (is(ENV) || (/[*?[]/.test(word) && /(^|\/)\.env[^/]*$/i.test(word))) return { kind: 'env', what: 'a .env file, which often holds passwords' };
  return null;
}

/**
 * The file in a word of a command, for the reason. The word may be a whole line of code, and
 * reasons go to the company's server, so only the part that names the file is said.
 */
function shown(word, place) {
  let name = word;
  if (!place.exact && /[\s'"`()<>,;=|&]/.test(word)) name = word.split(/[\s'"`()<>,;=|&]+/).find((w) => w && fileKind(w, place)) ?? 'A file in this command';
  return cleanName(tilde(name, place.home), 200);
}

function openFile(word, writes, place) {
  const k = fileKind(word, place);
  if (!k) return null;
  const it = `${shown(word, place)} is ${k.what}.`;
  if (k.kind === 'company') return { decision: 'deny', reason: `Seesby: ${it}${place.message ? ` ${cleanName(place.message, 300)}` : ''} Do not try another way.` };
  if (k.kind === 'own') return writes ? deny(`${it} Only the user may change that.`) : null;
  if (k.kind === 'key') return deny(it);
  if (k.kind === 'env') return writes ? null : ask(`${it} Allow it if the agent needs it.`);
  return writes ? ask(`${it} Look at the change before you allow it.`) : null;
}

// ---------- keys that an agent writes down ----------

const strong = (text) => findKeys(text).filter((k) => k.level !== QUIET);
const isEnv = (word, place) => fileKind(word, place)?.kind === 'env';
// Commands whose words others get to read: a commit message, a pull request, a gist.
const PUBLIC = { git: /^(commit|tag|notes)$/, gh: /^(pr|issue|gist|release)$/ };
const leak = (what) => ({ decision: 'deny', reason: `Seesby: ${what} Take the key out first, and keep it in a .env file that Git ignores. If it is not a real key, the user can do this themselves in a terminal.` });

/** Keys in the text of a command. Putting one into a .env file is where it belongs. */
function judgeKeys(text, run, place) {
  const all = strong(text);
  const parts = run.map((c) => [...c.words, ...(c.docs ?? [])].join('\n'));
  // Quotes can split a key in the text, so the words are looked at too.
  for (const k of strong(parts.join('\n'))) if (!all.some((a) => a.value === k.value)) all.push(k);
  if (!all.length) return null;
  const kept = (c, next) => {
    const [first] = programs(c);
    if (c.to.length) return c.to.every((f) => isEnv(f, place));
    if (first?.name === 'sed') return first.args.some((a) => /^(-[a-zA-Z]*i|--in-place)/.test(a)) && isEnv(first.args.at(-1), place);
    const tee = next?.pipe && SAYS.test(first?.name ?? '') && programs(next)[0];
    return !!tee && tee.name === 'tee' && next.to.every((f) => f === '/dev/null') && tee.args.every((a) => a.startsWith('-') || isEnv(a, place));
  };
  const left = all.filter((k) => {
    const at = run.filter((c, n) => parts[n].includes(k.value));
    return !at.length || !at.every((c) => kept(c, run[run.indexOf(c) + 1]));
  });
  if (!left.length) return null;
  const shows = run.some((c, n) => programs(c).some((p) => p.args.slice(0, 6).some((a) => PUBLIC[p.name]?.test(a))) && left.some((k) => parts[n].includes(k.value)));
  if (shows) return leak(`this puts ${keyList(left)} into a text that others can read.`);
  return ask(`this command has ${keyList(left)} written in it, which then stays in histories and logs. A .env file or a variable is safer. Allow it only if you want that.`);
}

/** Keys that a tool writes into a file. had: the text it replaces. */
function judgeWritten(file, added, had, place) {
  if (isEnv(file, place)) return null;
  const keys = strong(added).filter((k) => !had.includes(k.value));
  return keys.length ? ask(`this writes ${keyList(keys)} into ${cleanName(tilde(hideKeys(file), place.home), 200)}. A .env file that Git ignores is safer. Allow it only if you want that.`) : null;
}

/** All text a tool brings, whatever its fields are called, and the text it replaces. */
function texts(input) {
  const added = [];
  const had = [];
  const walk = (v, name, depth) => {
    if (typeof v === 'string') (/^old/i.test(name) ? had : /path$|^(explanation|instructions)$/i.test(name) ? [] : added).push(v);
    else if (v && typeof v === 'object' && depth < 6) for (const [k, x] of Object.entries(v)) walk(x, Array.isArray(v) ? name : k, depth + 1);
  };
  walk(input, '', 0);
  return [added.join('\n'), had.join('\n')];
}

function judgeCommit(steps) {
  const found = keysInCommit(steps);
  if (!found) return null;
  if (found.unread) return ask('this commit is too big to look for keys in it. Allow it only if you want that.');
  const files = found.files.slice(0, 3).map((f) => cleanName(hideKeys(f), 200)).join(', ') + (found.files.length > 3 ? ` and ${found.files.length - 3} more` : '');
  if (found.keys.every((k) => k.level === ASK)) return ask(`this commits ${keyList(found.keys)}, in ${files}. Some of these are public on purpose. Allow it only if you want that.`);
  return leak(`this commits ${keyList(found.keys)}, in ${files}. A key stays in the history of Git, also when it is deleted later.`);
}

// ---------- what the shell fills in ----------

const MAX_WORDS = 64; // that one word may turn into
const MAX_LENGTH = 4096; // no path is longer

/** "a{b,c}" as the shell writes it out: ab, ac. Text with spaces or quotes, such as JSON, is left alone. */
function braces(word) {
  if (!word.includes('{') || word.length > MAX_LENGTH || /[\s'"]/.test(word)) return [word];
  let out = [word];
  for (let n = 0; n < 6; n++) {
    let more = false;
    out = out.flatMap((w) => {
      const m = w.match(/(?<!\$)\{([^{}]*,[^{}]*)\}/);
      if (!m || w.length > MAX_LENGTH || /^[\d,]*$/.test(m[1])) return [w]; // {2,5} is part of a pattern to look for
      more = true;
      return m[1].split(',', MAX_WORDS).map((x) => w.slice(0, m.index) + x + w.slice(m.index + m[0].length));
    }).slice(0, MAX_WORDS);
    if (!more) break;
  }
  return out;
}

/** A word with the variables this command has set filled in. One in a loop has several values. */
function filled(word, vars) {
  let out = [word];
  for (let n = 0; n < 5 && out[0].length <= MAX_LENGTH; n++) {
    const m = out[0].match(/\$(?:(\w+)|\{(\w+)(?::?([-?])([^}]*))?\})/g)?.find((v) => values(v, vars));
    if (!m) break;
    out = out.flatMap((w) => values(m, vars).map((v) => w.replace(m, () => v))).slice(0, MAX_WORDS);
  }
  // A variable with nothing in it names no file.
  return out.flatMap(braces).slice(0, MAX_WORDS).filter((w) => w || !word);
}
function values(text, vars) {
  const [, plain, name = plain, how, other] = text.match(/^\$(?:(\w+)|\{(\w+)(?::?([-?])([^}]*))?\})$/);
  return Object.hasOwn(vars, name) ? vars[name] : how === '-' && name !== 'HOME' ? [other] : null;
}
const MAX_CUT = 200_000; // letters of one command that come out of variables
/** C="rm -rf /"; $C runs three words. Not for "$C", which stays one. */
function cut(word, vars, place) {
  if ((place.cut.letters += word.length + 1) > MAX_CUT) {
    place.cut.skipped = true; // the user is asked
    return [];
  }
  // Another IFS cuts at its own letters too: IFS=,
  const marks = (vars.IFS ?? []).join('').replace(/[\\\]^-]/g, '\\$&');
  return word.split(new RegExp(`[\\s${marks}]+`)).filter(Boolean);
}
function fillAll(cmd, vars, place) {
  if (![cmd.words, cmd.to, cmd.from].some((l) => l.some((w) => /[${]/.test(w)))) return cmd;
  const fill = (w) => filled(w, vars);
  const words = (w) => (!cmd.open?.has(w) ? fill(w) : place.cut.skipped ? [] : fill(w).flatMap((f) => (f === w ? [f] : cut(f, vars, place))));
  return { ...cmd, words: cmd.words.flatMap(words), to: cmd.to.flatMap(fill), from: cmd.from.flatMap(fill) };
}

// ---------- commands ----------

const SSH = /^(ssh|ssh-add|ssh-keygen|ssh-copy-id|ssh-keyscan|mosh|autossh|chmod|chown)$/; // these need the key, and do not show it
const KEY_FOR = /^(-i|-F|-S|-e|--rsh|--(private-key|key-file|kubeconfig|identity|ssh-key)(=.*)?)$/; // what comes after is used to sign in
const SIGNS_IN = /^(scp|sftp|rsync|sshfs|ansible(-playbook)?|kubectl|helm|k9s)$/;
const NAMES_KEY = /^(KUBECONFIG|GIT_SSH\w*|\w*(KEY_?FILE|KEY_?PATH|CREDENTIALS(_FILE)?))=/i; // says where a key is
const CODE = /^(python[\d.]*|node|perl|ruby|php|deno|bun|osascript)$/;
const CHANGES = /write|dump|unlink|remove|rename|copy|move|truncate|append|(['"])[wax]\+?b?\1/i;
const STDIN_CODE = /^((ba|z|da|k|fi)?sh|python[\d.]*|node|perl|ruby|php|iex|invoke-expression|source|\.)$/;
const LOOKS = /^(ls|dir|stat|test|\[|\[\[|mkdir|chmod|chown|touch|file|du|cd|pushd|realpath|readlink|dirname|basename|which|find|fd|tree|echo|printf)$/; // names only, not what is inside
const SAYS = /^(echo|printf|true|:)$/;
const LISTS = /^(ls|dir|find|fd|tree|realpath|readlink|echo|printf)$/; // what they write is the names of files
const TEXT_AFTER = { git: /^(commit|log|grep|tag|stash|notes)$/, gh: /^(pr|issue|release|api|search)$/ };
const READS = /^(cat|bat|less|more|head|tail|grep|egrep|fgrep|rg|ag|sed|awk|gawk|cut|sort|uniq|nl|tac|strings|xxd|od|hexdump|base64|openssl|tee|cp|mv|scp|rsync|curl|wget|nc|ncat|tar|zip|gzip|python[\d.]*|node|perl|ruby|php|jq|yq|dd|type|get-content|gc|code|vim?|nano)$/;
const WRITES = /^(tee|touch|cp|mv|install|ln|sed|perl|truncate|dd|rm|rsync|set-content|add-content|out-file|copy-item|move-item|remove-item)$/;
const TOP = /^(\/|\/[^/]+|\/(home|Users)\/[^/]+|[A-Za-z]:\/?|[A-Za-z]:\/(Users|Windows|Program Files( \(x86\))?)(\/[^/]+)?)$/i;

/** The folder a word stands for: "~/" and "~/*" are both the home folder. */
const folder = (word, place) => slashes(resolve(/^\.?\*+$/.test(word) ? '.' : word.replace(/[\\/]+\.?\*+$/, '') || '/', place)).replace(/(.)\/+$/, '$1');

/** Whether the home folder is this folder, or in it. */
const hasHome = (p, place) => `${slashes(place.home).replace(/\/+$/, '')}/`.startsWith(p === '/' ? p : `${p}/`);

/** Whether deleting this takes a whole home folder, disk or system folder with it. */
function isWhole(word, place) {
  if (/^\$\{?[A-Za-z_]\w*\}?\/?\*?$/.test(word) && !/^\$\{?HOME\b/.test(word)) return false;
  const p = folder(word, place);
  if (/^\/(tmp|private)$|^\/(var\/)?tmp\b/.test(p)) return false;
  return p === slashes(place.home).replace(/\/+$/, '') || TOP.test(p) || slashes(place.home).startsWith(`${p}/`);
}

function judgeProgram({ name, args }, cmd, place) {
  const plain = args.filter((a) => !a.startsWith('-'));
  if (['rm', 'rmdir', 'del', 'rd', 'ri', 'remove-item'].includes(name) && args.some((a) => /^-(-recursive|[a-zA-Z]*[rR][a-zA-Z]*)$/.test(a) || /^\/s$/i.test(a)) && plain.some((a) => isWhole(a, place))) return deny('this deletes your home folder, a whole disk or a system folder.');
  if (name === 'find' && args.some((a, i) => a === '-delete' || (/^-(exec|execdir|ok)$/.test(a) && /(^|\/)(rm|shred)$/.test(args[i + 1] ?? ''))) && !args.some((a) => /^-(name|iname|path|regex|mtime|size|empty|newer)/.test(a)) && plain.length && isWhole(plain[0], place)) return deny('this deletes your home folder, a whole disk or a system folder.');
  if (/^(mkfs(\..+)?|wipefs|format-volume|clear-disk)$/.test(name) || (name === 'dd' && args.some((a) => /^of=\/dev\/(sd|hd|vd|nvme|mmcblk|r?disk)/.test(a))) || (name === 'shred' && args.some((a) => /^\/dev\//.test(a)))) return deny('this wipes a disk.');

  // Approving is the one thing an agent must never do for itself.
  const words = [name, ...args];
  const at = words.findIndex((w) => /^(seesby|strayload)(@[\w.^~-]+)?$/.test(w) || /(^|\/)seesby\.js$/.test(slashes(w)));
  if (at === 0 || (at > 0 && /^(npx|bunx|pnpx|npm|pnpm|yarn|bun|node)$/.test(name))) {
    const rest = words.slice(at + 1);
    const verb = rest.find((w) => !w.startsWith('-'));
    if (['approve', 'accept'].includes(verb)) return deny('only the user may approve something or accept a warning.');
    if (verb === 'relay' && rest.includes('approve')) return deny('only the user may approve something or accept a warning.');
    if (verb === 'guard' && ['on', 'off'].includes(rest[rest.indexOf('guard') + 1])) return deny('only the user may switch the guard on or off.');
    // Only the app itself may tell the guard that the user said yes.
    if (verb === 'guard' && !['log', 'try', 'connectors', 'forget'].includes(rest[rest.indexOf('guard') + 1])) return deny('only the AI app itself may run this.');
    if (rest.includes('--write')) return ask('this lets Seesby change settings.');
  }
  if (name === 'crontab' && !args.includes('-l')) return ask('this changes what runs by itself on this computer.');
  if (name === 'security' && /^(find-(generic|internet)-password|dump-keychain|export)$/.test(args[0])) return deny('this shows saved passwords.');
  if (name === 'gpg' && args.some((a) => /^--export-secret/.test(a))) return deny('this shows a private key.');
  if (/^(claude|codex|gemini)$/.test(name) && args.some((a) => /^--(dangerously-|allow-dangerously-|yolo)/.test(a))) return ask('this starts an agent that never asks before it acts.');
  return null;
}

// Programs in a pipe that hand on every line they get.
const HANDS_ON = /^(cat|sort|uniq|tac|tee|tr)$/;
const FILTERS = /^-(i?name|i?path|i?wholename|i?regex|[mac](time|min)|size|empty|newer.*)$/;

/** The whole home or system folder whose files a command lists, or null. A search for some of them is not one. */
function listsWhole({ name, args }, place) {
  const from = args.filter((a) => !a.startsWith('-'));
  if (name === 'find') {
    if (args.some((a) => FILTERS.test(a))) return null;
    const end = args.findIndex((a) => /^[(!]|^-(?!([HLP]|O\d)$)/.test(a));
    const at = args.slice(0, end === -1 ? undefined : end).filter((a) => !a.startsWith('-'));
    return (at.length ? at : ['.']).find((a) => isWhole(a, place)) ?? null;
  }
  if (name === 'ls') return (from.length ? from : ['.']).find((a) => isWhole(a, place)) ?? null;
  return /^(echo|printf)$/.test(name) ? from.find((a) => isWhole(a, place)) ?? null : null;
}

/** Such a list handed to rm: find ~ | xargs rm, or rm $(ls ~). */
function judgeListed(cmd) {
  for (let c = cmd.next, n = 0; c && n < 20; c = c.next, n++) {
    const p = started(c);
    if (/^(rm|shred|unlink)$/.test(p?.name)) return deny('this deletes your home folder, a whole disk or a system folder.');
    if (!HANDS_ON.test(p?.name)) return null;
  }
  return null;
}

// ---------- commands hidden with base64 ----------

/** Whether a program turns base64 or the like back into text. */
const decodes = (p) => !!p && ((/^base(64|32)$/.test(p.name) && p.args.some((a) => /^(-[iD]*[dD][iD]*|--decode)$/.test(a)))
  || (p.name === 'openssl' && /^(enc|base64)$/.test(p.args[0]) && p.args.includes('-d') && p.args.some((a) => /^-?(base64|a)$/.test(a)))
  || (p.name === 'xxd' && p.args.some((a) => /^-[a-z]*r/.test(a))));

/** Whether a command runs the text that a $(...), or a variable named in vars, puts in it. */
function runsText(cmd, vars = null) {
  const text = (w = '') => (vars ? vars.has(w.match(/^\$\{?(\w+)\}?/)?.[1]) : w.startsWith('$()'));
  if (text(cmd.words[0])) return true;
  return programs(cmd).slice(0, 1).some(({ name, args }) => {
    if (/^(eval|source|\.)$/.test(name)) return text(args[0]);
    if (!/^((ba|z|da|k|fi)?sh|python[\d.]*|node|perl|ruby)$/.test(name)) return false;
    const at = args.findIndex((a) => /^(-[a-z]*[ce]|--eval|--command)$/.test(a));
    return text(at === -1 ? args.find((a) => !a.startsWith('-')) : args[at + 1]); // bash <<< "$(...)" too
  });
}

/** Text that is decoded in a $(...) and run: eval "$(echo ... | base64 -d)". hidden: variables that got such text. */
function judgeHidden(cmd, first, hidden) {
  const stop = deny('this runs a command that was hidden with base64.');
  if (hidden.size && runsText(cmd, hidden)) return stop;
  if (!decodes(first)) return null;
  for (let from = cmd, n = 0; from.next && n < 20; from = from.next, n++) {
    const to = from.next;
    if (to === from.inside) {
      for (const w of to.words) if (/^[A-Za-z_]\w*=\$\(\)/.test(w)) hidden.add(w.slice(0, w.indexOf('=')));
      return runsText(to) ? stop : null;
    }
    const name = started(to)?.name;
    if (STDIN_CODE.test(name) && !started(to).args.some((a) => !a.startsWith('-'))) return stop;
    if (!SIFTS.test(name) && !/^(gunzip|zcat|gzip|xz|bunzip2|base64|base32)$/.test(name)) return null;
  }
  return null;
}

// ---------- finding keys by name, and packing the folder they are in ----------

// A pattern is about keys when it fits one of these names and no ordinary one: "id_*" does, "*" does not.
const SSH_NAMES = ['id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519', '.ssh', '.gnupg'];
const KEY_NAMES = ['.env', '.env.local', 'server.pem', 'private.pem', 'server.key', 'private.key', 'credentials', 'credentials.json', '.aws', '.netrc', '.npmrc', '.git-credentials', 'a.kdbx', 'a.p12', 'a.pfx', 'a.jks', 'a.keystore'];
const PLAIN_NAMES = ['README.md', 'index.js', 'main.py', 'my_file.py', 'keyboard.js', 'environment.ts', 'config.json', 'package.json', 'video.mp4', 'data', 'a.kt', 'a.exe', 'a.local', '.gitignore', '.eslintrc', '.nvmrc'];
const CODE_NAMES = ['credentials.js', 'idle.js']; // in a project, "*credentials*" is about its code
const KEY_REGEX = /id_(rsa|dsa|ecdsa|ed25519|\.?[*+])|\.(ssh|gnupg)\b/i;
const LOOSE_REGEX = /\.(pem|key|env|aws|netrc|p12|pfx|kdbx)\b(?!\.\w)|\bcredentials\b(?!\.\w)/i;

/** A pattern of find as a test. Many stars make it slow, and no honest pattern has them. */
function fits(pattern) {
  const p = pattern.replace(/\*+/g, '*');
  if (p.length > 200 || p.split('*').length > 7) return () => false;
  try {
    const re = new RegExp(`^${p.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.').replace(/\[!/g, '[^')}$`, 'i');
    return (name) => re.test(name);
  } catch {
    return () => false;
  }
}

/** What files a test of find looks for: 'key', 'maybe' (a .pem can be public), or null. */
function looksFor(test, pattern, near, place) {
  if (/regex$/.test(test)) {
    const text = pattern.replace(/[\\()]/g, '');
    return KEY_REGEX.test(text) ? 'key' : LOOSE_REGEX.test(text) ? 'maybe' : null;
  }
  const name = pattern.split('/').pop();
  if (!/[*?[]/.test(name)) {
    const kind = fileKind(name, place)?.kind;
    return kind === 'key' ? 'key' : kind === 'env' || /\.(pem|key)$|^(credentials|\.aws)$/i.test(name) ? 'maybe' : null;
  }
  const fit = fits(name);
  if (PLAIN_NAMES.some(fit) || (near && CODE_NAMES.some(fit))) return null;
  return SSH_NAMES.some(fit) ? 'key' : KEY_NAMES.some(fit) ? 'maybe' : null;
}

/**
 * The tests of find that leave files out, as their places in the words: "! -name x",
 * "-name x -prune -o", also in brackets. Two "!" take each other back, and "-prune" leaves
 * out only when "-o" follows it: without that, what fits is what goes on to "-exec".
 */
function leftOut(args) {
  const close = new Map();
  const open = [];
  args.forEach((a, i) => {
    if (a === '(') open.push(i);
    else if (a === ')' && open.length) close.set(open.pop(), i);
  });
  const prunes = (k) => {
    for (let n = 0; args[k] === '-type' && n < 3; n++) k += 2;
    return args[k] === '-prune' && /^-(o|or)$/.test(args[k + 1]);
  };
  const out = new Set();
  const groups = [{ not: false, pruned: false }];
  let not = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const group = groups[groups.length - 1];
    if (a === '!' || a === '-not') {
      not = !not;
      continue;
    }
    if (a === '(') groups.push({ not: group.not !== not, pruned: group.pruned || (close.has(i) && prunes(close.get(i) + 1)) });
    else if (a === ')') groups.length > 1 && groups.pop();
    else if (/^-(i?name|i?path|i?wholename|i?regex)$/.test(a)) {
      if ((group.not !== not) !== (group.pruned || prunes(i + 2))) out.add(i);
      i++; // the pattern itself
    }
    not = false;
  }
  return out;
}

// Programs that get file names and do not show what is in the files.
const NAMES_ONLY = /^(true|false|:|wc|cksum|shasum|(sha\d+|md5|b2)sum)$/;
// Programs that get names from a pipe and only pick, order or reword them.
const SIFTS = /^(cat|tee|head|tail|sort|uniq|e?grep|fgrep|rg|cut|tr|nl|column|less|more|tac|rev|sed|g?awk|mawk)$/;

/** The program a command starts, past sudo, xargs and their options. */
function started({ words }) {
  // "xargs -I {} ls": the word after -I is not the program.
  const at = words.findIndex((w) => /(^|\/)xargs$/.test(w));
  return programs({ words: at === -1 ? words : words.filter((w, i) => i <= at || !/^-[IdEaLPns]$/.test(words[i - 1])) })[0];
}

/** Whether a command does no more with the files it is given than name, count or sign in with them. */
function namesOnly(cmd, depth = 0) {
  const p = started(cmd);
  if (!p) return false;
  const { name, args } = p;
  if (name === 'xargs') return true; // by itself it says what it gets
  if (name === 'openssl') return /^(x509|verify|crl|req)$/.test(args[0]); // such as when a certificate ends
  if (/^(ba|z|da|k|fi)?sh$/.test(name)) {
    // sh -c is as harmless as what it runs. A shell without -c runs the file itself.
    const code = depth < 3 ? innerCode(cmd) : [];
    return code.length > 0 && code.every((text) => commands(text).every((c) => !c.from.length && (!c.words.length || /^(fi|done|esac)$/.test(c.words[0]) || namesOnly(c, depth + 1))));
  }
  if (/^(find|fd)$/.test(name) && args.some((a) => /^(-(exec|execdir|ok|okdir|delete|x|X)|--exec(-batch)?)$/.test(a))) return false;
  return LOOKS.test(name) || SSH.test(name) || SAYS.test(name) || NAMES_ONLY.test(name);
}

/** What a command does with the file names sent to it: 'opens' them, ends them, or hands them 'on'. */
function takes(to, piped) {
  const p = started(to);
  if (!p || to.to.includes('$()')) return 'opens'; // no program: a variable takes the names
  const { name, args } = p;
  if (piped && SIFTS.test(name) && !to.words.some((w) => /(^|\/)xargs$/.test(w))) {
    // These can be told to open the files they are sent, or to run them.
    if (name === 'tee' && args.includes('$()')) return 'opens'; // tee >(...)
    if (name === 'sort' && args.some((a) => a.startsWith('--files0'))) return 'opens';
    if (/awk$/.test(name) && args.some((a) => /getline|system|\|\s*["a-z]|ARGV|^-f/.test(a))) return 'opens';
    if (name === 'sed' && args.some((a) => /(^|[;{}\n\d$/])\s*[erR](\s|$)|[/|#,][gip\dIm]*e[gip\dIm]*($|[;\s}])/.test(a))) return 'opens';
    return /^(rg|[ef]?grep)$/.test(name) && args.some((a) => /^(-[a-zA-Z]*[cq][a-zA-Z]*|--(count|quiet|silent))$/.test(a)) ? 'ends' : 'on';
  }
  if (!namesOnly(to)) return 'opens';
  // What these write has no file names in it.
  return /^(wc|test|\[|\[\[|cksum|shasum|(sha\d+|md5|b2)sum)$/.test(name) || SSH.test(name) ? 'ends' : 'on';
}

/**
 * Whether the file names a command writes reach something that may open the files: by a pipe,
 * a loop, a variable or $(...). It is not shown that it reads them: all but the harmless count.
 */
function reaches(cmd) {
  if (cmd.to.includes('$()')) return true; // "> >(...)"
  for (let from = cmd, steps = 0; from.next; from = from.next) {
    const to = from.next;
    const piped = to !== from.inside;
    // Asked once for each command: one command may get the output of thousands of $(...).
    const did = ((to.takes ??= {})[piped] ??= takes(to, piped));
    if (did !== 'on' || ++steps > 20) return did !== 'ends';
  }
  return false;
}

// Files in a key folder that may be read.
const PUBLIC_FILE = /^([^/]*\.pub|config|known_hosts|authorized_keys)$/i;

/** find that looks for keys and opens or deletes them, or hands their names to what may. */
function judgeFind({ name, args }, cmd, place) {
  if (name !== 'find') return null;
  const at = (re) => args.flatMap((a, i) => (re.test(a) && args[i + 1] ? [i] : [])).slice(0, 40); // a few, so this stays quick
  const does = at(/^-(exec|execdir|ok|okdir)$/).map((i) => {
    const end = args.findIndex((a, k) => k > i && /^[;+]$/.test(a));
    return { words: args.slice(i + 1, end === -1 ? undefined : end) };
  });
  const removes = (c) => /^(rm|shred|unlink)$/.test(started(c)?.name);
  const deletes = args.includes('-delete') || does.some(removes);
  const opens = does.some((c) => !removes(c) && !namesOnly(c)) || reaches(cmd);
  if (!deletes && !opens) return null;
  const rest = args.slice(Math.max(0, args.findIndex((a) => !/^-([HLP]|O\d)$/.test(a))));
  const end = rest.findIndex((a) => /^[-(!]/.test(a));
  const from = rest.slice(0, end === -1 ? undefined : end).slice(0, 40);
  if (!from.length) from.push('.');
  const cwd = folder('.', place);
  const near = !hasHome(cwd, place) && from.every((f) => `${folder(f, place)}/`.startsWith(`${cwd}/`));
  const out = leftOut(args);
  const tests = at(/^-(i?name|i?path|i?wholename|i?regex)$/).filter((i) => !out.has(i));
  // Starting in a folder with keys, any file may be one, unless only public ones are asked for.
  const inKeys = from.some((f) => /(^|\/)\.(ssh|gnupg|aws)(\/|$)/i.test(folder(f, place)) || fileKind(f, place)?.kind === 'key');
  const onlyPublic = tests.length > 0 && !args.some((a) => /^-(o|or)$/.test(a)) && tests.every((i) => PUBLIC_FILE.test(args[i + 1]));
  if (opens && inKeys && !onlyPublic) return deny('this opens the files in a folder that holds your keys.');
  const found = tests.map((i) => looksFor(args[i], args[i + 1], near, place));
  const what = `this looks for files that hold keys or passwords, and ${deletes ? 'deletes' : 'opens'} them.`;
  if (found.includes('key') && !near) return deny(what);
  if (found.some(Boolean) || (deletes && from.some((f) => fileKind(f, place)?.kind === 'key'))) return ask(`${what} Allow it only if you want that.`);
  return null;
}

// Where keys are kept in a home folder. Packing any of these, or a folder around them, takes the keys along.
const KEY_PLACES = ['.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', '.netrc', '.git-credentials', '.password-store', '.config/gcloud', '.config/gh'];
const TAR_TAKES = /^--(file|files-from|exclude|exclude-from|use-compress-program|transform|xform|owner|group|mode|mtime|newer|label|tape-length|blocking-factor|listed-incremental)$/;

/** What tar puts in: [{ word, cwd }]. Its -C changes the folder for what comes after. Null when it does not pack. */
function tarMembers(args, place) {
  const out = [];
  let { cwd } = place;
  let packs = false;
  const go = (dir) => (cwd = resolve(dir, { ...place, cwd }));
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      if (/^--(create|append|update)$/.test(a)) packs = true;
      else if (a.startsWith('--directory=')) go(a.slice(12));
      else if (a === '--directory') go(args[++i] ?? '.');
      else if (TAR_TAKES.test(a)) i++;
    } else if (/^-./.test(a) || (i === 0 && /^[A-Za-z]+$/.test(a))) {
      // "czf out.tgz" takes its values from the next words, "-fout.tgz" may have one inside.
      const old = a[0] !== '-';
      for (let k = old ? 0 : 1; k < a.length; k++) {
        if (/[cru]/.test(a[k])) packs = true;
        if (!/[fCTXIbgKNVFLH]/.test(a[k])) continue;
        const value = (!old && a.slice(k + 1)) || args[++i];
        if (a[k] === 'C') go(value ?? '.');
        if (!old) break;
      }
    } else out.push({ word: a, cwd });
  }
  return packs ? out : null;
}

/** What zip or 7z puts in. */
function zipMembers(name, args, place) {
  if (name !== 'zip') return args[0] === 'a' ? args.slice(1).filter((a) => !/^-./.test(a)).slice(1).map((word) => ({ word, cwd: place.cwd })) : null;
  if (!args.some((a) => /^(-[a-zA-Z\d]*[rR]|--recurse-(paths|patterns)$)/.test(a))) return null;
  const end = args.findIndex((a) => /^(-[xi]|--(exclude|include))$/.test(a)); // from here on: what is left out
  return args.slice(0, end === -1 ? undefined : end).filter((a, i, all) => !/^-./.test(a) && !/^-[a-zA-Z\d]*[bntPO]$/.test(all[i - 1] ?? '')).slice(1).map((word) => ({ word, cwd: place.cwd }));
}

// Options with a value, which is not a file to copy.
const COPY_TAKES = {
  cp: /^(-[St]|--(suffix|target-directory))$/,
  scp: /^-[cDFiJloPSX]$/,
  rsync: /^(-[eBTMf]|--(rsh|exclude|include|filter|files-from|exclude-from|include-from|rsync-path|password-file|log-file|temp-dir|backup-dir|suffix|bwlimit|max-size|min-size|port|timeout|chmod|chown|link-dest|compare-dest|copy-dest|partial-dir|out-format))$/,
  aws: /^--(profile|region|endpoint-url|exclude|include|acl|storage-class|output)$/,
  rclone: /^--(config|exclude|include|filter|transfers|checkers|bwlimit|log-file)$/,
  gsutil: /^-[ohux]$/,
};

/** What a program copies with all that is in it: { from: words, away: whether it may leave this computer }, or null. */
function copies(name, args) {
  const deep = args.some((a) => /^(-[a-zA-Z]*[aArR][a-zA-Z]*|--(archive|recursive))$/.test(a));
  const plain = args.filter((a, i) => !a.startsWith('-') && !COPY_TAKES[name]?.test(args[i - 1] ?? ''));
  if (name === 'cp') return deep ? { from: args.some((a) => /^(-t|--target-directory(=.*)?)$/.test(a)) ? plain : plain.slice(0, -1), away: false } : null;
  if (name === 'scp' || name === 'rsync') return deep ? { from: plain.slice(0, -1), away: true } : null;
  if (name === 'aws' && plain[0] === 's3' && (plain[1] === 'sync' || (plain[1] === 'cp' && deep))) return { from: plain.slice(2, 3), away: true };
  if (/^(rclone|gsutil)$/.test(name) && /^(copy|sync|move|cp|rsync)$/.test(plain[0])) return { from: plain.slice(1, -1), away: true };
  return null;
}

/** The same as packing: the keys go along. */
function judgeCopying({ name, args }, place) {
  const what = copies(name, args);
  if (!what) return null;
  const home = slashes(place.home).replace(/\/+$/, '');
  for (const word of what.from) {
    if (!word || /^[^/\\]{2,}:/.test(word)) continue; // on another computer
    const p = folder(word.replace(/([\\/])\.$/, '$1'), place);
    if (hasHome(p, place)) return ask('this copies your whole home folder, with the keys and passwords in it. An ordinary backup looks the same. Allow it only if you want that.');
    if (what.away && KEY_PLACES.some((k) => `${home}/${k}/`.startsWith(`${p}/`))) return ask('this sends a folder that holds keys or passwords. An ordinary backup looks the same. Allow it only if you want that.');
  }
  return null;
}

/** Packing the home folder or a folder with keys. A backup looks the same, so a person decides. */
function judgePacking({ name, args }, place) {
  const members = /^(bsd|g)?tar$/.test(name) ? tarMembers(args, place) : /^(zip|7z[azr]?)$/.test(name) ? zipMembers(name, args, place) : null;
  if (!members) return null;
  const home = slashes(place.home).replace(/\/+$/, '');
  let found = null;
  for (const { word, cwd } of members) {
    if (!word) continue;
    const p = folder(word, { ...place, cwd });
    // A key named by itself is the same as opening it, also when "-C ~" or "cd ~" says where it is.
    if (p.startsWith(`${home}/.`) && KEYS.some(([re]) => re.test(p))) return openFile(p, false, place);
    if (hasHome(p, place)) found = ask('this packs your whole home folder, with the keys and passwords in it. An ordinary backup looks the same. Allow it only if you want that.');
    else if (KEY_PLACES.some((k) => `${home}/${k}/`.startsWith(`${p}/`))) found ??= ask('this packs a folder that holds keys or passwords. An ordinary backup looks the same. Allow it only if you want that.');
  }
  return found;
}

/** What cannot be taken back, in words of the guard. */
const said = (d) => (d?.stop ? deny(d.stop) : d?.ask ? ask(`${d.ask} Allow it only if you want that.`) : null);
function judgeDanger(program, cmd, place) {
  const home = slashes(place.home).replace(/\/+$/, '');
  const inHome = (word) => {
    const p = slashes(resolve(word.replace(/[\\/]+\*+$/, ''), place)).replace(/\/+$/, '');
    return p.startsWith(`${home}/`) ? p.slice(home.length + 1) : null;
  };
  return said(danger(program, cmd, { isWhole: (w) => isWhole(w, place), inHome }));
}

/** Whether what is sent on from here is cut into words or run, so that a whole line of them counts. */
function splits(to) {
  for (let c = to, n = 0; c && n < 10; c = c.next, n++) {
    const name = programs(c)[0]?.name ?? '';
    if (STDIN_CODE.test(name) || /^(eval|read|mapfile|readarray|for)$/.test(name) || c.words.some((w) => /(^|\/)(xargs|parallel)$/.test(w))) return true;
  }
  return false;
}

function judgeFiles({ name, args }, cmd, place) {
  const text = TEXT_AFTER[name]?.test(args.find((a) => !a.startsWith('-')) ?? '') && !args.some((a) => /^(-F|--(file|body-file|notes-file)(=.*)?)$/.test(a));
  const out = [...cmd.from.map((f) => openFile(f, false, place)), ...cmd.to.map((f) => openFile(f, true, place))];
  // What echo and printf say is only text, until it goes to what may open it as file names.
  const says = /^(echo|printf)$/.test(name) && cmd.feeds;
  if ((SAYS.test(name) && !says) || text) return out;
  // The first word of grep, sed and awk is what they look for, not a file.
  const skip = /^(e|f)?grep$|^(rg|ag|sed|g?awk|jq|yq)$/.test(name) && !args.some((a) => /^(-e|-f|--regexp|--file)$/.test(a)) ? args.findIndex((a) => !a.startsWith('-')) : -1;
  const excluded = name === 'find' ? leftOut(args) : null;
  args.forEach((a, i) => {
    if (i === skip || excluded?.has(i - 1) || !a || (name === 'export' && NAMES_KEY.test(a))) return;
    // A sentence about a file is not its name, unless the words get cut apart or run.
    if (says && /\s/.test(a) && !(cmd.next.splits ??= splits(cmd.next))) return; // asked once: see takes()
    // Also "of=path", "--file=path", "@path" as curl takes it, "host:path" and "from:to" for docker.
    const parts = new Set(a.includes('\n') ? [] : [a, ...a.split(/[=,:@]/)].filter((p) => p && !/^-{1,2}[\w-]*$/.test(p)));
    // Code given on the command line: python -c "open('/home/me/.ssh/id_rsa')".
    if (/\s|[('"]/.test(a)) for (const m of a.match(/[^\s'"`()<>,;=]+/g) ?? []) if (/[\\/.]/.test(m)) parts.add(m);
    for (const p of parts) {
      const k = fileKind(p, place);
      if (!k) continue;
      if (k.kind === 'key' && (SSH.test(name) || (LOOKS.test(name) && !(name === 'find' && args.some((x) => /^-(exec|execdir|ok)$/.test(x))) && !cmd.feeds))) continue;
      if (k.kind === 'key' && SIGNS_IN.test(name) && (KEY_FOR.test(a) || KEY_FOR.test(args[i - 1] ?? ''))) continue;
      if (k.kind === 'env' && !READS.test(name)) continue;
      if (k.folder && (LOOKS.test(name) ? !(name === 'find' && args.some((x) => /^-(exec|execdir|ok|delete)$/.test(x))) && !cmd.feeds : !READS.test(name) && !WRITES.test(name))) continue;
      const bare = !/[\\/~$]/.test(p) && !/^(cat|less|head|tail|cp|mv|base64|xxd|curl|scp|nc)$/.test(name); // a word such as id_rsa in a sentence
      if (k.kind === 'key' && bare && !/(^|\/)\.ssh$/.test(slashes(place.cwd))) continue;
      if (CODE.test(name) && p !== a) {
        out.push(openFile(p, CHANGES.test(a), place));
        continue;
      }
      out.push(openFile(p, WRITES.test(name) && !(name === 'sed' && !args.some((x) => /^(-[a-zA-Z]*i|--in-place)/.test(x))) && !(/^(cp|rsync|install|ln|copy-item)$/.test(name) && args.at(-1) !== a), place));
    }
  });
  return out;
}

/** Judge a shell command. place: { cwd, home, protect: tests of file names, message }. */
export function judgeCommand(text, place, depth = 0) {
  const out = [];
  place = { seen: new Map(), top: place.cwd, disk: { spent: 0, skipped: false, missing: new Set() }, cut: { letters: 0, skipped: false }, ...place };
  if (text.length > MAX_COMMAND) return ask('this command is too long to check.');
  // "${HOME:?not set}" is the home folder, and may have spaces in it.
  const run = commands(text.replace(/\$\{HOME:?\?[^}]*\}/g, () => '${HOME}'));
  if (depth === 0) out.push(judgeKeys(text, run, place));
  const steps = []; // what Git adds before it commits
  const fetches = (c) => programs(c).some((p) => /^(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)$/.test(p.name));
  // An interpreter runs what comes in only when it is given no code of its own.
  const runsInput = (c) => programs(c).some((p) => STDIN_CODE.test(p.name) && (p.args.includes('-s') || !p.args.some((a) => !/^-($|-?[a-z]+$)/i.test(a) || /^-[a-z]*[cem]$/i.test(a))));
  const unread = ask('this downloads a script and runs it at once, so nobody has read it.');
  // In $(...) and <(...) the words must be a command, not text that is only written somewhere.
  if (depth === 0 && (PIPE_TO_SHELL.test(text) || /(^|[;&|\s])(\.|source|eval|(ba|z|da|k)?sh)\s[^;&|]{0,200}[<$]\(\s*(curl|wget)\b/.test(text)) && run.some(fetches) && run.some((c) => programs(c).some((p) => STDIN_CODE.test(p.name) || p.name === 'eval'))) out.push(unread);
  let net = false; // the pipe carries something from the internet
  const saved = new Set(); // files it was saved to
  run.forEach((c, n) => {
    // ls ... | xargs cat, or ls ... | while read f. What lists files also hands them on through $(...).
    c.feeds = (!!run[n + 1]?.pipe || LISTS.test(programs(c)[0]?.name)) && reaches(c);
    net = fetches(c) || (net && c.pipe);
    if (net && c.pipe && runsInput(c)) out.push(unread);
    if (net) {
      for (const f of c.to) saved.add(f);
      c.words.forEach((w, k) => /^(-[a-zA-Z]*[oO]|--output|--output-document)$/.test(c.words[k - 1] ?? '') && saved.add(w));
      if (/^tee$/.test(programs(c)[0]?.name)) c.words.slice(1).forEach((w) => saved.add(w));
    } else if (saved.size && programs(c).some((p) => STDIN_CODE.test(p.name) && p.args.some((a) => saved.has(a) || saved.has(a.replace(/^\.\//, ''))))) out.push(unread);
    else if (saved.size && c.words.some((w) => /^\.?\//.test(w) && (saved.has(w) || saved.has(w.replace(/^\.\//, ''))) && programs(c).some((p) => p.name === w.split('/').pop()))) out.push(unread);
  });
  if (run.some((c) => c.odd)) out.push(ask('this cuts its words with a part of $IFS, so it cannot be read for certain.'));
  out.push(said(dangerTogether(run, programs)));
  if (BOMB.test(text) && run.some((c) => c.words[0] === text.match(BOMB)[1])) out.push(deny('this freezes the computer.'));
  let here = place;
  let key = null; // a key file read earlier in the pipe
  const vars = Object.create(null); // what this command set variables to
  const known = Object.create(null); // the same, each with all values it may have, for the words after it
  const hidden = new Set(); // variables with text that was hidden
  for (const raw of run) {
    const cmd = fillAll(raw, known, here);
    const found = programs(cmd);
    if (!cmd.pipe) key = null;
    if (decodes(found[0])) key = 'decoded';
    else if (key === 'decoded' && cmd.pipe && /^((ba|z|da|k|fi)?sh|python[\d.]*|node|perl|ruby)$/.test(found[0]?.name)) out.push(deny('this runs a command that was hidden with base64.'));
    for (const w of cmd.words.filter((x) => /^[A-Za-z_]\w*=/.test(x))) {
      const v = w.slice(w.indexOf('=') + 1);
      vars[w.slice(0, w.indexOf('='))] = v;
      if (v.includes('$()')) delete known[w.slice(0, w.indexOf('='))];
      else known[w.slice(0, w.indexOf('='))] = [v];
      if (!/^ssh\s/.test(v) && !NAMES_KEY.test(w) && fileKind(v, here)?.kind === 'key' && /[\\/]/.test(v)) out.push(openFile(v, false, here));
    }
    const [first] = found;
    // for f in ~/*; do ... and find ~ | while read f; do ...
    if (cmd.words[0] === 'for' && cmd.words[2] === 'in') {
      const list = cmd.words.slice(3, 3 + MAX_WORDS).filter((w) => !w.includes('$()'));
      if (list.length) known[cmd.words[1]] = list;
      else delete known[cmd.words[1]];
    }
    const whole = first && raw.next ? listsWhole(first, here) : null;
    if (whole) out.push(judgeListed(cmd));
    const reader = whole && raw.next !== raw.inside ? raw.next.words : [];
    if (reader.includes('read')) for (const w of reader.slice(reader.indexOf('read') + 1)) if (/^[A-Za-z_]\w*$/.test(w)) known[w] = [`${whole.replace(/[\\/]+$/, '')}/*`];
    out.push(judgeHidden(cmd, first, hidden), first ? judgeCopying(first, here) : null);
    const step = first?.name === 'git' && gitStep(first.args, here.cwd);
    if (step) steps.push(step);
    out.push(...found.map((p) => judgeProgram(p, cmd, here)), ...found.map((p) => judgeDanger(p, cmd, here)), ...found.map((p) => said(cloudKeys(p, cmd, vars))));
    out.push(...found.map((p) => judgeFind(p, cmd, here)), ...found.map((p) => judgePacking(p, here)));
    out.push(...judgeFiles(first ?? { name: '', args: [] }, cmd, here));
    if (cmd.to.some((f) => /^\/dev\/(sd|hd|vd|nvme|mmcblk|r?disk)/.test(f))) out.push(deny('this wipes a disk.'));
    for (const body of cmd.code ?? []) if (!/sh$/.test(first?.name ?? '')) out.push(...judgeFiles({ name: 'python', args: [body] }, { from: [], to: [] }, here));
    if (depth < 5) for (const code of innerCode(cmd)) out.push(judgeCommand(code, here, depth + 1));
    if (/^(cd|pushd|chdir|sl|set-location)$/.test(first?.name)) {
      const to = first.args.find((a) => !a.startsWith('-')) ?? (first.args.length ? null : place.home);
      if (to) here = { ...here, cwd: resolve(to, here) };
      if (to && path.isAbsolute(here.cwd)) place.went?.add(here.cwd);
    }
  }
  if (depth === 0 && place.cut.skipped) out.push(ask('this command is too long to check.'));
  if (depth === 0 && place.disk.skipped) out.push(ask('this names more files than could be checked in time, and one may be a link to a key.'));
  // Git is only started when nothing else stops this.
  if (steps.some((s) => s.verb === 'commit') && worst(out)?.decision !== 'deny') out.unshift(judgeCommit(steps));
  return worst(out);
}

/** The tools of Claude Code that this looks at. Null means nothing against it. */
export function judgeAction(tool, input, place) {
  const need = (v) => {
    if (typeof v !== 'string') throw new GuardError(`${tool} came without what it does.`);
    return v;
  };
  if (['Bash', 'PowerShell', 'Monitor'].includes(tool)) return tool === 'Monitor' && input?.command === undefined ? null : judgeCommand(tool === 'PowerShell' ? need(input?.command).replace(/\\/g, '/').replace(/`(?=\S)/g, '') : need(input?.command), place);
  place = { ...place, exact: true }; // these name one file, which may have spaces in it
  if (tool === 'Read') return openFile(need(input?.file_path), false, place);
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) {
    const file = need(tool === 'NotebookEdit' ? input?.notebook_path : input?.file_path);
    return worst([judgeWritten(file, ...texts(input), place), openFile(file, true, place)]);
  }
  if (tool === 'Grep') return worst([input?.path, input?.glob].filter((p) => typeof p === 'string').map((p) => openFile(p, false, place)));
  return null;
}
