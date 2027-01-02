#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { scan, scanOnline, defaultStatePath } from '../src/scan.js';
import { StateError, approve } from '../src/drift.js';
import { accept, canAccept, listAccepted, needsApprove } from '../src/accept.js';
import { MARK, OLD_MARK, ReportError, computerNames, decode, readScan, reportHtml } from '../src/customer-report.js';
import { check, blocking, CheckError } from '../src/check.js';
import { PolicyError } from '../src/policy.js';
import { checkJson, checkText } from '../src/check-report.js';
import { toJson, toText } from '../src/report.js';
import { checkSarif, scanSarif } from '../src/sarif.js';
import { runCatalog } from '../src/catalog-command.js';
import { runFix } from '../src/fix.js';
import { SetupError, runSetup } from '../src/setup.js';
import { SendError, computerId, fetchRules, sendScan, serverUrl } from '../src/send.js';
import { STOP_DAYS, stopsToSend } from '../src/stops.js';
import { keepRules, openRules, rulesFromFile, savedRules, teamRulesPath } from '../src/team-rules.js';
import { vet } from '../src/vet.js';
import { VetError } from '../src/registry.js';
import { UnpackError } from '../src/unpack.js';
import { vetBlocks, vetJson, vetText } from '../src/vet-report.js';
import { GuardError, judge, setup } from '../src/guard.js';
import { answerFor, appOf, forLog, judgeFor } from '../src/guard-apps.js';
import { SwitchError, runSwitch } from '../src/switch.js';
import { runRelay } from '../src/relay.js';
import { approveRelay, relayText } from '../src/relay-store.js';
import { noteCall, readRecord, recordJson, recordText } from '../src/record.js';
import { forget, noteRan, yesText } from '../src/guard-yes.js';
import { foldersOf, noteFolders } from '../src/guard-folders.js';
import { noteStop, readStops, stopsText } from '../src/guard-log.js';
import { VERSION, cleanName, isDir, shortName, tilde } from '../src/util.js';
import { SEVERITIES, RULES } from '../src/rules.js';

// How to run this again: npx leaves no "seesby" command behind.
const COMMAND = process.env.npm_command === 'exec' ? 'npx seesby' : 'seesby';

