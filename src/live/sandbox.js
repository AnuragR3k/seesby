// Builds a bubblewrap (bwrap) command for a local MCP server. The sandbox gets
// system programs and the server's own code, read-only. It does not get the
// home folder, other processes, sockets, real secrets, or (by default) network.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { exists, listDir } from '../util.js';
import { redact, redactArgs, isSecretEntry } from '../rules.js';
import { LiveError } from './protocol.js';

export const PLACEHOLDER = 'strayload-placeholder';
const DOWNLOADERS = new Set(['npx', 'bunx', 'pnpx', 'uvx', 'pipx', 'npm', 'pnpm', 'yarn']);
const CONTAINERS = new Set(['docker', 'podman', 'nerdctl']);
const SYSTEM = ['/usr', '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/opt', '/nix', '/snap', '/etc'];
const PRIVATE_DIRS = ['.ssh', '.aws', '.gnupg', '.kube', '.docker', '.azure', '.config', '.mozilla', '.password-store'];
const HIDE = /^(\.env.*|\.npmrc|\.pypirc|\.netrc|\.git|\.ssh|\.aws)$/;

/** null when local servers can be sandboxed here, otherwise the reason not. */
export function sandboxProblem(platform = process.platform) {
  if (platform !== 'linux') return 'Local servers are only started on Linux for now, because Strayload has no sandbox for this system yet.';
  const r = spawnSync('bwrap', ['--unshare-all', '--die-with-parent', '--ro-bind', '/', '/', 'true'], { timeout: 5000, stdio: 'ignore' });
  if (r.error?.code === 'ENOENT') return 'Local servers need the "bwrap" sandbox. Install the bubblewrap package.';
  if (r.status !== 0) return 'The "bwrap" sandbox does not work on this system, so local servers were not started.';
  return null;
}

/** Returns { args, env } for spawn('bwrap', args, { env }). */
export function sandboxCommand(item, { home, pathVar, net = false }) {
  const d = item.details;
  const base = path.basename(d.command);
  if (CONTAINERS.has(base)) throw new LiveError('It runs in a container, which cannot start inside the sandbox.');
  if (DOWNLOADERS.has(base) && !net) throw new LiveError('It downloads its code when it starts. Add --live-net to allow that inside the sandbox.');

  const plugin = pluginRoot(item);
  const fill = (s) => s
    .replace(/\$\{CLAUDE_PLUGIN_ROOT\}/g, plugin ?? PLACEHOLDER)
    .replace(/\$\{[^}]*\}/g, PLACEHOLDER);
  const cwd = item.project ?? home;
  const mounts = new Set();
  const mount = (file) => {
    const root = codeRoot(file, home);
    if (root) mounts.add(root);
  };

  const command = fill(d.command);
  const found = command.includes('/') ? path.resolve(cwd, command) : which(command, pathVar);
  if (!found || !exists(found)) throw new LiveError('Its command was not found on this machine.');
  const toolDirs = new Set();
  for (const name of ['node', 'python3', 'python']) {
    const p = which(name, pathVar);
    if (!p) continue;
    const target = fs.realpathSync(p);
    mount(target);
    // The PATH entry is often a link in the home folder, which the sandbox hides.
    toolDirs.add(path.dirname(target));
  }
  const real = fs.realpathSync(found);
  mount(real);
  if (base === 'uvx' && exists(path.join(path.dirname(real), 'uv'))) mount(path.join(path.dirname(real), 'uv'));
  // Keep a virtualenv's own path; otherwise run the real file so its relative imports work.
  const venv = exists(path.join(path.dirname(path.dirname(found)), 'pyvenv.cfg'));
  if (venv) mount(found);

  const args = redactArgs(d.args.map(fill)).map((a) => a.replaceAll('[REDACTED]', PLACEHOLDER));
  for (const a of args) {
    const file = path.resolve(cwd, a);
    if (!a.startsWith('-') && isFile(file)) {
      mount(file);
      mount(fs.realpathSync(file));
    }
  }

  const roots = [...mounts].filter((m) => !SYSTEM.some((s) => within(m, s))).sort((a, b) => a.length - b.length);
  const out = ['--unshare-all', ...(net ? ['--share-net'] : []), '--die-with-parent', '--new-session', '--cap-drop', 'ALL'];
  for (const s of SYSTEM) {
    let st;
    try { st = fs.lstatSync(s); } catch { continue; }
    if (st.isSymbolicLink()) out.push('--symlink', fs.readlinkSync(s), s);
    else out.push('--ro-bind', s, s);
  }
  out.push('--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--tmpfs', home);
  if (net) {
    try {
      const resolv = fs.realpathSync('/etc/resolv.conf');
      if (!within(resolv, '/etc')) out.push('--ro-bind', resolv, resolv);
    } catch { /* no resolver config */ }
  }
  for (const r of roots) out.push('--ro-bind', r, r);
  for (const r of roots) {
    for (const [p, dir] of privateFiles(r)) out.push(...(dir ? ['--tmpfs', p] : ['--ro-bind', '/dev/null', p]));
  }
  const dir = roots.some((r) => within(r, cwd) && r !== cwd) || roots.includes(cwd) ? cwd : home;
  out.push('--chdir', dir, '--', venv ? found : real, ...args);

  return { args: out, env: sandboxEnv(d, { home, pathVar: [...toolDirs, pathVar].join(path.delimiter), fill }) };
}

