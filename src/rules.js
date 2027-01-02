// Risk rules. Each rule has a stable ID, a severity, a plain-English fix and
// the OWASP Top 10 for Agentic Applications (2026) item it maps to.
// Findings never contain secret values: only where a secret was found.
import { commandPackages } from './advisories.js';
import { QUIET, findKeys, hideKeys, keyList } from './keys.js';
import { PIPE_TO_SHELL, checkText, checkToolParts } from './text.js';
import { checkServerCode } from './server-code.js';
import { cleanName } from './util.js';

export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];

export const RULES = {
  SL001: { severity: 'critical', owasp: 'ASI03', title: 'Agent permission checks are switched off' },
  SL002: { severity: 'medium', owasp: 'ASI09', title: 'Warning for dangerous mode is suppressed' },
  SL003: { severity: 'high', owasp: 'ASI02', title: 'Allow rule lets the agent run any shell command' },
  SL004: { severity: 'medium', owasp: 'ASI04', title: 'Settings from any repository are trusted automatically' },
  SL005: { severity: 'high', owasp: 'ASI05', title: 'Agent runs without a sandbox' },
  SL006: { severity: 'medium', owasp: 'ASI02', title: 'Allow rule lets the agent run any code without asking' },
  SL007: { severity: 'high', owasp: 'ASI03', title: 'Agent traffic is redirected in an unsafe way' },
  SL008: { severity: 'low', owasp: 'ASI03', title: 'Agent traffic goes through another address' },
  SL009: { severity: 'medium', owasp: 'ASI02', title: 'MCP server can use its tools without asking' },
  SL010: { severity: 'medium', owasp: 'ASI04', title: 'MCP server package is not pinned to a version' },
  SL011: { severity: 'high', owasp: 'ASI04', title: 'Remote MCP server uses plain HTTP' },
  SL012: { severity: 'high', owasp: 'ASI03', title: 'Secret written directly into agent config' },
  SL013: { severity: 'high', owasp: 'ASI05', title: 'Downloads and runs a script from the internet' },
  SL014: { severity: 'high', owasp: 'ASI05', title: 'Container gets host-level access' },
  SL015: { severity: 'low', owasp: 'ASI04', title: 'MCP server comes from a repository file' },
  SL016: { severity: 'medium', owasp: 'ASI05', title: 'Agent sandbox is opened wide' },
  SL017: { severity: 'medium', owasp: 'ASI01', title: 'Agent can open any website without asking' },
  SL018: { severity: 'medium', owasp: 'ASI03', title: 'Agent is allowed to run without asking' },
  SL019: { severity: 'medium', owasp: 'ASI05', title: 'A setting makes other programs load extra code' },
  SL020: { severity: 'info', owasp: 'ASI05', title: 'Hook runs a command automatically' },
  SL021: { severity: 'high', owasp: 'ASI05', title: 'Hook downloads and runs code' },
  SL022: { severity: 'high', owasp: 'ASI05', title: 'Hook script runs or sends something risky' },
  SL023: { severity: 'medium', owasp: 'ASI05', title: 'Editor task starts by itself' },
  SL024: { severity: 'low', owasp: 'ASI04', title: 'Repository approves its own MCP servers' },
  SL030: { severity: 'medium', owasp: 'ASI04', title: 'Agent tool changed since you approved it' },
  SL031: { severity: 'low', owasp: 'ASI04', title: 'New agent tool, not approved yet' },
  SL032: { severity: 'info', owasp: 'ASI04', title: 'Agent tool removed' },
  SL033: { severity: 'low', owasp: 'ASI01', title: 'Instruction file is new or changed, not approved yet' },
  SL040: { severity: 'high', owasp: 'ASI01', title: 'Agent text or script runs or sends something risky' },
  SL041: { severity: 'low', owasp: 'ASI01', title: 'Agent text is worth a look' },
  SL043: { severity: 'info', owasp: 'ASI01', title: 'Installer command shown in documentation or help text' },
  SL042: { severity: 'high', owasp: 'ASI01', title: 'Hidden characters in text your agent reads' },
  SL044: { severity: 'medium', owasp: 'ASI02', title: 'MCP server has a tool that runs any command' },
  SL045: { severity: 'high', owasp: 'ASI03', title: 'Server runs commands for anyone on the network' },
  SL060: { severity: 'medium', owasp: 'ASI04', title: 'MCP server changed what a tool says or accepts' },
  SL061: { severity: 'low', owasp: 'ASI04', title: 'MCP server offers a new tool' },
  SL062: { severity: 'info', owasp: 'ASI04', title: 'MCP server dropped a tool' },
  SL063: { severity: 'high', owasp: 'ASI01', title: 'MCP tool text looks like a hidden instruction' },
  SL064: { severity: 'low', owasp: 'ASI01', title: 'MCP tool wording is worth a look' },
  SL065: { severity: 'info', owasp: 'ASI04', title: 'MCP server could not be checked live' },
  SL050: { severity: 'medium', owasp: 'ASI04', title: 'Agent config file could not be read' },
  SL070: { severity: 'medium', owasp: 'ASI01', title: 'One agent can read private data, read strangers\' text and send data out' },
  SL080: { severity: 'critical', owasp: 'ASI04', title: 'Agent runs a package known to be malicious' },
  SL081: { severity: 'high', owasp: 'ASI04', title: 'Agent runs a package with a serious known security hole' },
  SL082: { severity: 'medium', owasp: 'ASI04', title: 'Agent runs a package with a known security hole' },
  SL083: { severity: 'medium', owasp: 'ASI04', title: 'Package could not be looked up' },
  SL084: { severity: 'medium', owasp: 'ASI04', title: 'Some versions of this package were malicious' },
  SL090: { severity: 'high', owasp: 'ASI04', title: 'MCP server is not on your company\'s list' },
  SL091: { severity: 'high', owasp: 'ASI04', title: 'MCP server is blocked by your company' },
  SL101: { severity: 'medium', owasp: 'ASI04', title: 'Package is very new' },
  SL102: { severity: 'low', owasp: 'ASI04', title: 'This version came out in the last few days' },
  SL103: { severity: 'low', owasp: 'ASI04', title: 'Hardly anyone uses this package' },
  SL104: { severity: 'medium', owasp: 'ASI04', title: 'Its makers say not to use it any more' },
  SL105: { severity: 'high', owasp: 'ASI04', title: 'Name is almost the same as a well-known package' },
  SL106: { severity: 'medium', owasp: 'ASI04', title: 'Published in a different way than before' },
  SL107: { severity: 'medium', owasp: 'ASI05', title: 'Runs code as soon as it is installed' },
  SL108: { severity: 'medium', owasp: 'ASI05', title: 'Code is scrambled so that people cannot read it' },
  SL109: { severity: 'medium', owasp: 'ASI05', title: 'Its code holds a command that downloads and runs a script' },
  SL110: { severity: 'low', owasp: 'ASI04', title: 'Its code can report usage or errors to somebody' },
};