const HELP = `seesby — see every tool your AI coding agents can load

Usage:
  seesby setup [--agent <name>] [--write]
  seesby scan [options]
  seesby vet <package, command, GitHub address or folder>
  seesby approve [name...]
  seesby accept [<rule> [name...]]
  seesby fix [<rule> [name...]] [--write]
  seesby check [--base <commit>]
  seesby report [scan.json...] [--for <name>] [--by <name>]
  seesby catalog [share <name> | use <name>] [--write]
  seesby guard [log | try <command> | connectors | forget <name>] [--policy <file>]
  seesby guard on|off [--agent <name>] [--relay <server>] [--write]
  seesby relay [approve <server> [tool...]]
  seesby activity [--json]
  seesby send <address> [--name <name>]
  seesby rules

Scans Antigravity, Claude Code, Claude Desktop, Codex, Cursor, Devin (Windsurf),
Gemini CLI, GitHub Copilot, Kiro, OpenCode and VS Code configs on this machine.
By default it only reads files: no servers started, nothing sent.

Anything new, changed or removed is reported on every scan until you approve it.
seesby approve accepts what the last scan showed, or only the items you name.

seesby setup is for a fresh start. It shows safe settings for Claude Code, Codex and
Gemini CLI, such as keeping the agent out of your keys, and adds them with --write. It
only makes an agent stricter, and leaves what you set yourself as it is.

seesby vet checks something before you install it, such as: vet @playwright/mcp, vet
"uvx mcp-server-fetch" or vet github.com/owner/repo. It downloads the code to a temporary
folder, reads it and deletes it. Nothing is installed or started. Only the name is sent,
to npm, PyPI or GitHub and to osv.dev. Exits 2 on a high or critical problem.

seesby accept hides a warning you have read, such as: accept SL010 my-server.
It comes back when what it is about changes. Without a rule it lists what you
accepted. It does not hide changes: those need approve.

seesby fix shows how it would repair the problems that have one safe answer, such
as a permission check that is switched off, and changes nothing. With --write it
makes those changes in your own settings and the current project, and keeps a
backup. Everything else needs a person.

seesby catalog shows the MCP servers your team approved, kept in one shared file,
.github/seesby-catalog.json. "share" offers one of yours to the team, with every key
and password left out. "use" adds one from the list to this project. Both only show
what they would do, unless you add --write.

seesby guard makes Claude Code, Codex and Cursor ask Seesby before they run a tool. It
stops MCP servers you have not approved, commands that delete your home folder or run
hidden code, and reading of your keys and passwords. "guard on" shows what it would add
to each agent's settings, and adds it with --write. "guard off" takes it out again.
With --relay <server>, that MCP server runs through "seesby relay", which holds back
tools that are new or changed until you run: relay approve <server>
seesby activity lists what your agents did and what was stopped.

It asks once about each connector of your Claude account. "guard connectors" lists
the ones you said yes to, and "guard forget" makes it ask about one again.
"guard log" shows what it stopped. "guard try" says what it would answer to a command,
without running it, such as: guard try "cat ~/.ssh/id_rsa"

seesby report writes a page you can print or hand to someone, from a new scan or
from files made with scan --json, such as one per developer.

seesby check compares two commits of the repository you are in, and shows what
the change gives to agents and the problems it adds. It uses git, ignores your
own settings, and exits 2 on a high or critical problem. For pull requests.

seesby send gives a scan of this computer, as "scan --json" shows it, to your company's
Seesby Team server, with the key in SEESBY_KEY. When the server has rules of your
company, scan, report and guard on this computer use them from then on. It also sends
what the guard stopped or asked about in the last 30 days and why, and how many actions
there were, but never the commands themselves. Nothing is sent to anyone else.

Live check (off by default):
  --live               Ask each MCP server for its tools and report changes since
                       last time. Local servers run in a sandbox (Linux, needs
                       bwrap) with no home folder, secrets or network. Remote
                       servers are contacted without credentials.
  --live-net           Like --live, but local servers get network access. Needed
                       for npx and uvx servers, which download their code.

Known problems (off by default):
  --advisories         Look up the npm and PyPI packages your servers and hooks run
                       on osv.dev, a public list of malicious packages and known
                       security holes. Sends package names and versions only.

Options:
  --json               Print machine-readable JSON (no secret values)
  --sarif              scan, check: print SARIF, for GitHub's Security tab
  -v, --verbose        List every item found
  --all                Show info-level findings too
  --min <severity>     Lowest severity to show: critical|high|medium|low|info (default: low)
  --project <dir>      Also scan this project folder (repeatable)
  --only-cwd           Scan only the current folder, not every project the agents remember
  --no-save            Do not save this scan
  --fail-on <severity> Exit 2 if any finding is at or above this severity (check, vet:
                       also "never", default: high)
  --base <commit>      check: compare with this commit or branch (default: main branch)
  --reason <text>      accept: why this is fine, for your own list
  --for, --by <name>   report: who it is for, and who made it
  --soc2               report: add a table for a SOC 2 audit
  --policy <file>      scan, report, check, guard, send, vet: your company's own rules
  --out <file>         report: where to write it (default: seesby-report.html)
  --agent <name>       setup: claude-code, codex or gemini (repeatable)
                       catalog use: claude-code, cursor or vscode (repeatable)
  --about <text>       catalog share: what the server is for
  --catalog <file>     catalog: another file than .github/seesby-catalog.json
  --write              setup, fix, catalog: make the changes instead of only showing them
  --name <name>        send: what to call this computer (default: its own name)
  --undo               accept: show this warning again
  --no-color           Plain output
  --version            Print the version
  -h, --help           Show this help
`;

