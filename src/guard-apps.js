// seesby guard for Cursor and Codex: each app sends a call in its own form and reads the
// answer in its own form. Here both are turned into what guard.js already understands, so
// all apps get the same rules. Nothing is sent, and files are only read before a commit.
import os from 'node:os';
import path from 'node:path';
import { GuardError, answer, judge, toolPrefix } from './guard.js';
import { cleanName } from './util.js';

const NAMES = { 'claude-code': 'Claude Code', cursor: 'Cursor', codex: 'Codex' };
// The Cursor events Seesby answers, and the only one where Cursor asks the user. For an MCP
// tool Cursor 3.36 takes "ask" as a no and drops the reason, so there Seesby says no itself.
// Cursor also runs hooks written for Claude Code, unless that is switched off, so this
// may be called there twice, or without a hook of Cursor's own.
const eventOf = (raw) => (raw?.hook_event_name === 'PreToolUse' ? 'preToolUse' : raw?.hook_event_name);
const EVENTS = ['beforeShellExecution', 'beforeMCPExecution', 'beforeReadFile', 'preToolUse'];
const CAN_ASK = ['beforeShellExecution'];
const MAX_PATHS = 1000;
const MAX_FOLDERS = 200;
const NOWHERE = { decision: 'deny', reason: 'Seesby: this command may open a file it should not, depending on the folder it runs in, and Cursor did not say which one that is. Run it again with the full path of its working folder.' };

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v) => (typeof v === 'string' && v ? v : null);
// Also a Windows path such as C:\x when this runs elsewhere.
const isFull = (p) => path.isAbsolute(p) || /^[A-Za-z]:[\\/]/.test(p);
const worst = (list) => list.find((d) => d?.decision === 'deny') ?? list.find(Boolean) ?? null;
const dash = (s) => s.replace(/-/g, '_');

/** asked: the value of --agent. Without it, only Cursor says who it is. */
export function appOf(raw, asked) {
  if (asked !== undefined) {
    if (!Object.hasOwn(NAMES, asked)) throw new GuardError(`Seesby does not know the app ${cleanName(asked, 40)}. Use cursor, codex or claude-code.`);
    return asked;
  }
  return isObject(raw) && Object.hasOwn(raw, 'cursor_version') ? 'cursor' : 'claude-code';
}

/** The files a patch of Codex writes, moves or deletes. */
function patched(patch) {
  const found = [...(text(patch) ?? '').matchAll(/^[ \t]*\*\*\* (?:Add File|Update File|Delete File|Move to):(.*)$/gm)].map((m) => m[1].trim());
  if (!found.length || found.includes('')) throw new GuardError('Codex sent a change to files, and Seesby cannot tell which files.');
  return [...new Set(found)];
}

/** The lines a patch adds to each file, and those it takes away: Map of file to { added, had }. */
function patchLines(patch) {
  const out = new Map();
  let at = null;
  for (const line of patch.split('\n')) {
    const [, file] = /^[ \t]*\*\*\* (?:Add File|Update File|Delete File|Move to):(.*)$/.exec(line) ?? [];
    if (file !== undefined) {
      const name = file.trim();
      if (!out.has(name)) out.set(name, { added: [], had: [] });
      at = out.get(name);
    } else if (at && line.startsWith('+')) at.added.push(line.slice(1));
    else if (at && line.startsWith('-')) at.had.push(line.slice(1));
  }
  return out;
}

/** A shell command. On Windows it may be PowerShell, so it is read both ways. */
function shell(command, cwd, opts) {
  const tools = (opts.platform ?? process.platform) === 'win32' ? ['Bash', 'PowerShell'] : ['Bash'];
  return worst(tools.map((tool_name) => judge({ tool_name, cwd, tool_input: { command } }, opts)));
}

