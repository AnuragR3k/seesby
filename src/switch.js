// seesby guard on and seesby guard off: puts Seesby's guard into the hooks of each agent and takes
// it out again, and runs chosen MCP servers through "seesby relay". Preview first.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { collectClaudeCode } from './collectors/claude-code.js';
import { collectCodex } from './collectors/codex.js';
import { collectCursor } from './collectors/cursor.js';
import { EditError, addItems, addText, editServer, removeText, valueAt } from './edit.js';
import { backupFolder, makeFile, openTarget, reason, shellWord, undoCommand, writeFix } from './fix.js';
import { setup } from './guard.js';
import { CLIENTS } from './report.js';
import { defaultStatePath } from './scan.js';
import { parseToml } from './toml.js';
import { cleanName, parseJson, sha256, tilde } from './util.js';

export class SwitchError extends Error {}

/** For each agent: its hooks file, and the hooks to add there. cmd: how to call Seesby in a shell. */
const AGENTS = {
  'claude-code': {
    file: (home, env) => path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'settings.json'),
    hooks: (cmd) => setup(`${cmd} guard`).hooks,
  },
  cursor: {
    file: (home) => path.join(home, '.cursor', 'hooks.json'),
    version: 1,
    hooks: (cmd) => {
      const hook = { command: `${cmd} guard --agent cursor`, timeout: 30, failClosed: true };
      return { beforeShellExecution: [hook], beforeMCPExecution: [hook], beforeReadFile: [hook], preToolUse: [{ ...hook, matcher: 'Write|Delete|Grep' }] };
    },
  },
  codex: {
    file: (home, env) => path.join(env.CODEX_HOME || path.join(home, '.codex'), 'hooks.json'),
    hooks: (cmd) => ({ PreToolUse: [{ matcher: '^(Bash|apply_patch|mcp__.*)$', hooks: [{ type: 'command', command: `${cmd} guard --agent codex`, timeout: 30 }] }] }),
  },
};