function parseArgs(argv) {
  const o = { cmd: null, names: [], projects: [], agents: [], relay: [], min: 'low' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    // Without its value, "--fail-on $LEVEL" in a build would let everything through.
    const next = () => {
      const v = argv[++i];
      if (!v || v.startsWith('-')) throw new Error(`${a} needs a value`);
      return v;
    };
    // "vet npx -y some-mcp --port 1": all of it is the command to check.
    if (o.cmd === 'vet' && o.names.length && !/\s/.test(o.names[0]) && /^(npx|bunx|pnpx|npm|pnpm|yarn|bun|uvx|uv|pipx)$/.test(o.names[0])) o.names.push(a);
    else if (a === '-h' || a === '--help') o.help = true;
    else if (a === '--version') o.version = true;
    else if (a === '--live') o.live = true;
    else if (a === '--live-net') o.live = o.liveNet = true;
    else if (a === '--advisories') o.advisories = true;
    else if (a === '--json') o.json = true;
    else if (a === '--sarif') o.sarif = true;
    else if (a === '-v' || a === '--verbose') o.verbose = true;
    else if (a === '--all') o.min = 'info';
    else if (a === '--min') o.min = next();
    else if (a === '--project') {
      const dir = next();
      if (!isDir(dir)) throw new Error(`--project: ${cleanName(dir, 400)} is not a folder`);
      o.projects.push(dir);
    }
    else if (a === '--only-cwd') o.onlyCwd = true;
    else if (a === '--no-save') o.noSave = true;
    else if (a === '--fail-on') o.failOn = next();
    else if (a === '--base') o.base = next();
    else if (['--for', '--by', '--out', '--name'].includes(a)) {
      o[a.slice(2)] = argv[++i];
      if (!o[a.slice(2)]) throw new Error(`${a} needs a value`);
    } else if (a === '--policy') {
      o.policy = argv[++i];
      if (!o.policy) throw new Error('--policy needs a file');
    } else if (['--about', '--catalog', '--agent', '--relay'].includes(a)) {
      const value = argv[++i];
      if (!value) throw new Error(`${a} needs a value`);
      if (a === '--agent') o.agents.push(value);
      else if (a === '--relay') o.relay.push(value);
      else o[a.slice(2)] = value;
    } else if (a === '--soc2') o.soc2 = true;
    else if (a === '--undo') o.undo = true;
    else if (a === '--write') o.write = true;
    else if (a === '--reason') {
      o.reason = argv[++i];
      if (!o.reason) throw new Error('--reason needs a text');
    } else if (a === '--no-color') o.noColor = true;
    else if (!a.startsWith('-') && !o.cmd) o.cmd = a;
    else if (!a.startsWith('-') && ['approve', 'accept', 'fix', 'report', 'catalog', 'send', 'vet', 'guard'].includes(o.cmd)) o.names.push(a);
    else throw new Error(`Unknown option: ${a}`);
  }
  if (o.sarif && o.json) throw new Error('Use --sarif or --json, not both');
  if (o.sarif && !['scan', 'check'].includes(o.cmd)) throw new Error('--sarif only works with scan and check');
  if (o.write && !['setup', 'fix', 'catalog', 'guard'].includes(o.cmd)) throw new Error('--write only works with setup, fix, catalog and guard on or off');
  if ((o.about || o.catalog) && o.cmd !== 'catalog') throw new Error('--about and --catalog only work with catalog');
  if (o.agents.length && !['setup', 'catalog', 'guard'].includes(o.cmd)) throw new Error('--agent only works with setup, catalog and guard');
  if (o.relay.length && !(o.cmd === 'guard' && ['on', 'off'].includes(o.names[0]))) throw new Error('--relay only works with guard on and guard off');
  if ((o.undo || o.reason) && o.cmd !== 'accept') throw new Error('--undo and --reason only work with accept');
  if ((o.for || o.by || o.out) && o.cmd !== 'report') throw new Error('--for, --by and --out only work with report');
  if (o.policy && !['scan', 'report', 'check', 'guard', 'send', 'vet'].includes(o.cmd)) throw new Error('--policy only works with scan, report, check, guard, send and vet');
  if (o.name && o.cmd !== 'send') throw new Error('--name only works with send');
  if (o.soc2 && o.cmd !== 'report') throw new Error('--soc2 only works with report');
  if (o.policy && o.cmd === 'report' && o.names.length) throw new Error('--policy works on a new scan. For saved scans, give it to: seesby scan --json');
  if (o.advisories && !['scan', 'report'].includes(o.cmd)) throw new Error('--advisories only works with scan and report');
  if (o.undo && !o.names.length) throw new Error('--undo needs a rule, such as: accept --undo SL010 my-server');
  for (const k of ['min', 'failOn']) {
    if (k === 'failOn' && o[k] === 'never' && ['check', 'vet'].includes(o.cmd)) continue;
    if (o[k] && !SEVERITIES.includes(o[k])) throw new Error(`--${k === 'min' ? 'min' : 'fail-on'} must be one of ${SEVERITIES.join(', ')}`);
  }
  return o;
}