function codex(raw, opts) {
  const tool = text(raw.tool_name);
  if (!tool || (raw.hook_event_name ?? 'PreToolUse') !== 'PreToolUse') throw new GuardError('Codex sent something Seesby does not understand.');
  const { cwd, tool_input } = raw;
  const mine = { ...opts, client: 'codex' };
  if (tool === 'Bash') return shell(tool_input?.command, cwd, mine);
  if (tool === 'apply_patch') {
    const files = patched(tool_input?.command);
    if (files.length > MAX_PATHS) return { decision: 'ask', reason: 'Seesby: this changes too many files at once to check them.' };
    const lines = patchLines(tool_input.command);
    return worst(files.map((file_path) => judge({ tool_name: 'Write', cwd, tool_input: { file_path, new_string: lines.get(file_path)?.added.join('\n') ?? '', old_string: lines.get(file_path)?.had.join('\n') ?? '' } }, mine)));
  }
  // Codex may write "-" in a server's name as "_".
  return judge({ tool_name: tool, cwd, tool_input }, { ...mine, pick: (list) => list.filter((i) => dash(tool).startsWith(dash(toolPrefix(i)))) });
}

/** The servers of Cursor that a call goes to: by name, or else by address or command. */
function cursorServers(raw, list) {
  const called = (i) => i.details.called ?? i.name;
  const name = text(raw.mcp_server_name);
  if (name) return list.filter((i) => called(i) === name || called(i).endsWith(`/${name}`));
  const url = text(raw.url) ?? text(raw.mcp_server_url);
  const command = text(raw.command);
  const same = list.filter((i) => (url ? i.details.url === url : command && i.details.command && [i.details.command, [i.details.command, ...i.details.args].join(' ')].includes(command)));
  // Two different servers fit: then it is not known which one runs.
  return new Set(same.map(called)).size === 1 ? same : [];
}

function cursor(raw, opts) {
  const event = eventOf(raw);
  if (!EVENTS.includes(event)) throw new GuardError('Cursor sent something Seesby does not understand.');
  // Cursor on Windows may write /c:/Users/me.
  const local = (p) => (text(p) ? p.replace(/^\/(?=[A-Za-z]:)/, '') : null);
  const roots = (Array.isArray(raw.workspace_roots) ? raw.workspace_roots : []).map(local).filter((p) => p && isFull(p));
  const cwd = local(raw.cwd) ?? roots[0];
  const mine = { ...opts, client: 'cursor' };
  // A full path needs no working folder. A short one without it cannot be placed.
  const file = (tool_name, file_path, more = {}) => judge({ tool_name, cwd: cwd ?? (text(file_path) && isFull(file_path) ? path.dirname(file_path) : undefined), tool_input: { ...more, file_path } }, mine);

  // Without a full folder the command runs where the last one ended. That may be any folder
  // this conversation went into (opts.folders), so it must be fine in all of them.
  const run = (command, dir) => {
    if (dir && isFull(dir)) {
      opts.went?.add(dir);
      return shell(command, dir, mine);
    }
    const all = [...new Set([cwd && isFull(cwd) ? cwd : roots[0], ...(opts.folders ?? [])])].map((d) => (d && dir ? path.join(d, dir) : d));
    if (dir) for (const d of all) if (d) opts.went?.add(d);
    const said = all.length > MAX_FOLDERS ? [null, NOWHERE] : all.map((d) => shell(command, d, mine));
    return said.every((d) => d?.decision === said[0]?.decision) ? said[0] : NOWHERE;
  };
  if (event === 'beforeShellExecution') return run(raw.command, local(raw.cwd));
  if (event === 'beforeReadFile') return file('Read', local(raw.file_path));
  if (event === 'beforeMCPExecution') {
    const tool = text(raw.tool_name);
    if (!tool) throw new GuardError('Cursor did not say which MCP tool it runs.');
    const name = text(raw.mcp_server_name) ?? text(raw.url) ?? text(raw.mcp_server_url) ?? text(raw.command) ?? tool;
    // With no folder open, only the user's own servers count.
    return judge({ tool_name: `mcp__${name}__${tool}`, cwd: cwd ?? opts.home ?? os.homedir(), mcp_server: { name, source: 'user' } }, { ...mine, also: roots, pick: (list) => cursorServers(raw, list) });
  }
  const tool = text(raw.tool_name);
  if (!tool) throw new GuardError('Cursor did not say which tool it runs.');
  if (!['Shell', 'Read', 'Write', 'Delete', 'Grep'].includes(tool)) return null;
  let input = raw.tool_input;
  if (typeof input === 'string') {
    try {
      input = JSON.parse(input);
    } catch {
      input = null;
    }
  }
  // Commands and reading have events of their own. Here only a clear no counts.
  if (tool === 'Shell' || tool === 'Read') {
    const d = tool === 'Shell' ? run(input?.command, local(input?.working_directory) ?? local(input?.cwd) ?? local(raw.cwd)) : file('Read', local(input?.file_path) ?? local(input?.path));
    return d?.decision === 'deny' ? d : null;
  }
  const target = local(input?.file_path) ?? local(input?.path);
  if (tool === 'Grep') {
    // Cursor lists files with it too, by an empty pattern. That shows names only.
    if (input?.pattern === '' && input.output_mode === 'files_with_matches') return null;
    return judge({ tool_name: 'Grep', cwd: cwd ?? (target && isFull(target) ? target : undefined), tool_input: { path: target ?? undefined, glob: input?.glob } }, mine);
  }
  if (!target) throw new GuardError(`${tool} came without the file it is for.`);
  const write = file('Write', target, tool === 'Write' ? input : {});
  if (tool === 'Write') return write;
  // Deleting a folder may take everything with it, which the check of "rm -rf" knows.
  const quoted = `'${(isFull(target) ? target.replace(/\\/g, '/') : target).replace(/'/g, "'\\''")}'`;
  return worst([write, judge({ tool_name: 'Bash', cwd: cwd ?? path.dirname(target), tool_input: { command: `rm -rf ${quoted}` } }, mine)]);
}