const FIXES = {
  SL001: 'Turn approvals back on (Claude Code: remove defaultMode "bypassPermissions"; Codex: use approval_policy "on-request" with sandbox "workspace-write"; Copilot: set defaultPermissionMode to "manual"; Cursor: set approvalMode to "allowlist"; other agents: remove the setting named above). Use bypass only inside a disposable container.',
  SL002: 'Remove skipDangerousModePermissionPrompt so the warning shows each time.',
  SL003: 'Replace the wildcard with specific commands, for example "npm test".',
  SL004: 'Claude Code: set enableAllProjectMcpServers to false. Gemini CLI: set security.folderTrust.enabled to true. VS Code: set security.workspace.trust.enabled to true. Then approve projects one by one.',
  SL005: 'Codex: use sandbox_mode "workspace-write" or "read-only". Cursor: use type "workspace_readwrite". Leave the sandbox off only if you are inside a disposable VM or container.',
  SL006: 'Allow the exact commands you need instead, for example "python3 build.py". These programs can run or fetch anything.',
  SL007: 'Remove the setting unless you added it. Whoever runs that address can read your prompts, code and API key.',
  SL008: 'Check that this is a gateway you or your company set up. It can read your prompts, code and API key.',
  SL009: 'Gemini CLI: remove "trust": true from this server. Other agents: list the exact tools instead. Then you see other tool calls before they run.',
  SL010: 'Pin an exact version, for example "pkg@1.4.2". Without one, each start may fetch new code.',
  SL011: 'Use an https:// URL for remote MCP servers.',
  SL012: 'Move the value into an environment variable or secret manager and reference it as ${VAR}. Rotate the exposed secret.',
  SL013: 'Install the tool from a pinned package or a checked-in script instead of piping a download into a shell.',
  SL014: 'Drop --privileged, host root mounts and docker.sock mounts from the server command.',
  SL015: 'Review project-scoped servers before approving them; anyone who can change the repo can change this file.',
  SL016: 'Allow only the addresses and folders the work needs. Commands in the sandbox run without asking.',
  SL017: 'List the sites the agent needs instead. Any page can hold instructions for it, and an address can carry your data out.',
  SL018: 'Claude Desktop: turn off "Allow bypass permissions mode" in its settings unless you use that mode. While it is on, a session can be switched to run every tool without asking.',
  SL019: 'Read the file or command it names. If you did not add the setting, remove it.',
  SL020: 'Check that you know what this hook does; it runs without asking.',
  SL021: 'Do not fetch and run remote code from hooks; vendor the script into the repo instead.',
  SL022: 'Read the script. If you did not write it, remove the hook.',
  SL023: 'Read the command. Remove "runOn" from the task if you did not add it. In the editor, choose "Tasks: Manage Automatic Tasks" and disallow them.',
  SL024: 'Remove enabledMcpjsonServers from the shared settings file, so that each person is asked once.',
  SL030: 'Review the change, then approve it. If you did not expect it, disable the tool and find out who changed it.',
  SL031: 'Approve it if you meant to add it.',
  SL032: 'No action needed if you removed it on purpose.',
  SL033: 'Approve it if the edit is yours. Agents follow this file without asking.',
  SL040: 'Read the file. If you did not write it, remove it or disable the skill, server or extension that uses it.',
  SL043: 'Inspect the downloaded script before running it. A command in an example can still be copied or followed by an agent.',
  SL042: 'Remove the hidden characters, or the whole file if you did not write it. Your agent can read them; you cannot.',
  SL041: 'Read the line in context. Defensive skills often quote these phrases.',
  SL044: 'Use it only if your agent needs this. Do not let the tool run without asking, or start the server in a container.',
  SL045: 'Do not start it on a computer you care about. Have it listen on 127.0.0.1 only and add a login.',
  SL060: 'Read the new tool text before you use the server again. If the change is unexpected, disable the server and ask its maintainer.',
  SL061: 'Check that you want your agent to have this tool.',
  SL062: 'No action needed unless you rely on it.',
  SL063: 'Disable this server and read the tool text yourself before using it again.',
  SL064: 'Read the tool text in context. It is often harmless.',
  SL065: 'Its config was still checked. Review its tools inside your agent.',
  SL070: 'Take one of the three away: turn off a server you do not need here, or use its read-only mode. If you need them all, do not let sending tools run without asking.',
  SL080: 'Remove it now. If it ran on this computer, change every password, key and token the agent or this account could reach. Read the entry on osv.dev for what it did.',
  SL081: 'Move to a version with the fix and pin it. If there is none, turn the server or hook off.',
  SL082: 'Move to a version with the fix and pin it. If there is none, read the entry on osv.dev and decide if it matters here.',
  SL083: 'Check your connection and scan again.',
  SL084: 'Pin a version that is not on the list. Without a fixed version Seesby cannot tell which one ran here.',
  SL090: 'Turn it off, or ask the people who keep the list to add it.',
  SL091: 'Remove this server.',
  SL101: 'Check who made it, and that the project it links to is real. Most bad packages are found within weeks.',
  SL102: 'Wait a few days, or use the older version. A stolen account is usually noticed within days.',
  SL103: 'Few people would have noticed a problem. Read its code, or find one that more people use.',
  SL104: 'Use what they suggest instead.',
  SL105: 'Check that you typed the name you meant. Copy it from the project\'s own page.',
  SL106: 'Look on the project\'s own page for this version. If it is not mentioned there, a stolen account may have published it.',
  SL107: 'Read that script first. With npm you can add --ignore-scripts to skip it, if the package still works without it.',
  SL108: 'Honest packages rarely hide their code. Do not install it unless you trust who made it.',
  SL109: 'Read that line. It may be a help text, or it may really run.',
  SL110: 'Its own page should say what it sends and how to turn it off. If it does not, ask its makers before you use it with private work.',
  SL050: 'Fix the syntax error, then scan again. Tools declared in this file are missing from the report.',
};