function runApprove(names) {
  const say = (s) => process.stdout.write(s + '\n');
  const r = approve(defaultStatePath(os.homedir()), names);
  if (!r) {
    say('Nothing to approve yet. Run a scan first.');
    return 0;
  }
  for (const n of r.unknown) say(`Nothing called "${cleanName(n)}" is waiting for approval.`);
  for (const { name, ids } of r.unclear) say(`"${cleanName(name)}" matches ${ids.length} items. Use one of these instead, in quotes:\n${ids.map((i) => `  ${cleanName(i, 400)}`).join('\n')}`);
  if (r.unknown.length || r.unclear.length) {
    say('Nothing was approved.');
    return 1;
  }
  if (!r.approved.length) say('Nothing is waiting for approval.');
  else say(`Approved ${r.approved.length}:\n${r.approved.map((a) => `  ${a.client} ${a.kind}:${cleanName(shortName(a.name), 200)} (${a.what})`).join('\n')}`);
  return 0;
}

function runAccept({ names: [id, ...names], undo, reason }) {
  const home = os.homedir();
  const file = defaultStatePath(home);
  const say = (s) => process.stdout.write(s + '\n');
  const fail = (s) => {
    say(s);
    return 1;
  };
  const line = (f) => `  ${f.rule} ${RULES[f.rule]?.title ?? ''}\n    ${cleanName(`${f.client}: ${f.item ? `${shortName(f.item.slice(f.item.indexOf(':') + 1))}, ` : ''}${tilde(f.source ?? '', home)}`, 400)}`;
  if (!id) {
    const all = listAccepted(file) ?? [];
    say(all.length ? `You accepted ${all.length}:\n${all.map((f) => `${line(f)}\n    ${cleanName(`${f.since}${f.reason ? `: ${f.reason}` : ''}`, 400)}`).join('\n')}` : 'You have not accepted any warnings.');
    return 0;
  }
  const rule = id.toUpperCase();
  if (!Object.hasOwn(RULES, rule)) return fail(`There is no rule "${cleanName(id)}". Start with the rule, such as: ${COMMAND} accept SL010 my-server`);
  if (needsApprove(rule)) return fail(`${rule} is about a change. Use ${COMMAND} approve for that.`);
  if (rule.startsWith('SL09')) return fail(`${rule} comes from your company's rules. Ask the people who keep them.`);
  if (!canAccept(rule)) return fail(`${rule} cannot be accepted: it would hide something that was not checked or can change without a trace.`);
  const r = accept(file, rule, names, { undo, reason, home });
  if (!r) return fail('Nothing to accept yet. Run a scan first.');
  for (const n of r.unknown) say(`${undo ? 'You have not accepted' : 'The last scan did not show'} ${rule}${n === null ? '' : ` for "${cleanName(n)}"`}.`);
  for (const { name, places } of r.unclear) say(`${rule} ${name === null ? 'was found' : `matches "${cleanName(name)}"`} in ${places.length} places. Name the ones you mean, by item or with one of these in quotes:\n${places.map((p) => `  ${cleanName(p, 400)}`).join('\n')}`);
  if (!r.done.length) return fail('Nothing was changed.');
  say(`${undo ? 'Shown again from the next scan' : 'Accepted'}: ${r.done.length}\n${r.done.map(line).join('\n')}`);
  return 0;
}

