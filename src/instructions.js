// Instruction files an agent reaches from a project: in the folders above and
// below it, and the ones they pull in with @path links.
import fs from 'node:fs';
import path from 'node:path';
import { exists, listDir, tilde } from './util.js';
import { instructionItems } from './inventory.js';

const MAX_FOLDERS = 20_000;
const MAX_LINKED = 1024 * 1024;

/**
 * Folders below each project, nearest first: { folders: Map(project, [{ dir, files }]), cut: [project] }.
 * A folder that is a project itself is left to its own turn. cut: projects too large to search fully.
 */
export function findFolders(projects, max = MAX_FOLDERS) {
  const own = new Set(projects);
  const folders = new Map();
  const cut = [];
  for (const proj of projects) {
    const queue = [proj];
    const found = [];
    for (let i = 0; i < queue.length; i++) {
      const files = new Set();
      for (const e of listDir(queue[i])) {
        const full = path.join(queue[i], e.name);
        if (!e.isDirectory()) files.add(e.name);
        else if (e.name === 'node_modules' || e.name === '.git' || own.has(full)) continue;
        else if (e.name === 'worktrees' && path.basename(queue[i]) === '.claude') continue; // copies of the project
        else if (queue.length < max) queue.push(full);
        else if (cut.at(-1) !== proj) cut.push(proj);
      }
      if (i) found.push({ dir: queue[i], files });
    }
    folders.set(proj, found);
  }
  return { folders, cut };
}

/** Folders above a project, up to the one holding .git, or all but the top one. */
export function above(project, onlyRepo) {
  const out = [];
  if (onlyRepo && exists(path.join(project, '.git'))) return out;
  for (let d = path.dirname(project); d !== path.dirname(d); d = path.dirname(d)) {
    out.push(d);
    if (onlyRepo && exists(path.join(d, '.git'))) return out;
  }
  return onlyRepo ? [] : out;
}

/**
 * Items for the files above and below a project. Each belongs to the folder it is
 * in, so it stays the same item when that folder is scanned as a project.
 */
export function nearbyItems(project, names, client, folders, { onlyRepo = false } = {}) {
  const at = (dir, list, found) => instructionItems(dir, list, { client, scope: 'project', project: dir, found });
  return [
    ...above(project, onlyRepo).flatMap((dir) => at(dir, names, 'above')),
    ...(folders.get(project) ?? []).flatMap(({ dir, files }) => at(dir, names.filter((n) => files.has(n)), 'below')),
  ];
}

/** Paths written as @path in a Markdown text, outside code. */
export function linkPaths(text) {
  return [...withoutCode(text).matchAll(/(?<!\S)@((?:\\ |\S)+)/g)].map((m) => m[1].replace(/\\ /g, ' '));
}

/** Drops fenced blocks and `code`. Reads the text once, so a hostile file cannot stall a scan. */
function withoutCode(text) {
  let fence = null;
  const lines = text.split(/\r?\n/).filter((line) => {
    const run = line.match(/^ {0,3}(```+|~~~+)/)?.[1];
    const rest = run ? line.trimStart().slice(run.length) : '';
    if (fence) {
      if (run?.[0] === fence[0] && run.length >= fence.length && !rest.trim()) fence = null;
      return false;
    }
    if (run && !(run[0] === '`' && rest.includes('`'))) fence = run;
    return !fence;
  });
  // Odd parts are runs of backticks. A run opens code if one of the same length follows.
  const parts = lines.join('\n').split(/(`+)/);
  const last = new Map();
  const closes = parts.map(() => 0);
  for (let i = parts.length - 2; i > 0; i -= 2) {
    closes[i] = last.get(parts[i].length) ?? 0;
    last.set(parts[i].length, i);
  }
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    out += parts[i];
    if (closes[i]) i = closes[i]; // go on after the closing run; the opening one marks the spot
  }
  return out;
}

/**
 * Items for files that instruction items link to, and the files those link to.
 * hops: how deep the agent follows links. within(item): the only folder it may read, if any.
 */
export function linkedItems(items, { home, hops, within = () => null }) {
  const known = new Set(items.map((it) => it.source));
  const out = [];
  let level = items.map((it) => ({ it, root: within(it) }));
  for (let hop = 0; hop < hops && level.length; hop++) {
    const next = [];
    for (const { it, root } of level) {
      for (const p of new Set(linkPaths(it.details.text))) {
        const file = [p, p.replace(/#.*$/, '')]
          .map((f) => path.resolve(path.dirname(it.source), root ? f : f.replace(/^~(?=[\\/])/, () => home)))
          .find(isSmallFile);
        if (!file || known.has(file) || (root && !file.startsWith(root + path.sep))) continue;
        known.add(file);
        const user = it.scope === 'user';
        const [linked] = instructionItems(path.dirname(file), [path.basename(file)], {
          client: it.client, scope: it.scope, project: user ? null : path.dirname(file), found: 'link', linkedFrom: it.source,
        }, user ? tilde(path.dirname(file), home) + path.sep : '');
        if (!linked) continue;
        out.push(linked);
        next.push({ it: linked, root });
      }
    }
    level = next;
  }
  return out;
}

/** The folder Gemini CLI lets a file link within: its repository, or its own folder. */
export function repoOf(file) {
  const dir = path.dirname(file);
  if (exists(path.join(dir, '.git'))) return dir;
  return above(dir, true).at(-1) ?? dir;
}

function isSmallFile(f) {
  try {
    const st = fs.statSync(f);
    return st.isFile() && st.size <= MAX_LINKED;
  } catch {
    return false;
  }
}