export function finding(ruleId, ctx, detail) {
  const r = RULES[ruleId];
  return {
    rule: ruleId,
    severity: r.severity,
    owasp: r.owasp,
    title: r.title,
    detail,
    fix: FIXES[ruleId],
    client: ctx.client,
    scope: ctx.scope,
    project: ctx.project ?? null,
    source: ctx.source ?? null,
    item: ctx.kind ? `${ctx.kind}:${ctx.name}` : null,
  };
}

// ---------- settings rules ----------

export function checkSettings(s) {
  const out = [];
  const d = s.data ?? {};
  if (s.client === 'claude-code') {
    const perms = d.permissions ?? {};
    if (perms.defaultMode === 'bypassPermissions' || d.defaultMode === 'bypassPermissions') {
      out.push(finding('SL001', s, 'defaultMode is "bypassPermissions": every tool call runs without asking.'));
    }
    if (d.skipDangerousModePermissionPrompt === true) {
      out.push(finding('SL002', s, 'skipDangerousModePermissionPrompt is true.'));
    }
    for (const rule of Array.isArray(perms.allow) ? perms.allow : []) {
      if (isBroadShellRule(rule)) out.push(finding('SL003', s, `Allow rule "${rule}".`));
    }
    const anyCode = (Array.isArray(perms.allow) ? perms.allow : []).filter((r) => typeof r === 'string' && isAnyCodeRule(r));
    if (anyCode.length) out.push(anyCodeFinding(s, anyCode));
    for (const [k, v] of Object.entries(d.env && typeof d.env === 'object' ? d.env : {})) {
      if (typeof v !== 'string' || isReference(v)) continue;
      if (/^ANTHROPIC_(\w+_)?BASE_URL$/.test(k)) out.push(...checkEndpoint(s, `env.${k}`, v));
      else if (isSecretEntry(k, v) && !/^(~|\/|[A-Za-z]:\\|https?:)/.test(v)) out.push(finding('SL012', s, `env.${k} holds a literal value that looks like a secret.`));
    }
    out.push(...loadsCode(s, d.env, 'env.'));
    const own = Array.isArray(d.enabledMcpjsonServers) ? d.enabledMcpjsonServers.filter((n) => typeof n === 'string') : [];
    if (s.scope === 'project' && own.length) out.push(finding('SL024', s, `enabledMcpjsonServers has ${own.slice(0, 6).map((n) => `"${cleanName(n, 80)}"`).join(', ')}${own.length > 6 ? ` and ${own.length - 6} more` : ''}. Whoever trusts this folder is not asked about them.`));
    if (d.enableAllProjectMcpServers === true) {
      out.push(finding('SL004', s, 'enableAllProjectMcpServers is true.'));
    }
  }
  if (s.client === 'codex') {
    const check = (label, approval, sandbox) => {
      if (approval === 'never' && sandbox === 'danger-full-access') {
        out.push(finding('SL001', s, `${label}approval_policy "never" with sandbox_mode "danger-full-access": commands run with full access and no approval.`));
      } else if (sandbox === 'danger-full-access') {
        out.push(finding('SL005', s, `${label}sandbox_mode is "danger-full-access".`));
      }
    };
    check('', d.approval_policy, d.sandbox_mode);
    for (const [name, url] of Object.entries(d.endpoints ?? {})) {
      out.push(...checkEndpoint(s, name, url).filter((f) => f.rule === 'SL007')); // other providers are normal in Codex
    }
    for (const [name, p] of Object.entries(d.profiles ?? {})) check(`Profile "${name}": `, p.approval_policy, p.sandbox_mode);
  }
  if (s.client === 'gemini') {
    for (const a of (d.allow ?? []).filter((x) => x.any)) out.push(finding('SL003', s, `Allow rule "${a.rule}".`));
    const anyCode = (d.allow ?? []).filter((x) => x.prefix && ANY_CODE.test(x.prefix)).map((x) => x.rule);
    if (anyCode.length) out.push(anyCodeFinding(s, anyCode));
    if (d.trustOff) out.push(finding('SL004', s, 'security.folderTrust.enabled is false: settings, hooks and MCP servers from any folder load without asking.'));
    for (const [name, url] of Object.entries(d.endpoints ?? {})) out.push(...checkEndpoint(s, name, url));
  }
  if (s.client === 'copilot') {
    if (d.mode === 'allow-all') out.push(finding('SL001', s, 'defaultPermissionMode is "allow-all": every tool call runs without asking.'));
    const anyCode = (d.commands ?? []).filter((c) => c.endsWith(':*') && ANY_CODE.test(c.slice(0, -2)));
    if (anyCode.length) out.push(anyCodeFinding(s, anyCode));
    for (const [name, url] of Object.entries(d.endpoints ?? {})) {
      out.push(...checkEndpoint(s, name, url).filter((f) => f.rule === 'SL007')); // other providers are normal here
    }
    for (const name of d.keys ?? []) out.push(finding('SL012', s, `Provider "${name}" holds its key as plain text. Use apiKeyCommand instead.`));
  }
  if (s.client === 'cursor') {
    if (d.mode === 'unrestricted') out.push(finding('SL001', s, 'approvalMode is "unrestricted": every tool call runs without asking.'));
    if (d.sandbox === 'insecure_none') out.push(finding('SL005', s, 'type is "insecure_none".'));
    for (const c of (d.terminal ?? []).filter((x) => /^\s*\*+(\s*:\s*\*+)?\s*$/.test(x))) out.push(finding('SL003', s, `Allow rule "${c}".`));
    const anyCode = (d.terminal ?? []).filter((c) => ANY_CODE.test(withoutRunFlag(c.trim().replace(/\s*:?\s*\*+$/, ''))));
    if (anyCode.length) out.push(anyCodeFinding(s, anyCode));
    if ((d.mcp ?? []).some((m) => /^\*+:\*+$/.test(m.trim()))) out.push(finding('SL009', s, 'The allowlist has "*:*": every tool of every server runs without asking.'));
    if (d.openNet) out.push(finding('SL016', s, `${d.openNet}: commands can send data to any public address.`));
    if (d.wide?.length) out.push(finding('SL016', s, `additionalReadwritePaths has ${d.wide.map((p) => `"${p}"`).join(', ')}: commands can change your whole home folder.`));
  }
  if (s.client === 'claude-desktop') {
    if (d.bypass) out.push(finding('SL018', s, '"Allow bypass permissions mode" is on. It does nothing until a session uses that mode.'));
    if (d.wide.length) out.push(finding('SL016', s, `localAgentModeTrustedFolders has ${d.wide.map((f) => `"${f}"`).join(', ')}, which holds your whole home folder.`));
  }
  if (s.client === 'windsurf') {
    if (['dangerous', 'bypass'].includes(d.mode)) out.push(finding('SL001', s, `permission_mode is "${d.mode}": every tool call runs without asking.`));
    if (d.remote) out.push(finding('SL001', s, 'local_tools_bypass_permissions is true: Devin sessions in the cloud run commands on this computer without asking.'));
    const shell = d.allow.filter((r) => /^exec\b/i.test(r)).map((rule) => ({ rule, command: rule.replace(/^exec\s*\(?|\)$/gi, '').replace(/[\s:]*\*+$/, '').trim() }));
    for (const { rule } of shell.filter((r) => !r.command)) out.push(finding('SL003', s, `Allow rule "${rule}".`));
    const anyCode = shell.filter((r) => ANY_CODE.test(withoutRunFlag(r.command))).map((r) => r.rule);
    if (anyCode.length) out.push(anyCodeFinding(s, anyCode));
    const tools = d.allow.find((r) => /^mcp__\*+(__\*+)?$/.test(r));
    if (tools) out.push(finding('SL009', s, `Allow rule "${tools}": every tool of every server runs without asking.`));
    const site = d.allow.find((r) => /^fetch(\(\s*(\*+|(https?|\*):\/\/\*+(\/\**)?)?\s*\))?$/i.test(r));
    if (site) out.push(finding('SL017', s, `Allow rule "${site}".`));
    if (d.wide.length) out.push(finding('SL016', s, `Allow rule ${d.wide.map((r) => `"${r}"`).join(', ')}: the agent can change your whole home folder.`));
  }
  if (['antigravity', 'kiro', 'opencode'].includes(s.client)) out.push(...checkVerdict(s, d));
  if (s.client === 'vscode') {
    const everything = d.approveAll ? 'chat.tools.global.autoApprove is true'
      : ['autoApprove', 'autopilot'].includes(d.level) ? `chat.permissions.default is "${d.level}"`
        : ['allowAll', 'autoApprove'].includes(d.approvals) ? `chat.defaultConfiguration sets approvals to "${d.approvals}"` : null;
    if (everything) out.push(finding('SL001', s, `${everything}: every tool call runs without asking.`));
    if (d.trustOff) out.push(finding('SL004', s, 'security.workspace.trust.enabled is false: settings, hooks and MCP servers from any folder load without asking.'));
    const rules = d.terminal.map((rule) => ({ rule, reach: terminalReach(rule) }));
    for (const { rule } of rules.filter((r) => r.reach === 'all')) out.push(finding('SL003', s, `Allow rule "${rule}".`));
    const anyCode = rules.filter((r) => r.reach === 'code').map((r) => r.rule);
    if (anyCode.length) out.push(anyCodeFinding(s, anyCode));
    const site = d.urls.find((u) => /^(\*|(https?|\*):\/\/\**)(\/\**)?$/.test(u));
    if (site) out.push(finding('SL017', s, `chat.tools.urls.autoApprove allows "${site}".`));
    if (d.wide.length) out.push(finding('SL016', s, `readwritePaths has ${d.wide.map((p) => `"${p}"`).join(', ')}: commands can change your whole home folder.`));
    for (const [name, url] of Object.entries(d.endpoints)) out.push(...checkEndpoint(s, name, url));
  }
  return out;
}