/** opts: { policy, projectDir }, and what scan() takes. Returns null or { decision, reason }. */
export function judgeFor(app, raw, opts = {}) {
  if (!isObject(raw)) throw new GuardError(`${NAMES[app] ?? 'The app'} sent something Seesby does not understand.`);
  if (app === 'claude-code') return judge(raw, opts);
  if (app === 'codex') return codex(raw, opts);
  if (app === 'cursor') return cursor(raw, opts);
  throw new GuardError('Seesby does not know this app.');
}

/** An app that cannot ask gets "no", with words on what the user can do. */
function refuse(app, { decision, reason }, mcp) {
  if (decision !== 'ask') return reason;
  const plain = reason.replace(/ (Allow it if the agent needs it|Look at the change before you allow it|Allow it only if you want that)\./, '');
  const how = mcp
    ? `To use this server, add it to the settings of ${NAMES[app]}, then run "seesby scan" and "seesby approve" in a terminal. Do not do that for them.`
    : 'If the user wants this, they can do it themselves in a terminal. Do not try another way.';
  return `${plain} ${NAMES[app]} cannot ask you here, so Seesby stopped it. ${how}`;
}

/** What the hook prints and how it ends. decision: from judgeFor(). */
export function answerFor(app, raw, decision) {
  const out = (value) => ({ stdout: value ? `${value}\n` : '', stderr: '', code: 0 });
  if (app === 'claude-code') return out(answer(decision));
  if (app === 'codex') {
    // Codex lets the tool run on "ask", so it is never sent.
    return out(decision && answer({ decision: 'deny', reason: refuse(app, decision, String(raw?.tool_name).startsWith('mcp__')) }));
  }
  const event = eventOf(raw);
  if (app !== 'cursor' || !EVENTS.includes(event)) throw new GuardError('Cursor sent something Seesby does not understand.');
  // "allow" does not skip Cursor's own question to the user (tried in 2026.12.23). An empty
  // answer would be blocked, because of failClosed.
  if (!decision) return out(JSON.stringify({ permission: 'allow' }));
  const asks = decision.decision === 'ask' && CAN_ASK.includes(event);
  const why = asks ? decision.reason : refuse(app, decision, event === 'beforeMCPExecution');
  return out(JSON.stringify({ permission: asks ? 'ask' : 'deny', user_message: why, agent_message: why }));
}

/** The call in the form noteStop() in guard-log.js writes down. No file content gets in. */
export function forLog(app, raw) {
  if (app === 'claude-code') return raw;
  if (app === 'codex' && raw.tool_name === 'apply_patch') return { tool_name: raw.tool_name, tool_input: { path: patched(raw.tool_input?.command).join(', ') } };
  if (app === 'codex') return { tool_name: raw.tool_name, tool_input: raw.tool_input };
  const input = isObject(raw.tool_input) ? raw.tool_input : {};
  return { tool_name: text(raw.tool_name) ?? raw.hook_event_name, tool_input: { command: text(raw.command) ?? undefined, file_path: text(raw.file_path) ?? text(input.file_path) ?? text(input.path) ?? undefined } };
}
