// seesby check: what a change to a repository gives to agents. Both commits are
// written to a temporary folder, one after the other in the same place, and scanned
// with an empty home folder. Only git is started, and nothing from the repository runs.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scan } from './scan.js';
import { CATALOG_FILE } from './catalog.js';
import { POLICY_FILE, PolicyError, readPolicy } from './policy.js';
import { changedFiles } from './drift.js';
import { changedParts, itemParts } from './parts.js';
import { SEVERITIES } from './rules.js';
import { listDir } from './util.js';

// A folder holding one of these can be opened as a project of its own.
const MARKS = new Set(['.agent', '.agents', '_agent', '_agents', '.claude', '.codex', '.copilot', '.cursor', '.gemini', '.github', '.kiro', '.mcp.json', '.opencode', '.vscode', 'opencode.json', 'opencode.jsonc']);
// Said already by the list of what is new.
export const LISTED = new Set(['SL015', 'SL020', 'SL030', 'SL031', 'SL032', 'SL033']);

export class CheckError extends Error {}

function run(args, { cwd, env = {}, input } = {}) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|PREFIX|OBJECT_DIRECTORY|COMMON_DIR|NAMESPACE)$/i.test(k)));
  try {
    return execFileSync('git', args, { cwd, input, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'pipe'], env: { ...clean, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_LFS_SKIP_SMUDGE: '1', ...env } }).trim();
  } catch (e) {
    if (e.code === 'ENOENT') throw new CheckError('seesby check needs git, which was not found.');
    throw new CheckError(`git ${args[0]} failed: ${String(e.stderr || e.message).trim()}`);
  }
}

