// seesby guard: Claude Code runs it before a tool and it answers whether the tool may
// run. Nothing is started or sent.
import os from 'node:os';
import path from 'node:path';
import { checkPolicy } from './policy.js';
import { scan } from './scan.js';
import { cleanName, shortName } from './util.js';
import { GuardError, judgeAction } from './guard-actions.js';
import { noteAsked, origin, saidYes } from './guard-yes.js';

export { GuardError };
const ACTIONS = ['Bash', 'PowerShell', 'Monitor', 'Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Grep'];

/** What to put in ~/.claude/settings.json. onFailure: a hook that breaks or hangs blocks the tool too.
 * PostToolUse tells that the user said yes to a server, so that they are asked once. */
export const setup = (command = 'seesby guard') => ({ hooks: { PreToolUse: [{ matcher: `^(mcp__|(${ACTIONS.join('|')})$)`, hooks: [{ type: 'command', command, timeout: 30, onFailure: 'block' }] }], PostToolUse: [{ matcher: '^mcp__', hooks: [{ type: 'command', command, timeout: 30 }] }] } });

const norm = (s) => s.replace(/[^a-zA-Z0-9_-]/g, '_');
/** What the tools of a server start with. A plugin's server is called "plugin@market/server" here. */
function toolPrefix(item) {
  const name = item.details.called ?? item.name;
  const m = item.details.pluginRoot && name.match(/^(.+?)(?:@[^/]*)?\/(.+)$/s);
  return `mcp__${norm(m ? `plugin_${m[1]}_${m[2]}` : name)}__`;
}

const within = (dir, p) => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

/**
 * input: what Claude Code sends a PreToolUse hook. opts: { policy, projectDir }, and what scan() takes.
 * Returns null when Seesby has nothing against it, or { decision: 'deny' | 'ask', reason }.
 */
export function judge(input, { policy, projectDir, ...opts } = {}) {
  if (!input || typeof input !== 'object' || typeof input.tool_name !== 'string') throw new GuardError('Claude Code sent something Seesby does not understand.');
  const tool = input.tool_name;
  if (ACTIONS.includes(tool)) {
    if (typeof input.cwd !== 'string' || !path.isAbsolute(input.cwd)) throw new GuardError('Claude Code did not say which folder it works in.');
    return judgeAction(tool, input.tool_input, { cwd: input.cwd, home: opts.home ?? os.homedir(), protect: policy?.protect, message: policy?.message });
  }
  if (!tool.startsWith('mcp__')) return null;
  const from = origin(input);
  // The app that started Claude Code brings these itself. No settings file can add one.
  if (from.app) return null;
  const home = opts.home ?? os.homedir();
  const askOnce = () => {
    if (saidYes(home, input)) return null;
    noteAsked(home, input);
    const what = cleanName(from.name || tool, 200);
    return { decision: 'ask', reason: from.source === 'claudeai'
      ? `Seesby cannot look inside ${what}, a connector of your Claude account. If you allow it, Seesby will not ask about it again.`
      : `Seesby found no settings for the server ${what}, so it cannot check it. If you allow it, Seesby will not ask again in this session.` };
  };
  if (from.source === 'claudeai') return askOnce();
  // An agent may be working in a subfolder, and the settings are at the top.
  const here = [projectDir, input.cwd].filter((d) => typeof d === 'string' && path.isAbsolute(d)).map((d) => path.resolve(d));
  if (!here.length) throw new GuardError('Claude Code did not say which folder it works in.');
  if ((opts.env ?? process.env).CLAUDE_CONFIG_DIR) throw new GuardError('CLAUDE_CONFIG_DIR is set, and Seesby cannot read settings kept there yet.');
  const r = scan({ ...opts, cwd: here[0], projects: here, allProjects: false, saveState: false });

  const broken = r.findings.find((f) => f.rule === 'SL050' && f.client === 'claude-code');
  if (broken) throw new GuardError(`It cannot read ${cleanName(broken.source ?? 'a settings file', 400)}, which may name other servers.`);

  const servers = r.items.filter((i) => i.client === 'claude-code' && i.kind === 'mcp-server' && (!i.project || here.some((d) => within(path.resolve(i.project), d))) && tool.startsWith(toolPrefix(i)));
  if (!servers.length) return askOnce();

  // Two servers may share a name, and which one runs is not certain here. All must be fine.
  for (const it of servers) {
    const [f] = policy ? checkPolicy(it, policy) : [];
    if (f) return { decision: 'deny', reason: `Seesby: ${f.title}. ${f.detail}` };
  }
  if (r.drift.baseline) return { decision: 'ask', reason: 'Seesby has no saved scan to compare with. Run "seesby scan" once in a terminal.' };
  for (const it of servers) {
    const f = r.findings.find((x) => ['SL030', 'SL031'].includes(x.rule) && x.client === it.client && x.source === it.source && (x.project ?? null) === (it.project ?? null) && x.item === `mcp-server:${it.name}`);
    if (f) return { decision: 'deny', reason: `Seesby: the MCP server ${cleanName(shortName(it.name), 200)} is ${f.rule === 'SL031' ? 'new' : 'not what was approved'}. ${f.detail} Only the user may approve it, by running "seesby scan" and then "seesby approve" in a terminal. Do not do that for them.` };
  }
  return null;
}

/** The answer in the form Claude Code reads. No answer leaves its own permission rules in charge. */
export const answer = (d) => (d ? JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: d.decision, permissionDecisionReason: d.reason } }) : '');