/** Agents whose collector works out what the rules add up to. See collectors/allow.js. */
function checkVerdict(s, d) {
  const quoted = (rules) => rules.map((r) => `"${r}"`).join(', ');
  const anyCode = d.programs.filter((r) => ANY_CODE.test(withoutRunFlag(r.program))).map((r) => r.rule);
  return [
    ...d.all.map((how) => finding('SL001', s, `${how}: every tool call runs without asking.`)),
    ...d.shell.map((rule) => finding('SL003', s, `Allow rule "${rule}".`)),
    ...(anyCode.length ? [anyCodeFinding(s, anyCode)] : []),
    ...d.tools.map((what) => finding('SL009', s, `${what} runs without asking.`)),
    ...(d.openNet ? [finding('SL016', s, `${d.openNet}: commands can send data to any public address.`)] : []),
    ...(d.wide.length ? [finding('SL016', s, `Allow rule ${quoted(d.wide)}: the agent can change your whole home folder.`)] : []),
    ...d.sites.map((rule) => finding('SL017', s, `Allow rule "${rule}".`)),
    ...d.secrets.filter(([, v]) => v.length >= 8 && !isReference(v)).map(([name]) => finding('SL012', s, `Server "${name}" has its OAuth client secret written as plain text.`)),
  ];
}