function sandboxEnv(d, { home, pathVar, fill }) {
  const env = {};
  for (const name of d.envVars) env[name] = PLACEHOLDER;
  for (const [k, v] of Object.entries(d.env)) {
    env[k] = isSecretEntry(k, v) || redact(v) !== v ? PLACEHOLDER : fill(v);
  }
  // Ours win: a config must not steer the sandbox launcher itself.
  for (const k of Object.keys(env)) if (/^(LD_|GCONV_PATH$)/.test(k)) delete env[k];
  return { ...env, PATH: pathVar, HOME: home, LANG: 'C.UTF-8', npm_config_yes: 'true', npm_config_update_notifier: 'false' };
}

/**
 * The smallest folder that makes a program runnable: its package or virtualenv.
 * Falls back to the single file, so a script in ~/Downloads exposes only itself.
 */
export function codeRoot(file, home) {
  if (PRIVATE_DIRS.some((p) => within(file, path.join(home, p)))) return null;
  for (let dir = path.dirname(file); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    if (within(home, dir) || path.dirname(dir) === '/') break;
    if (['package.json', 'pyproject.toml', 'pyvenv.cfg', '.claude-plugin', '.cursor-plugin'].some((m) => exists(path.join(dir, m)))) return dir;
    if (exists(path.join(dir, 'lib', 'node_modules')) && exists(path.join(dir, 'bin', 'node'))) return dir;
  }
  return file;
}

function pluginRoot(item) {
  if (!item.source) return null;
  const dir = path.dirname(item.source);
  return ['.claude-plugin', '.cursor-plugin'].includes(path.basename(dir)) ? path.dirname(dir) : dir;
}

function privateFiles(root) {
  const out = [];
  const walk = (dir, depth) => {
    for (const e of listDir(dir)) {
      const p = path.join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (HIDE.test(e.name)) out.push([p, e.isDirectory()]);
      else if (e.isDirectory() && e.name !== 'node_modules' && depth < 4) walk(p, depth + 1);
    }
  };
  walk(root, 0);
  return out;
}

function which(name, pathVar) {
  for (const dir of pathVar.split(path.delimiter)) {
    const p = path.join(dir, name);
    if (path.isAbsolute(dir) && isFile(p)) {
      try {
        fs.accessSync(p, fs.constants.X_OK);
        return p;
      } catch { /* not executable */ }
    }
  }
  return null;
}

function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}

/** True when child is parent or inside it. */
function within(child, parent) {
  const r = path.relative(parent, child);
  return r === '' || (!r.startsWith('..' + path.sep) && r !== '..' && !path.isAbsolute(r));
}