// A command that runs "seesby guard", by name or by a path to it, also through node.
const OURS = /^\s*(?:(?:\S*[\\/])?node(?:\.exe)?\s+)?(?:(["'])(?:[^"']*[\\/])?seesby(?:\.js|\.cmd|\.exe)?\1|(?:\S*[\\/])?seesby(?:\.js|\.cmd|\.exe)?)\s+guard\b/i;
const SEESBY = /(^|[\\/])seesby(\.js|\.cmd|\.exe)?$/i;

const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const exists = (p) => fs.lstatSync(p, { throwIfNoEntry: false }) !== undefined;
const ours = (hook) => typeof hook?.command === 'string' && OURS.test(hook.command);
/** A Cursor entry is a hook itself. Claude Code and Codex keep a list of hooks in each entry. */
const hooksIn = (entry) => (Array.isArray(entry?.hooks) ? entry.hooks : [entry]);
const hasOurs = (data) => Object.values(object(data?.hooks)).some((list) => Array.isArray(list) && list.some((e) => hooksIn(e).some(ours)));

function parse(text) {
  try {
    return object(parseJson(text.trim() ? text : '{}'));
  } catch {
    throw new EditError('it is not valid JSON');
  }
}

/** Adds the hooks that are not there yet. Returns { text, added: event names }. */
function planOn(text, agent, cmd) {
  const { hooks, version } = AGENTS[agent];
  let out = text.trim() ? text : '{}\n';
  const data = parse(out);
  const added = [];
  // Claude Code with Seesby's guard in any form was set up by someone: left as it is.
  if (agent === 'claude-code' && hasOurs(data)) return { text, added };
  if (version && data.version === undefined) out = addText(out, ['version'], version);
  for (const [event, entries] of Object.entries(hooks(cmd))) {
    const old = valueAt(data, ['hooks', event]);
    if (old !== undefined && !Array.isArray(old)) throw new EditError(`"hooks.${event}" is not a list`);
    if (old?.some((e) => hooksIn(e).some(ours))) continue;
    out = old ? addItems(out, ['hooks', event], entries) : addText(out, ['hooks', event], entries);
    added.push(event);
  }
  return { text: added.length ? out : text, added };
}

/** Takes Seesby's hooks out. before: the settings as they were before "on", or null if not known. */
function planOff(text, before) {
  let out = text;
  const removed = [];
  const find = () => {
    for (const [event, list] of Object.entries(object(parse(out).hooks))) {
      for (const [i, entry] of (Array.isArray(list) ? list : []).entries()) {
        const j = hooksIn(entry).findIndex(ours);
        if (j !== -1) return { event, keys: ['hooks', event, i, ...(hooksIn(entry).length > 1 ? ['hooks', j] : [])] };
      }
    }
  };
  for (let found = find(); found; found = find()) {
    out = removeText(out, found.keys);
    removed.push(found.event);
  }
  // What is left empty goes too, if "on" had made it.
  if (removed.length && before) {
    for (const event of new Set(removed)) {
      if (!parse(out).hooks[event].length && valueAt(before, ['hooks', event]) === undefined) out = removeText(out, ['hooks', event]);
    }
    if (!Object.keys(parse(out).hooks).length && before.hooks === undefined) {
      out = removeText(out, ['hooks']);
      if (before.version === undefined && parse(out).version !== undefined) out = removeText(out, ['version']);
    }
  }
  return { text: out, removed };
}

/** Whether a program called seesby, or the file at a path, can be run. Folders that npx adds do not count. */
export function findProgram(name, env = process.env, platform = process.platform) {
  const win = platform === 'win32';
  const dirs = /[\\/]/.test(name) ? [''] : String(env.PATH ?? env.Path ?? '').split(win ? ';' : ':').filter((d) => d && !/node_modules[\\/]\.bin/.test(d));
  return dirs.some((dir) => (win ? ['', '.cmd', '.exe', '.bat'] : ['']).some((end) => {
    const file = (dir ? path.join(dir, name) : name) + end;
    try {
      if (!win) fs.accessSync(file, fs.constants.X_OK);
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  }));
}

/** A path as one word for sh, or for Windows. */
function quoted(p, platform) {
  if (platform !== 'win32') return shellWord(p);
  if (/["%\r\n]/.test(p)) throw new SwitchError('The path to seesby holds a character that cannot be quoted safely on Windows.');
  return /^[\w:.\\/~-]+$/.test(p) ? p : `"${p}"`;
}

/** The MCP servers of Cursor, Codex and Claude Code, for this user and the project at cwd. */
function servers({ home, env, platform, cwd }) {
  const projects = path.resolve(cwd) === path.resolve(home) ? [] : [path.resolve(cwd)];
  const opts = { home, projects, platform, folders: new Map(), codexHome: env.CODEX_HOME || undefined };
  const items = [];
  const unreadable = [];
  for (const collect of [collectCursor, collectCodex, collectClaudeCode]) {
    const found = collect(opts);
    const here = (p) => !p || (path.resolve(cwd) + path.sep).startsWith(path.resolve(p) + path.sep);
    items.push(...found.items.filter((i) => i.kind === 'mcp-server' && !i.details.pluginRoot && here(i.project)));
    unreadable.push(...found.unreadable.map((u) => u.source).filter((f) => /(mcp\.json|\.claude\.json|config\.toml)$/.test(f)));
  }
  return { items, unreadable };
}

/** opts: { on, agents, relay: [server names], write, home, env, platform, cwd, command, find, say }. Returns the exit code. */
export function runSwitch({ on, agents = [], relay = [], write = false, home = os.homedir(), env = process.env, platform = process.platform, cwd = process.cwd(), command = 'seesby', find = findProgram, say = (s) => process.stdout.write(s + '\n') } = {}) {
  const unknown = agents.find((a) => !Object.hasOwn(AGENTS, a));
  if (unknown) throw new SwitchError(`Seesby cannot switch "${cleanName(unknown)}". Use ${Object.keys(AGENTS).join(', ')}.`);
  const show = (p) => cleanName(tilde(p, home), 400);
  // A path is used as it is. Anything else, such as "npx seesby", means the installed program.
  const program = /[\\/]/.test(command) ? command : 'seesby';
  if (on && !find(program, env, platform)) throw new SwitchError(`Cannot find ${cleanName(program, 400)}. First run: npm install -g seesby\nWithout it the guard would block every tool. Nothing was changed.`);
  // An agent that has a folder is one that is used here. "off --relay" alone leaves the hooks: taking the guard out was not asked for.
  const here = agents.length ? [...new Set(agents)] : !on && relay.length ? [] : Object.keys(AGENTS).filter((a) => exists(path.dirname(AGENTS[a].file(home, env))));
  if (!here.length && !relay.length) throw new SwitchError(`Found none of ${Object.keys(AGENTS).map((a) => CLIENTS[a]).join(', ')} here.`);

  const recordFile = path.join(path.dirname(defaultStatePath(home)), 'switch.json');
  let record = {};
  try {
    record = object(JSON.parse(fs.readFileSync(recordFile, 'utf8')));
  } catch { /* none yet, so "off" goes by what is in each file */ }

  let folder;
  let count = 0;
  let failed = 0;
  let changed = 0;
  const backup = (file) => path.join((folder ??= backupFolder(home)), `${++count}-${path.basename(file)}`);
  const done = (copy, real) => {
    const undo = undoCommand(copy, real);
    say(`  Done. ${undo ? `To undo: ${undo}` : `Backup: ${show(copy)}`}`);
  };
  const attempt = (work) => {
    try {
      work();
    } catch (e) {
      if (!(e instanceof EditError) && !e.code) throw e;
      failed++;
      say(`  Not changed: ${reason(e)}.`);
    }
  };

  const hooksOn = (agent, file) => {
    const target = exists(file) ? openTarget({ source: file }, home) : null;
    const { text, added } = planOn(target?.text ?? '', agent, program === 'seesby' ? program : quoted(program, platform));
    if (!added.length) return say('  Has Seesby\'s guard already.');
    say(`  + ${write ? 'Adds' : 'Would add'} the guard to: ${added.join(', ')}`);
    say(JSON.stringify({ hooks: Object.fromEntries(Object.entries(AGENTS[agent].hooks(program === 'seesby' ? program : quoted(program, platform))).filter(([e]) => added.includes(e))) }, null, 2).replace(/^/gm, '    '));
    changed++;
    if (!write) return;
    const old = record[file];
    // Seesby's own last write: the copy from before the first "on" stays the one to go back to.
    const same = old && target && sha256(target.text) === old.after;
    let copy = null;
    if (target) {
      copy = backup(file);
      writeFix({ source: file, target, text }, copy);
      done(copy, target.real);
    } else {
      makeFile(file, text, { root: home, mode: 0o600 });
      say('  Done. To undo, delete the file.');
    }
    record[file] = { backup: same ? old.backup : copy, after: sha256(text) };
    fs.mkdirSync(path.dirname(recordFile), { recursive: true, mode: 0o700 });
    fs.writeFileSync(recordFile, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 });
    if (agent === 'codex') {
      say('  Codex runs a new hook only after you trust it: open Codex and type /hooks.');
      let toml = {};
      try {
        toml = parseToml(fs.readFileSync(path.join(path.dirname(file), 'config.toml'), 'utf8'));
      } catch { /* no config.toml, or one Codex will complain about itself */ }
      if (toml.hooks) say('  config.toml has a [hooks] table too, so Codex shows a note about hooks in two places.');
    }
  };

  const hooksOff = (file) => {
    if (!exists(file)) return say('  Nothing to remove.');
    const target = openTarget({ source: file }, home);
    const rec = record[file];
    let was = null; // the file before "on": its text, or '' when "on" made it
    if (rec) {
      try {
        was = rec.backup ? fs.readFileSync(rec.backup, 'utf8') : '';
      } catch { /* the backup was deleted */ }
    }
    const before = was === null ? null : parse(was);
    let { text, removed } = planOff(target.text, before);
    if (!removed.length) return say('  Nothing to remove.');
    // Untouched since "on": the old file comes back as it was, byte for byte.
    if (was !== null && sha256(target.text) === rec.after && !hasOurs(before)) text = was;
    const gone = was !== null && !rec.backup && !Object.keys(parse(text)).length;
    say(`  - ${write ? 'Removes' : 'Would remove'} the guard from: ${[...new Set(removed)].join(', ')}${gone ? '\n  - The file holds nothing else and was made by Seesby, so it goes too.' : ''}`);
    changed++;
    if (!write) return;
    const copy = backup(file);
    if (gone) {
      fs.writeFileSync(copy, target.bytes, { flag: 'wx', mode: 0o600 });
      fs.unlinkSync(target.real);
    } else writeFix({ source: file, target, text }, copy);
    done(copy, target.real);
    delete record[file];
    if (exists(recordFile)) fs.writeFileSync(recordFile, JSON.stringify(record, null, 2) + '\n');
  };

  for (const agent of here) {
    const file = AGENTS[agent].file(home, env);
    say(`${CLIENTS[agent]}\n  ${show(file)}${exists(file) ? '' : ' (no file yet)'}`);
    attempt(() => (on ? hooksOn(agent, file) : hooksOff(file)));
  }

  const wrap = (item, name) => {
    const file = item.source;
    const format = file.endsWith('.toml') ? 'toml' : 'json';
    const keys = item.client === 'codex' ? ['mcp_servers', name] : item.scope === 'local' ? ['projects', item.project, 'mcpServers', name] : ['mcpServers', name];
    say(`${cleanName(name)} in ${CLIENTS[item.client]}\n  ${show(file)}`);
    if (item.details.url || !item.details.command) return void (failed++, say('  Not changed: this server is reached by a web address. Seesby cannot relay those yet.'));
    attempt(() => {
      const target = openTarget({ source: file, project: item.scope === 'project' ? item.project : undefined }, home);
      const server = valueAt(format === 'toml' ? parseToml(target.text) : parse(target.text), keys);
      const args = server?.args ?? [];
      if (typeof server?.command !== 'string' || !Array.isArray(args)) throw new EditError('it is written in a way Seesby cannot edit safely');
      const wrapped = SEESBY.test(server.command) && args[0] === 'relay' && args.indexOf('--') > 0;
      if (wrapped === on) return say(on ? '  Goes through the relay already.' : '  Does not go through the relay.');
      const dash = args.indexOf('--');
      const change = on ? { command: program, put: ['relay', '--name', name, '--', server.command] } : { command: args[dash + 1], drop: dash + 2 };
      let text;
      try {
        if (typeof change.command !== 'string') throw new EditError('it is written in a way Seesby cannot edit safely');
        text = editServer(target.text, format, keys, change);
      } catch (e) {
        const words = [change.command, ...(change.put ?? []), ...args.slice(change.drop ?? 0)];
        say(`  Change it by hand, in ${cleanName(keys.join('.'), 200)}:\n    command = ${cleanName(JSON.stringify(words[0]), 400)}\n    args = the ${on ? `values ${cleanName(JSON.stringify(change.put), 400)}, then the ones it has now` : `ones it has now without the first ${change.drop}`}`);
        throw e;
      }
      say(`  ${write ? 'Changes' : 'Would change'} it to ${on ? 'go through' : 'start without'} the relay. Its other settings stay.`);
      changed++;
      if (!write) return;
      const copy = backup(file);
      writeFix({ source: file, target, text }, copy);
      done(copy, target.real);
      if (on && program !== 'seesby') say('  Its entry changed, so the next "seesby scan" shows it as changed. Approve it once.');
    });
  };

  if (relay.length) {
    const { items, unreadable } = servers({ home, env, platform, cwd });
    for (const file of unreadable) {
      failed++;
      say(`${show(file)}\n  Not changed: it could not be read.`);
    }
    for (const name of new Set(relay)) {
      const found = items.filter((i) => i.details.called === name);
      if (!found.length) {
        failed++;
        say(`No MCP server called "${cleanName(name)}" was found for Cursor, Codex or Claude Code here.`);
      }
      if (found.length > 1) say(`"${cleanName(name)}" is in ${found.length} places. All of them:`);
      for (const item of found) wrap(item, name);
    }
  }

  if (changed && !write) say(`\nNothing was changed. To do this: ${[command, 'guard', on ? 'on' : 'off', ...agents.flatMap((a) => ['--agent', shellWord(a)]), ...relay.flatMap((n) => ['--relay', shellWord(n)]), '--write'].join(' ')}`);
  else if (changed) say(`\nRestart the agents that are open.${on && here.length ? ' The next "seesby scan" lists the new hook: that is this one, so approve it once.' : ''}`);
  return failed ? 1 : 0;
}