/** What a VS Code terminal rule lets through: 'all', 'code' (a program that runs anything) or null. */
function terminalReach(rule) {
  const re = rule.match(/^\/(.+)\/([a-z]*)$/s);
  if (!re) return ANY_CODE.test(withoutRunFlag(rule)) ? 'code' : null;
  if (re[1].length > 500) return null;
  try {
    // Short samples: a pattern made to be slow has nothing to work on.
    const allows = (sample) => new RegExp(re[1], re[2].replace(/[gy]/g, '')).test(sample);
    if (['zq9 w', 'rm -rf x', 'sh x'].every(allows)) return 'all';
    return ['sudo', 'bash', 'sh', 'python', 'python3', 'node', 'npx', 'uvx', 'curl', 'wget', 'ssh', 'docker', 'pwsh'].some((p) => allows(`${p} zq9`)) ? 'code' : null;
  } catch {
    return null; // not a valid pattern, so VS Code cannot use it either
  }
}

const anyCodeFinding = (s, rules) => finding('SL006', s, `Allow ${rules.length === 1 ? 'rule' : 'rules'} ${rules.slice(0, 6).map((r) => `"${r}"`).join(', ')}${rules.length > 6 ? ` and ${rules.length - 6} more` : ''}.`);

// Programs that run or fetch whatever they are given, allowed with any arguments.
const ANY_CODE = /^(sudo|su|env|xargs|eval|exec|(ba|z|da|fi)?sh|python[\d.]*|node|deno|bun|bunx|npx|uvx|pipx|perl|ruby|php|osascript|pwsh|powershell|curl|wget|nc|ncat|ssh|docker|cmd)$/;
const withoutRunFlag = (c) => c.trim().replace(/\s+(-c|-[il]+c|-e|--eval|-y|--yes|-command|\/c)$/i, '');
/** "Bash(python3 -c:*)", "Bash(/bin/bash *)": a program that runs anything, with any arguments. */
function isAnyCodeRule(rule) {
  const m = rule.trim().match(/^(?:Bash|PowerShell)\(\s*([^*]+?)\s*:?\*+\s*\)$/);
  if (!m) return false;
  const [program, ...rest] = withoutRunFlag(m[1]).replace(/^sudo\s+(?=\S)/, '').split(/\s+/);
  return !rest.length && ANY_CODE.test(baseName(program));
}