/** The rules named with --policy, or those this computer got from its team server. */
const policyFrom = (file) => (file ? rulesFromFile(file) : savedRules(os.homedir()))?.rules;

/** Answers Claude Code, or in a terminal shows how to turn it on. Exit code 2 blocks the tool. */
/** Keeps what the guard saw, for "seesby activity". */
function note(home, app, input, call, d, stdout) {
  // Cursor has events of its own for commands, reading and MCP: noted there, so once.
  if (!d && app === 'cursor' && /^preToolUse$/i.test(input.hook_event_name) && !['Write', 'Delete', 'Grep'].includes(input.tool_name)) return;
  const [, server, tool] = /^mcp__(.+?)__(.+)$/s.exec(call.tool_name) ?? [];
  const { command, file_path, path: file, url } = call.tool_input ?? {};
  // An app that cannot ask was told no.
  const result = !d ? 'allowed' : d.decision === 'ask' && /"(permission|permissionDecision)":"ask"/.test(stdout) ? 'asked' : 'stopped';
  noteCall(home, { client: app, server: input.mcp_server_name ?? server, tool: tool ?? call.tool_name, result, reason: d?.reason, what: command ?? file_path ?? file ?? url });
}

/** Started by an AI app: relay --name <server> -- <command...>. In a terminal: relay, or relay approve <server>. */
async function relayCommand(args) {
  const home = os.homedir();
  const say = (s) => process.stdout.write(s + '\n');
  const [first, name, ...more] = args;
  if (!args.length) {
    say(relayText(home));
    return 0;
  }
  if (first === '--name' && name && more[0] === '--' && more[1]) return runRelay({ name, command: more[1], args: more.slice(2), onCall: (call) => noteCall(home, call) });
  if (first === 'approve' && name && !name.startsWith('-')) {
    const done = approveRelay(home, name, more);
    if (!done) say(`The relay has not seen a server called ${cleanName(name)}. See: ${COMMAND} relay`);
    else if (done.unknown.length) say(`Nothing is waiting under: ${done.unknown.map((n) => cleanName(n)).join(', ')}. Nothing was approved. See: ${COMMAND} relay`);
    else say(done.approved.length ? `Approved for ${cleanName(name)}: ${done.approved.map((n) => cleanName(n)).join(', ')}.\nRestart the AI app, or reload its MCP servers, to see them.` : `Nothing is waiting for ${cleanName(name)}.`);
    return done && !done.unknown.length ? 0 : 1;
  }
  process.stderr.write(`Use: ${COMMAND} relay, or ${COMMAND} relay approve <server> [tool...]\n`);
  return 1;
}

function runActivity(o) {
  const list = readRecord(os.homedir());
  process.stdout.write((o.json ? recordJson(list) : recordText(list)) + '\n');
  return 0;
}

/** All of stdin. Asking for process.stdin.isTTY makes a pipe non-blocking, and then fs.readFileSync(0) fails with EAGAIN when the app is still writing. */
async function readStdin() {
  const parts = [];
  for await (const part of process.stdin) parts.push(part);
  return Buffer.concat(parts).toString('utf8');
}

