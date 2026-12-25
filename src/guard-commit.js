// Looks for keys in what a "git commit" is about to keep. Only Git itself is started, to
// read; the commit that follows would start the same Git in the same folder.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { QUIET, findKeys } from './keys.js';

const SAFE = ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', '--no-pager'];
const DIFF = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=all', '--src-prefix=a/', '--dst-prefix=b/', '-U0'];
const MAX_FILES = 2000;
const MAX_BYTES = 30 * 1024 * 1024;
const TIME = 10_000; // the app waits 30 seconds for the guard

const VALUES = /^(-m|-F|-C|-c|-t|--message|--file|--author|--date|--template|--reuse-message|--reedit-message|--fixup|--squash|--trailer|--cleanup|--pathspec-from-file|--chmod)$/;

/** What a git command does, if it adds or commits: { verb, dir, paths, all, force }. */
export function gitStep(args, cwd) {
  let dir = cwd;
  let i = 0;
  for (; i < args.length && args[i].startsWith('-'); i++) {
    if (args[i] === '-C') dir = path.resolve(dir, args[++i] ?? '.');
    else if (/^(-c|--git-dir|--work-tree|--namespace)$/.test(args[i])) i++;
  }
  const verb = args[i] === 'stage' ? 'add' : args[i];
  if (!['add', 'commit'].includes(verb)) return null;
  const rest = args.slice(i + 1);
  if (rest.includes('--dry-run') || (verb === 'add' && rest.includes('-n'))) return null;
  const short = (letter) => rest.some((a, n) => new RegExp(verb === 'add' ? `^-[a-zA-Z]*${letter}` : `^-[^mFCct-]*${letter}`).test(a) && !VALUES.test(rest[n - 1] ?? ''));
  const end = rest.indexOf('--');
  const paths = rest.filter((a, n) => a !== '--' && (end !== -1 && n > end ? true : !a.startsWith('-') && !(verb === 'commit' && (VALUES.test(rest[n - 1] ?? '') || /^-[a-zA-Z]*[mFCct]$/.test(rest[n - 1] ?? '')))));
  return verb === 'add'
    ? { verb, dir, paths, all: rest.includes('--all') || short('A'), tracked: rest.includes('--update') || short('u'), force: rest.includes('--force') || short('f') }
    : { verb, dir, paths, all: rest.includes('--all') || short('a') };
}

/** Each file with the lines a diff adds to it, and all lines it takes away. */
function readDiff(text, into) {
  let file = '';
  let before = '';
  for (const line of text.split('\n')) {
    if (line.startsWith('+++ ') && before.startsWith('--- ')) file = line.slice(4).replace(/^b\//, '').replace(/\t$/, '');
    else if (line.startsWith('+')) into.added.set(file, `${into.added.get(file) ?? ''}${line.slice(1)}\n`);
    else if (line.startsWith('-') && !line.startsWith('--- ')) into.gone.push(line.slice(1));
    before = line;
  }
}

/**
 * steps: what gitStep() gave for the "git add" commands before it and the commit itself.
 * Returns null when nothing was found, { files, keys } or { unread: true }.
 */
export function keysInCommit(steps) {
  const until = Date.now() + TIME;
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' };
  let unread = false;
  const git = (dir, args) => {
    try {
      return execFileSync('git', [...SAFE, ...args], { cwd: dir, env, encoding: 'utf8', maxBuffer: MAX_BYTES, timeout: Math.max(1, until - Date.now()), stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    } catch (e) {
      if (['ENOBUFS', 'ETIMEDOUT'].includes(e.code)) unread = true;
      return ''; // no repository, no such path, or no Git: then there is no commit either
    }
  };
  const found = { added: new Map(), gone: [] };
  let files = 0;
  let bytes = 0;
  for (const s of steps) {
    if (s.verb === 'commit') readDiff(git(s.dir, [...DIFF, '--cached']), found);
    const known = s.paths.filter((p) => !/[$`]/.test(p)); // a variable is not known here
    const whole = s.all || known.length < s.paths.length;
    if (!whole && !known.length && !s.tracked) continue;
    const where = known.length && !(known.length < s.paths.length) ? ['--', ...known] : s.verb === 'add' || whole ? ['--', ':/'] : [];
    readDiff(git(s.dir, [...DIFF, ...where]), found);
    if (s.verb === 'commit' || s.tracked || known.length < s.paths.length) continue;
    // New files, which no diff shows.
    for (const f of git(s.dir, ['ls-files', '--others', '-z', ...(s.force ? [] : ['--exclude-standard']), ...where]).split('\0').filter(Boolean)) {
      try {
        const full = path.join(s.dir, f);
        const stat = fs.lstatSync(full);
        if (!stat.isFile()) continue;
        if (++files > MAX_FILES || (bytes += stat.size) > MAX_BYTES || Date.now() > until) {
          unread = true;
          break;
        }
        const text = fs.readFileSync(full, 'utf8');
        if (!text.slice(0, 8000).includes('\0')) found.added.set(f, text);
      } catch { /* gone since */ }
    }
  }
  const gone = found.gone.join('\n');
  const names = [];
  const keys = [];
  for (const [file, text] of found.added) {
    // A line that only moved, or changed around the key, brings no new key.
    const here = findKeys(text).filter((k) => k.level !== QUIET && !gone.includes(k.value));
    if (here.length) names.push(file);
    keys.push(...here);
  }
  return keys.length ? { files: names, keys } : unread ? { unread } : null;
}