// Settings that name code to load, whatever the value, and options that do.
const LOADERS = /^(CLAUDE_ENV_FILE|CLAUDE_CODE_SHELL_PREFIX|BASH_ENV|ZDOTDIR|LD_PRELOAD|LD_AUDIT|DYLD_INSERT_LIBRARIES|GIT_PROXY_COMMAND|PYTHONSTARTUP)$/;
const LOAD_OPTIONS = [
  [/^NODE_OPTIONS$/, /(^|\s)["']?(-r|--require|--import|--loader|--experimental-loader)(?![\w-])/],
  [/^(JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|JDK_JAVA_OPTIONS)$/, /-(javaagent|agentpath|agentlib):/],
  [/^RUBYOPT$/, /(^|\s)-?r\S/],
  [/^PERL5OPT$/, /(^|\s)-?([Mm](?!(utf8|strict|warnings)\b)|d)\S/],
  [/^GIT_EXTERNAL_DIFF$/, /[^\w-]/], // not the plain name of an installed program
  [/^GIT_CONFIG_PARAMETERS$/, /core\.(fsmonitor|sshcommand|hookspath|pager|editor)|alias\.|credential\..*helper|filter\./i],
  [/^GIT_SSH_COMMAND$/, /\b(ProxyCommand|LocalCommand)\b/i],
  [/^GIT_SSH(_COMMAND)?$/, /^(?!\s*["']?(\/usr\/bin\/)?ssh(\s|["']|$))/],
  [/^GIT_CONFIG_KEY_\d+$/, /^(core\.(fsmonitor|sshcommand|hookspath|pager|editor)|alias\.|credential\..*helper|filter\.)/i],
];

/** Environment settings that make the programs an agent starts run code of someone's choice. */
function loadsCode(about, env, label) {
  if (!env || typeof env !== 'object') return [];
  return Object.entries(env).filter(([k, v]) => typeof v === 'string' && v.trim() && (LOADERS.test(k) || LOAD_OPTIONS.some(([name, value]) => name.test(k) && value.test(v))))
    .map(([k, v]) => finding('SL019', about, `${label}${k} is "${truncate(cleanName(redact(v), 200), 100)}".`));
}

/** Where the agent sends its prompts. Only the host is reported: URLs can hold keys. */
function checkEndpoint(s, name, value) {
  let u;
  try {
    u = new URL(value);
  } catch {
    return [];
  }
  if (isLocalHost(u.hostname) || /(^|\.)(anthropic|openai|githubcopilot)\.com$|(^|[.-])(generativelanguage|aiplatform)\.googleapis\.com$/.test(u.hostname) && u.protocol === 'https:') return [];
  if (u.protocol === 'http:') return [finding('SL007', s, `${name} sends agent traffic to ${u.hostname} without encryption.`)];
  if (s.scope === 'project') return [finding('SL007', s, `A repository file sets ${name}, which sends agent traffic to ${u.hostname}.`)];
  return [finding('SL008', s, `${name} sends agent traffic to ${u.hostname}.`)];
}

function isBroadShellRule(rule) {
  if (typeof rule !== 'string') return false;
  const r = rule.trim();
  return r === '*' || r === 'Bash' || r === 'PowerShell' || /^(Bash|PowerShell)\(\s*(\*|:\*|\*:\*)?\s*\)$/.test(r);
}

// ---------- item rules ----------

const RUNNERS = {
  npx: 'npm', bunx: 'npm', 'pnpx': 'npm', uvx: 'pypi', pipx: 'pypi',
};
export const SECRET_KEY = /((^|[_-])pass($|[_-])|[_-]pwd$|token|secret|passw(or)?d|api[_-]?key|access[_-]?key|private[_-]?key|auth|credential|bearer|cookie|session)/i;
// Looser than the shapes in key-rules.js, for settings and for hiding.
const SECRET_VALUE = [
  /\bsk-[A-Za-z0-9_-]{20,}/, // OpenAI / Anthropic style
  /\bsk-ant-[A-Za-z0-9_-]{20,}/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\bgithub_pat_[A-Za-z0-9_]{40,}/,
  /\bglpat-[A-Za-z0-9_-]{20,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
  /\bnpm_[A-Za-z0-9]{36}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

function isReference(v) {
  // What is left after "Bearer ${TOKEN}" or "${TOKEN:-}" is filled in must be short.
  const rest = v.replace(/\$\{(?:env:|input:|user_config\.)?[A-Za-z_][\w-]*(:-([^}]*))?\}|\$[A-Za-z_]\w*/g, (m, a, b) => b ?? '').replace(/^(Bearer|Basic|token)\s*/i, '');
  if (rest !== v && rest.length < 8) return true;
  return /^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$/.test(v) || /^\$\{(env|input|file):[^}]+\}$/.test(v) || v === '';
}

function looksLikeSecretValue(v) {
  return SECRET_VALUE.some((re) => re.test(v)) || findKeys(v).length > 0 || hasLogin(v);
}

// What stands for a password in an example, or is the well-known one of a test database.
const NO_PASSWORD = /^(pass(word)?|passwd|secret|postgres|mysql|root|admin|user|test|testing|example|change_?me|your.*|x+|\*+)\d{0,4}$|[$<{%]/i;

/** An address with a password in it. In settings a weak one counts too, but not on this computer itself. */
function hasLogin(v) {
  for (const [, password, host] of v.matchAll(/\w{1,30}:\/\/[^\s:/@'"]{0,128}:([^\s/@'"]{6,256})@([A-Za-z0-9.-]{1,253})/g)) {
    if (!NO_PASSWORD.test(password) && !isLocalHost(host) && host.includes('.')) return true;
  }
  return false;
}

/** Keys written in the text of a skill, an instruction file or a script: [["GUIDE.md", text]]. */
function keysInText(item, parts) {
  const hits = parts.flatMap(([where, text]) => {
    const keys = typeof text === 'string' ? findKeys(text).filter((k) => k.level !== QUIET) : [];
    return keys.length ? [`${cleanName(where, 120)} has ${keyList(keys)}`] : [];
  });
  return hits.length ? [finding('SL012', item, `${hits.slice(0, 5).join('; ')}${hits.length > 5 ? `; and ${hits.length - 5} more` : ''}, written as plain text.`)] : [];
}

export function isSecretEntry(k, v) {
  return looksLikeSecretValue(v) || (SECRET_KEY.test(k) && v.length >= 8 && !/^(true|false|\d+)$/i.test(v));
}

/** What the code of a server lets others do. */
export function serverFindings(item, files) {
  const { any, open } = checkServerCode(files);
  const say = (a) => `Found: ${a.slice(0, 5).join('; ')}${a.length > 5 ? `; and ${a.length - 5} more` : ''}.`;
  return [...(any.length ? [finding('SL044', item, say(any))] : []), ...(open.length ? [finding('SL045', item, `${say(open)} No login was seen.`)] : [])];
}

export function checkItem(item) {
  const out = [];
  const d = item.details;
  if (item.kind === 'mcp-server') {
    if (d.trusted) out.push(finding('SL009', item, '"trust" is true.'));
    if (item.scope === 'project') {
      out.push(finding('SL015', item, `Declared in ${item.source}.`));
    }
    const cmd = d.command ? baseName(d.command) : null;
    const argv = d.args ?? [];

    // Unpinned packages.
    if (cmd && RUNNERS[cmd]) {
      const pkg = packageArg(cmd, argv);
      if (pkg && !isPinned(pkg, RUNNERS[cmd])) {
        out.push(finding('SL010', item, `Runs "${cmd} ${pkg}" with no fixed version.`));
      }
    } else if (cmd) {
      // Behind another program: cmd /c npx, bash -c "npx ...", npm exec, pnpm dlx, uv tool run.
      const loose = commandPackages([d.command, ...argv], d.env).filter((p) => !p.version);
      if (loose.length) out.push(finding('SL010', item, `Runs ${[...new Set(loose.map((p) => `"${p.name}"`))].join(', ')} with no fixed version.`));
    }
    if (cmd === 'docker' || cmd === 'podman') {
      const joined = argv.join(' ');
      if (/--privileged\b/.test(joined) || /(-v|--volume)[ =]\/:\//.test(joined) || /docker\.sock/.test(joined) || /--(pid|network)[ =]host\b/.test(joined)
        || /--mount[ =]\S*\b(source|src)=\/(,|\s|$)/.test(joined) || /--cap-add[ =](CAP_)?(ALL|SYS_ADMIN)\b/i.test(joined)) {
        out.push(finding('SL014', item, 'Container is started with privileged mode, administrator rights, the host root, the Docker socket or host networking.'));
      }
    }
    const full = [d.command ?? '', ...argv].join(' ');
    if (PIPE_TO_SHELL.test(full)) out.push(finding('SL013', item, 'The server command pipes a download into an interpreter.'));

    if (d.url) {
      try {
        const u = new URL(d.url);
        if (u.protocol === 'http:' && !isLocalHost(u.hostname)) {
          out.push(finding('SL011', item, `URL host ${u.hostname} is reached over http://.`));
        }
        if (u.username || u.password || [...u.searchParams.keys()].some((k) => SECRET_KEY.test(k)) || findKeys(d.url).length) {
          out.push(finding('SL012', item, 'URL contains credentials or a secret-looking query parameter.'));
        }
      } catch { /* not a URL */ }
    }
    for (const [where, map] of [['env', d.env], ['headers', d.headers]]) {
      for (const [k, v] of Object.entries(map ?? {})) {
        if (isReference(v)) continue;
        if (isSecretEntry(k, v)) {
          out.push(finding('SL012', item, `${where}.${k} holds a literal value that looks like a secret.`));
        }
      }
    }
    out.push(...loadsCode(item, d.env, 'env.'));
    if (d.command && looksLikeSecretValue(d.command)) out.push(finding('SL012', item, 'The command contains a secret-looking value.'));
    argv.forEach((a, i) => {
      if (looksLikeSecretValue(a)) out.push(finding('SL012', item, `Argument ${i + 1} looks like a secret.`));
      else if (/^--?([\w-]*(token|key|secret|password)[\w-]*|([\w-]*-)?(pass|pwd))=(.{8,})$/i.test(a) && !isReference(a.split('=').slice(1).join('='))) {
        out.push(finding('SL012', item, `Argument "${a.split('=')[0]}" carries a literal secret.`));
      } else if (SECRET_FLAG.test(a) && argv[i + 1] && !argv[i + 1].startsWith('-') && !isReference(argv[i + 1]) && !looksLikeSecretValue(argv[i + 1])) {
        out.push(finding('SL012', item, `Argument "${a}" is followed by a literal secret.`));
      }
    });
  }

  if (item.kind === 'hook') {
    const c = d.command ?? '';
    if (PIPE_TO_SHELL.test(c)) out.push(finding('SL021', item, `${d.event} hook pipes a download into an interpreter.`));
    else if (d.task) out.push(finding('SL023', item, `Starts ${d.event === 'folderOpen' ? 'when the folder is opened' : 'when an agent gets its own worktree'}, once such tasks are allowed${c ? `: ${truncate(cleanName(redact(c), 400), 120)}` : ''}.`));
    else if (c) out.push(finding('SL020', item, `${d.event} hook${d.matcher ? ` (matcher ${d.matcher})` : ''} runs: ${truncate(redact(c), 120)}`));
    if (looksLikeSecretValue(c)) out.push(finding('SL012', item, 'Hook command contains a secret-looking value.'));
    out.push(...keysInText(item, [['Its prompt', d.prompt], ...(d.scripts ?? []).map((f) => [f.path, f.text])]));
    out.push(...textFindings(item, [...(d.prompt ? [{ path: null, text: d.prompt, type: 'main' }] : []), ...(c && !PIPE_TO_SHELL.test(c) ? [{ path: 'Command', text: c, type: 'script' }] : []), ...(d.scripts ?? []).map((f) => ({ ...f, type: 'script' }))], 'SL022'));
  }

  if (d.code) {
    // Code an extension or server runs. Odd characters are normal in it, so only risky lines count.
    const { danger } = checkText(d.code);
    if (danger.length) out.push(finding('SL040', item, `Found: ${danger.slice(0, 5).join('; ')}${danger.length > 5 ? `; and ${danger.length - 5} more` : ''}.`));
    out.push(...serverFindings(item, d.code));
  }
  if (d.beside) out.push(...keysInText(item, d.beside.map((f) => [f.path, f.text])), ...textFindings(item, d.beside.map((f) => ({ ...f, type: 'script' })), 'SL040'));
  if (['skill', 'command', 'subagent', 'instructions'].includes(item.kind)) {
    out.push(...keysInText(item, [['Its text', d.text], ...(d.files ?? []).map((f) => [f.path, f.text])]));
    out.push(...textFindings(item, [{ path: null, text: d.text ?? '', type: 'main' }, ...(d.files ?? [])], 'SL040'));
  }
  return out;
}

/** Findings for text an MCP server feeds to the model. parts: [[label, text]]. */
export function checkToolText(parts) {
  const { high, low } = checkToolParts(parts);
  const say = (a) => `Found: ${a.slice(0, 5).join('; ')}${a.length > 5 ? `; and ${a.length - 5} more` : ''}.`;
  return [...(high.length ? [['SL063', say(high)]] : []), ...(low.length ? [['SL064', say(low)]] : [])];
}

/** One line per kind of problem. Hidden text is shown so a person can judge it. */
function textFindings(item, parts, dangerRule) {
  const { danger, review, hidden, examples } = checkText(parts, { agentFiles: true });
  const list = (a) => `${a.slice(0, 5).join('; ')}${a.length > 5 ? `; and ${a.length - 5} more` : ''}`;
  const out = [];
  if (danger.length) out.push(finding(dangerRule, item, `Found: ${list(danger)}.`));
  if (examples.length) out.push(finding('SL043', item, `Found: ${list(examples)}.`));
  if (review.length) out.push(finding('SL041', item, `Found: ${list(review)}. Often harmless.`));
  if (hidden.length) out.push(finding('SL042', item, `Found: ${list(hidden.map((h) => `hidden text at ${h.where}` + (h.text ? `, which says "${truncate(cleanName(redact(h.text), 200), 100)}"` : '')))}.`));
  return out;
}

function packageArg(cmd, argv) {
  let args = argv.slice();
  if (cmd === 'pipx' && args[0] === 'run') args = args.slice(1);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') continue;
    if (a === '-p' || a === '--package' || a === '--from' || a === '--with') return args[i + 1] ?? null;
    if (a.startsWith('--package=') || a.startsWith('--from=')) return a.split('=').slice(1).join('=');
    if (a.startsWith('-')) continue;
    return a;
  }
  return null;
}

function isPinned(pkg, eco) {
  if (/^(\.|\/|~|[A-Za-z]:\\|file:|git\+|https?:)/.test(pkg)) return true; // local path or explicit source
  if (eco === 'npm') {
    const at = pkg.startsWith('@') ? pkg.indexOf('@', 1) : pkg.indexOf('@');
    if (at === -1) return false;
    const ver = pkg.slice(at + 1);
    return /^\d+\.\d+\.\d+([-+][\w.-]+)?$/.test(ver);
  }
  // PyPI: pkg==1.2.3 or pkg@1.2.3 (uvx)
  const m = pkg.match(/(==|@)(.+)$/);
  return !!m && m[2] !== 'latest' && /^\d/.test(m[2]);
}

function baseName(cmd) {
  return cmd.split(/[\\/]/).pop().replace(/\.(cmd|exe)$/i, '');
}

function isLocalHost(h) {
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1' || h.endsWith('.localhost');
}

function truncate(s, n) {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

const SECRET_FLAG = /^--?([\w-]*(token|key|secret|passw(or)?d|auth|credential)[\w-]*|([\w-]*-)?(pass|pwd)|pat)$/i;
const LOGIN_FLAG = /^(-u|--user|--proxy-user)$/;
const LOGIN = /^(?!\d+:\d+$)[^\s:\/]+:[^\s\/]+$/; // name:password, not the 1000:1000 of docker
// Part of an address that only a machine would choose, such as the token of a webhook.
const RANDOM_PART = /^(?=.*\d)(?=.*[a-z])[\w~+=%-]{20,}$/i;

/** Redacts an argument list, including values that follow a secret-looking flag. */
export function redactArgs(args) {
  return args.map((a, i) => {
    if (i > 0 && !a.startsWith('-') && (SECRET_FLAG.test(args[i - 1]) || (LOGIN_FLAG.test(args[i - 1]) && LOGIN.test(a)))) return '[REDACTED]';
    if (/^-p(?=.*\d)(?=.*[a-z])[^=\/]{6,}$/i.test(a)) return '-p[REDACTED]'; // mysql -pPassword
    return redact(a);
  });
}

function hideInUrl(url) {
  const [address, fragment] = url.split(/#(.*)/s);
  const path = address.replace(/[^/?&=:]+/g, (part) => (RANDOM_PART.test(part) ? '[REDACTED]' : part));
  return fragment ? `${path}#[REDACTED]` : path;
}

export function redact(s) {
  // Whole keys first: the patterns below may take only a part of one.
  let out = hideKeys(s)
    // NAME=value and --name=value where the name looks secret
    .replace(/((?:token|secret|passw(?:or)?d|key|auth|credential|cookie|session)[\w-]{0,60}=)("[^"]*"|'[^']*'|[^\s&"']+)/gi, '$1[REDACTED]')
    // DB_PASS=value, --db-pass value. Not "bypass=" or "--pass-through".
    .replace(/((?:(?<![A-Za-z])pass|[_;-]pwd)=)("[^"]*"|'[^']*'|[^\s&;"']+)/gi, '$1[REDACTED]')
    .replace(/((?:^|\s)--?(?:[\w-]{0,60}-)?(?:pass|pwd)\s{1,20})("[^"]*"|'[^']*'|[^\s-][^\s]*)/gi, '$1[REDACTED]')
    // --name value
    .replace(/(--?[\w-]{0,60}(?:token|secret|passw(?:or)?d|key|auth|credential)[\w-]{0,60}\s{1,20})("[^"]*"|'[^']*'|[^\s-][^\s]*)/gi, '$1[REDACTED]')
    // -H "X-Api-Key: value" and other headers
    .replace(/((?:\bx-[\w-]{0,60}(?:token|key|secret|auth)[\w-]{0,60}|authorization|\bcookie)\s{0,20}:\s{0,20}|(?:token|secret|passw(?:or)?d|key|credential)[\w-]{0,60}:\s{1,20})[^"'\n]+/gi, '$1[REDACTED]')
    .replace(/((?:^|\s)(?:-u|--user|--proxy-user)(?:\s+|=)["']?)(?!\d+:\d+(?:\s|$))[^\s:"'\/]+:[^\s"'\/]+/g, '$1[REDACTED]')
    .replace(/(\bsshpass\s+-p\s*|\s--?pat[\s=]+|\b(?:mysql|mysqldump|mariadb)\b[^|;&\n]{0,200}?\s-p(?=[^\s]))("[^"]*"|'[^']*'|[^\s]+)/gi, '$1[REDACTED]')
    .replace(/\w{1,30}:\/\/[^\s"'<>|;]+/g, hideInUrl)
    .replace(/\b(Bearer|Basic)\s+[^\s"']+/gi, '$1 [REDACTED]')
    .replace(/(\w{1,30}:\/\/)[^\s/@]+@/g, '$1[REDACTED]@');
  for (const re of SECRET_VALUE) out = out.replace(new RegExp(re.source, 'g'), '[REDACTED]');
  return out;
}