const attempt = (args, opts) => {
  try {
    return run(args, opts);
  } catch {
    return null;
  }
};
const commit = (ref, cwd) => attempt(['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`], { cwd });

/** The commit to compare with. event: what GitHub says started this run. */
export function findBase(cwd, { base, event } = {}) {
  const head = commit('HEAD', cwd);
  if (!head) throw new CheckError('There is no commit here to check.');
  const fork = (ref) => attempt(['merge-base', ref, head], { cwd });

  if (base) {
    const found = commit(base, cwd);
    if (!found) throw new CheckError(`There is no commit called "${base}" here. In GitHub Actions, set fetch-depth: 0 on actions/checkout.`);
    const shared = fork(found);
    if (!shared) throw new CheckError(`No commit shared with "${base}" was found. In GitHub Actions, set fetch-depth: 0 on actions/checkout.`);
    return { head, base: shared };
  }
  if (event) {
    const pr = event.pull_request;
    if (!pr) throw new CheckError('This run was not started by a pull request. Use "on: pull_request", or name a base commit.');
    // GitHub checks out a merge of the pull request into its base, in that order.
    const [first, second] = [commit('HEAD^1', cwd), commit('HEAD^2', cwd)];
    if (second && second === pr.head?.sha) return { head, base: first };
    // Never compare the wrong commits: that would look like "nothing changed".
    if (head === pr.head?.sha) {
      const shared = commit(String(pr.base?.sha), cwd) && fork(pr.base.sha);
      if (shared) return { head, base: shared };
      throw new CheckError('The base of this pull request is missing. Set fetch-depth: 0 on actions/checkout.');
    }
    const merge = /^parent /m.test(attempt(['cat-file', 'commit', head], { cwd }) ?? '');
    throw new CheckError(`The files checked out ${merge && !second ? 'have no history, or ' : ''}are not this pull request. Run actions/checkout first with fetch-depth: 2 and no "ref", on: pull_request.`);
  }
  for (const ref of ['origin/HEAD', 'origin/main', 'origin/master', 'main', 'master']) {
    const shared = commit(ref, cwd) && fork(ref);
    if (shared) return { head, base: shared };
  }
  throw new CheckError('No main branch was found to compare with. Name one with --base.');
}

const projectFolders = (cwd, ref) => agentFolders(run(['ls-tree', '-r', '-z', '--name-only', '--full-tree', ref], { cwd }).split('\0'));

/** Folders that hold agent files, so each is scanned as a project. files: paths with "/". */
export function agentFolders(files) {
  const out = new Set();
  for (const file of files) {
    const parts = file.split('/');
    const at = parts.findIndex((p) => MARKS.has(p));
    if (at > 0 && !parts.slice(0, at).includes('node_modules')) out.add(parts.slice(0, at).join('/'));
  }
  return [...out];
}

const blob = (cwd, ref, file = POLICY_FILE) => attempt(['rev-parse', '--verify', '--quiet', `${ref}:${file}`], { cwd });

/** The rules come from the commit before the change, so a change cannot loosen its own. */
function basePolicy(cwd, ref) {
  if (!blob(cwd, ref)) return undefined;
  try {
    const read = (file) => (blob(cwd, ref, file) ? run(['cat-file', 'blob', `${ref}:${file}`], { cwd }) : null);
    return readPolicy(read(POLICY_FILE), POLICY_FILE, () => read(CATALOG_FILE));
  } catch (e) {
    throw e instanceof PolicyError ? new CheckError(e.message) : e;
  }
}

/**
 * Compare two commits of the repository at cwd.
 * Returns { base, head, added, changed, removed, findings }, paths relative to the repository.
 */
export function check({ cwd = process.cwd(), base, event, policy } = {}) {
  const top = run(['rev-parse', '--show-toplevel'], { cwd });
  const gitDir = run(['rev-parse', '--absolute-git-dir'], { cwd });
  const found = findBase(top, { base, event });
  const rules = policy ?? basePolicy(top, found.base);
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'seesby-check-')));
  try {
    const home = path.join(tmp, 'home');
    const repo = path.join(tmp, 'repo');
    fs.mkdirSync(home);
    // The same folders for both, so that nothing looks moved.
    const folders = [...new Set([...projectFolders(top, found.base), ...projectFolders(top, found.head)])].map((d) => path.join(repo, d));
    const look = (ref) => {
      fs.rmSync(repo, { recursive: true, force: true });
      fs.mkdirSync(repo);
      const env = { GIT_DIR: gitDir, GIT_WORK_TREE: repo, GIT_INDEX_FILE: path.join(tmp, 'index') };
      run(['read-tree', ref], { cwd: repo, env });
      run(['checkout-index', '--all', '--force', '--quiet'], { cwd: repo, env });
      if (!listDir(repo).some((e) => e.name === '.git')) fs.mkdirSync(path.join(repo, '.git')); // marks the top of the repository
      const r = scan({ home, cwd: repo, projects: folders, allProjects: false, published: true, saveState: false, env: {}, policy: rules });
      const here = (x) => x.source === repo || x.source?.startsWith(repo + path.sep);
      return { items: new Map(r.items.filter(here).map((i) => [i.id, i])), findings: r.findings.filter((f) => here(f) && !LISTED.has(f.rule)), cut: r.notFullySearched.length > 0 };
    };
    const [before, after] = [look(found.base), look(found.head)];

    const rel = (p) => (p ? path.relative(repo, p).split(path.sep).join('/') || '.' : p);
    const tidy = (s) => s?.split(repo + path.sep).join('').split(repo).join('.');
    const local = (it) => ({ ...it, id: tidy(it.id), source: rel(it.source), project: rel(it.project), ...(it.files ? { files: Object.fromEntries(Object.entries(it.files).map(([f, h]) => [tidy(f), h])) } : {}) });
    const key = (f) => JSON.stringify([f.rule, f.client, f.source, f.item, f.detail]);
    const known = new Set(before.findings.map(key));
    const added = [];
    const changed = [];
    for (const [id, it] of after.items) {
      const old = before.items.get(id);
      if (!old) added.push(local(it));
      else {
        const files = changedFiles(old.files, it.files);
        if (old.hash !== it.hash || files.length) changed.push({ ...local(it), changedFiles: files.map(tidy), changedParts: changedParts(itemParts(old), itemParts(it)) });
      }
    }
    return {
      ...found,
      added,
      changed,
      removed: [...before.items].filter(([id]) => !after.items.has(id)).map(([, it]) => local(it)),
      findings: after.findings.filter((f) => !known.has(key(f)))
        // The agent may read what Seesby cannot, so a file broken by this change does not pass.
        .map((f) => (f.rule === 'SL050' && !rules?.levels.SL050 ? { ...f, severity: 'high' } : f))
        .map((f) => ({ ...f, source: rel(f.source), project: rel(f.project), detail: tidy(f.detail) }))
        .sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || a.rule.localeCompare(b.rule)),
      notFullySearched: after.cut,
      policy: !!rules,
      policyChanged: [POLICY_FILE, CATALOG_FILE].some((f) => blob(top, found.base, f) !== blob(top, found.head, f)),
    };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** Whether a change should be stopped. failOn: a severity, or "never". */
export const blocking = (result, failOn = 'high') => (failOn === 'never' ? [] : result.findings.filter((f) => SEVERITIES.indexOf(f.severity) <= SEVERITIES.indexOf(failOn)));