async function runGuard(o) {
  const say = (s) => process.stdout.write(s + '\n');
  const home = os.homedir();
  const [what, ...rest] = o.names;
  if (what === 'log' && !rest.length) {
    say(stopsText(readStops(home)));
    return 0;
  }
  if (what === 'try' && rest.length) {
    const d = judge({ tool_name: 'Bash', cwd: process.cwd(), tool_input: { command: rest.join(' ') } }, { policy: policyFrom(o.policy) });
    say(d ? `${d.decision === 'deny' ? 'It would stop this' : 'It would have Claude Code ask you'}: ${d.reason.replace(/^Seesby: /, '')}` : 'It has nothing against this. Claude Code\'s own rules decide.');
    return 0;
  }
  if (what === 'connectors' && !rest.length) {
    say(yesText(home));
    return 0;
  }
  if (what === 'forget' && rest.length) {
    const name = rest.join(' ');
    const n = forget(home, name);
    say(n ? `Forgotten. The guard asks about ${cleanName(name, 200)} the next time.` : `The guard does not remember ${cleanName(name, 200)}. See: ${COMMAND} guard connectors`);
    return n ? 0 : 2;
  }
  if (['on', 'off'].includes(what) && !rest.length) return runSwitch({ on: what === 'on', agents: o.agents, relay: o.relay, write: o.write, command: COMMAND });
  if (what) {
    process.stderr.write(`Use: ${COMMAND} guard, guard on, guard off, guard log, guard try "<command>", guard connectors, or guard forget <name>\n`);
    return 2;
  }
  if (process.stdin.isTTY) {
    process.stdout.write(`seesby guard stops your AI agents from using an MCP server you have not approved, from\nreading your keys and passwords, and from running commands that delete your home\nfolder or run hidden code.\n\n1. npm install -g seesby\n2. seesby scan              (what is there now counts as approved)\n3. seesby guard on          (shows what it would add for Claude Code, Codex and Cursor)\n4. seesby guard on --write\n\nOr add this to ~/.claude/settings.json yourself:\n\n${JSON.stringify(setup(), null, 2)}\n`);
    return 0;
  }
  try {
    const input = JSON.parse(await readStdin());
    if (input?.hook_event_name === 'PostToolUse') {
      try {
        noteRan(home, input);
      } catch { /* the tool has already run, and the user is asked again next time */ }
      return 0;
    }
    const app = appOf(input, o.agents[0]);
    const cursor = app === 'cursor';
    const went = new Set();
    const d = judgeFor(app, input, { policy: policyFrom(o.policy), projectDir: process.env.CLAUDE_PROJECT_DIR, folders: cursor ? foldersOf(home, input) : [], went });
    if (cursor && d?.decision !== 'deny') noteFolders(home, input, [...went]);
    const call = forLog(app, input);
    if (d) noteStop(home, call, d);
    const { stdout, code } = answerFor(app, input, d);
    note(home, app, input, call, d, stdout);
    process.stdout.write(stdout);
    return code;
  } catch (e) {
    const known = e instanceof GuardError || e instanceof StateError || e instanceof PolicyError;
    process.stderr.write(`Seesby could not check this tool, so it was blocked. ${known ? e.message : `Something went wrong: ${cleanName(e.message, 300)}`}\n`);
    return 2;
  }
}

/** What the scan may do on the network. Says what is sent before it is sent. */
const online = (o) => ({
  live: o.live, liveNet: o.liveNet, advisories: o.advisories,
  onAsk: (p) => process.stderr.write(`Asking osv.dev about ${p.length} ${p.length === 1 ? 'package' : 'packages'}: ${p.map((x) => cleanName(`${x.name}${x.version ? `@${x.version}` : ''}`, 200)).join(', ')}\n`),
});

async function runReport(o) {
  const out = o.out ?? 'seesby-report.html';
  try {
    const names = computerNames(o.names);
    const scans = o.names.map((f, i) => {
      let buf;
      try {
        buf = fs.readFileSync(f);
      } catch {
        throw new ReportError(`Cannot read ${cleanName(f, 400)}.`);
      }
      return readScan(decode(buf), names[i]);
    });
    if (!scans.length) {
      const opts = { projects: o.projects, allProjects: !o.onlyCwd, saveState: false, policy: policyFrom(o.policy), ...online(o) };
      scans.push(readScan(toJson(opts.live || opts.advisories ? await scanOnline(opts) : scan(opts)), 'This computer'));
    }
    // Only a report made earlier is replaced, never another file.
    if (fs.existsSync(out) && !(fs.statSync(out).isFile() && [MARK, OLD_MARK].some((m) => fs.readFileSync(out, 'utf8').slice(0, 200).includes(m)))) throw new ReportError(`${cleanName(out, 400)} exists and is not a Seesby report. Choose another name with --out.`);
    fs.writeFileSync(out, reportHtml(scans, { forWhom: o.for, by: o.by, soc2: o.soc2 }), { mode: 0o600 });
    process.stdout.write(`Wrote ${cleanName(out, 400)} from ${scans.length} ${scans.length === 1 ? 'scan' : 'scans'}. Open it in a browser. To get a PDF, print it.\n`);
    return 0;
  } catch (e) {
    if (!(e instanceof ReportError) && !e.code) throw e;
    process.stderr.write(e.message + '\n');
    return 1;
  }
}

/** Damaged rules are replaced by what the server gives, so they count as none here. */
function attemptRules(home) {
  try {
    return savedRules(home);
  } catch {
    return null;
  }
}

async function runSend(o) {
  const say = (s) => process.stdout.write(s + '\n');
  if (o.names.length !== 1) {
    say(`Name the server, such as: SEESBY_KEY=... ${COMMAND} send https://seesby.example.com`);
    return 1;
  }
  const url = serverUrl(o.names[0]);
  const key = process.env.SEESBY_KEY?.trim();
  if (!key || /\s/.test(key)) {
    say('Put the sending key in SEESBY_KEY. The server showed it when it first started.');
    return 1;
  }
  const home = os.homedir();
  const given = await fetchRules({ url, key });
  if (given) openRules(given, `The rules from ${url.host}`); // a mistake in them must not replace good ones
  const had = fs.existsSync(teamRulesPath(home)) ? attemptRules(home) : null;
  keepRules(home, given, url.host);
  const now = savedRules(home);
  if (now?.id !== had?.id) say(now ? `Got your company's rules from ${url.host}. scan, report and guard on this computer use them from now on.` : `${url.host} has no rules any more, so the ones it gave were removed.`);
  const used = o.policy ? rulesFromFile(o.policy) : now;
  const result = scan({ projects: o.projects, allProjects: !o.onlyCwd, saveState: false, policy: used?.rules });
  const name = o.name ?? os.hostname();
  const stops = stopsToSend(home);
  await sendScan({ url, key, name, stops, id: computerId(path.join(home, '.seesby', 'computer.json')), rules: used?.id, scan: JSON.parse(toJson(result)) });
  say(`Sent the scan of "${cleanName(name, 100)}" to ${url.host}: ${result.items.length} things agents can load, ${result.findings.length} findings. To read what is sent: ${COMMAND} scan --json --no-save`);
  if (stops.list.length) say(`Also sent: what the guard stopped or asked about in the last ${STOP_DAYS} days (${stops.list.length}), with the reason. The commands themselves stay on this computer. To see them: ${COMMAND} activity`);
  return 0;
}

function runCheck(o) {
  const failOn = o.failOn ?? 'high';
  try {
    const r = check({ base: o.base, policy: o.policy ? policyFrom(o.policy) : undefined }); // else the repository's own
    const color = !o.noColor && process.stdout.isTTY && !process.env.NO_COLOR;
    process.stdout.write((o.sarif ? checkSarif(r, { minSeverity: o.min }) : o.json ? checkJson(r, failOn) : checkText(r, { failOn, color, minSeverity: o.min, width: Math.min(110, Math.max(60, process.stdout.columns || 100)) })) + '\n');
    return blocking(r, failOn).length ? 2 : 0;
  } catch (e) {
    if (!(e instanceof CheckError)) throw e;
    process.stderr.write(e.message + '\n');
    return 1;
  }
}

async function runVet(o) {
  const r = await vet(o.names, {
    policy: policyFrom(o.policy),
    onAsk: (name, who) => process.stderr.write(`Asking ${who.join(' and ')} about ${cleanName(name, 200)}\n`),
  });
  const color = !o.noColor && process.stdout.isTTY && !process.env.NO_COLOR;
  process.stdout.write((o.json ? vetJson(r, o.failOn) : vetText(r, { color, minSeverity: o.min, width: Math.min(110, Math.max(60, process.stdout.columns || 100)) })) + '\n');
  return vetBlocks(r, o.failOn) ? 2 : 0;
}

async function main() {
  // What comes after the name belongs to the server, not to Seesby.
  if (process.argv[2] === 'relay' && !['-h', '--help'].includes(process.argv[3])) return relayCommand(process.argv.slice(3));
  let o;
  try {
    o = parseArgs(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(e.message + '\n\n' + HELP);
    return process.argv.includes('guard') ? 2 : 1; // for Claude Code, 1 would let the tool run
  }
  if (o.version) {
    process.stdout.write(VERSION + '\n');
    return 0;
  }
  if (o.help || !o.cmd) {
    process.stdout.write(HELP);
    return o.cmd || o.help ? 0 : 1;
  }
  if (o.cmd === 'rules') {
    for (const [id, r] of Object.entries(RULES)) process.stdout.write(`${id}  ${r.severity.padEnd(8)} ${r.owasp}  ${r.title}\n`);
    return 0;
  }
  if (o.cmd === 'approve') return runApprove(o.names);
  if (o.cmd === 'accept') return runAccept(o);
  if (o.cmd === 'catalog') return runCatalog({ names: o.names, file: o.catalog, agents: o.agents, about: o.about, write: o.write, command: COMMAND });
  if (o.cmd === 'fix') return runFix({ ...o, command: COMMAND });
  if (o.cmd === 'setup') return runSetup({ agents: o.agents, write: o.write, command: COMMAND });
  if (o.cmd === 'report') return runReport(o);
  if (o.cmd === 'check') return runCheck(o);
  if (o.cmd === 'guard') return runGuard(o);
  if (o.cmd === 'activity') return runActivity(o);
  if (o.cmd === 'send') return runSend(o);
  if (o.cmd === 'vet') return runVet(o);
  if (o.cmd !== 'scan') {
    process.stderr.write(`Unknown command: ${o.cmd}\n\n${HELP}`);
    return 1;
  }

  const opts = { projects: o.projects, allProjects: !o.onlyCwd, saveState: !o.noSave, policy: policyFrom(o.policy), ...online(o) };
  if (o.live) opts.onStart = (s) => process.stderr.write(`Checking ${s.length} MCP ${s.length === 1 ? 'server' : 'servers'} live...\n`);
  const result = o.live || o.advisories ? await scanOnline(opts) : scan(opts);
  if (o.sarif) process.stdout.write(scanSarif(result, { minSeverity: o.min }) + '\n');
  else if (o.json) process.stdout.write(toJson(result) + '\n');
  else {
    const color = !o.noColor && process.stdout.isTTY && !process.env.NO_COLOR;
    process.stdout.write(toText(result, { color, minSeverity: o.min, verbose: o.verbose, command: COMMAND, width: Math.min(110, Math.max(60, process.stdout.columns || 100)) }) + '\n');
  }
  if (o.failOn) {
    const limit = SEVERITIES.indexOf(o.failOn);
    if (result.findings.some((f) => SEVERITIES.indexOf(f.severity) <= limit && f.rule !== 'SL032')) return 2;
  }
  return 0;
}

try {
  process.exitCode = await main();
} catch (e) {
  // A file that cannot be read or written says so itself.
  if (![StateError, PolicyError, SetupError, SwitchError, SendError, VetError, UnpackError].some((k) => e instanceof k) && !(e.code && e.syscall)) throw e;
  process.stderr.write(e.message + '\n');
  process.exitCode = 1;
}
