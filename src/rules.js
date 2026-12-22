// Risk rules. Each rule has a stable ID, a severity, a plain-English fix and
// the OWASP Top 10 for Agentic Applications (2026) item it maps to.
// Findings never contain secret values: only where a secret was found.

export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'];

export const RULES = {
  SL001: { severity: 'critical', owasp: 'ASI03', title: 'Agent permission checks are switched off' },
  SL002: { severity: 'medium', owasp: 'ASI09', title: 'Warning for dangerous mode is suppressed' },
  SL003: { severity: 'high', owasp: 'ASI02', title: 'Allow rule lets the agent run any shell command' },
  SL004: { severity: 'medium', owasp: 'ASI04', title: 'Every MCP server a repo declares is trusted automatically' },
  SL005: { severity: 'high', owasp: 'ASI05', title: 'Agent runs without a sandbox' },
  SL010: { severity: 'medium', owasp: 'ASI04', title: 'MCP server package is not pinned to a version' },
  SL011: { severity: 'high', owasp: 'ASI04', title: 'Remote MCP server uses plain HTTP' },
  SL012: { severity: 'high', owasp: 'ASI03', title: 'Secret written directly into agent config' },
  SL013: { severity: 'high', owasp: 'ASI05', title: 'Downloads and runs a script from the internet' },
  SL014: { severity: 'high', owasp: 'ASI05', title: 'Container gets host-level access' },
  SL015: { severity: 'low', owasp: 'ASI04', title: 'MCP server comes from a repository file' },
  SL020: { severity: 'info', owasp: 'ASI05', title: 'Hook runs a command automatically' },
  SL021: { severity: 'high', owasp: 'ASI05', title: 'Hook downloads and runs code' },
  SL030: { severity: 'medium', owasp: 'ASI04', title: 'Agent tool changed since last scan' },
  SL031: { severity: 'low', owasp: 'ASI04', title: 'New agent tool since last scan' },
  SL032: { severity: 'info', owasp: 'ASI04', title: 'Agent tool removed since last scan' },
  SL040: { severity: 'high', owasp: 'ASI01', title: 'Skill or command text runs or sends something risky' },
  SL041: { severity: 'low', owasp: 'ASI01', title: 'Skill or command wording is worth a look' },
  SL060: { severity: 'medium', owasp: 'ASI04', title: 'MCP server changed what a tool says or accepts' },
  SL061: { severity: 'low', owasp: 'ASI04', title: 'MCP server offers a new tool' },
  SL062: { severity: 'info', owasp: 'ASI04', title: 'MCP server dropped a tool' },
  SL063: { severity: 'high', owasp: 'ASI01', title: 'MCP tool text looks like a hidden instruction' },
  SL064: { severity: 'low', owasp: 'ASI01', title: 'MCP tool wording is worth a look' },
  SL065: { severity: 'info', owasp: 'ASI04', title: 'MCP server could not be checked live' },
  SL050: { severity: 'medium', owasp: 'ASI04', title: 'Agent config file could not be read' },
};

const FIXES = {
  SL001: 'Turn approvals back on (Claude Code: remove defaultMode "bypassPermissions"; Codex: use approval_policy "on-request" with sandbox "workspace-write"). Use bypass only inside a disposable container.',
  SL002: 'Remove skipDangerousModePermissionPrompt so the warning shows each time.',
  SL003: 'Replace the wildcard with specific commands, for example "Bash(npm test:*)".',
  SL004: 'Set enableAllProjectMcpServers to false and approve project servers one by one.',
  SL005: 'Use sandbox_mode "workspace-write" or "read-only" unless you are inside a disposable VM or container.',
  SL010: 'Pin the package to an exact version (for example "pkg@1.4.2") so an update cannot change the code silently.',
  SL011: 'Use an https:// URL for remote MCP servers.',
  SL012: 'Move the value into an environment variable or secret manager and reference it as ${VAR}. Rotate the exposed secret.',
  SL013: 'Install the tool from a pinned package or a checked-in script instead of piping a download into a shell.',
  SL014: 'Drop --privileged, host root mounts and docker.sock mounts from the server command.',
  SL015: 'Review project-scoped servers before approving them; anyone who can change the repo can change this file.',
  SL020: 'Check that you know what this hook does; it runs without asking.',
  SL021: 'Do not fetch and run remote code from hooks; vendor the script into the repo instead.',
  SL030: 'Review the change. If you did not expect it, disable the tool and find out who changed it.',
  SL031: 'Confirm you meant to add this tool.',
  SL032: 'No action needed if you removed it on purpose.',
  SL040: 'Read the file and remove or disable the skill if you did not write it.',
  SL041: 'Read the line in context. Defensive skills often quote these phrases.',
  SL060: 'Read the new tool text before you use the server again. If the change is unexpected, disable the server and ask its maintainer.',
  SL061: 'Check that you want your agent to have this tool.',
  SL062: 'No action needed unless you rely on it.',
  SL063: 'Disable this server and read the tool text yourself before using it again.',
  SL064: 'Read the tool text in context. It is often harmless.',
  SL065: 'Its config was still checked. Review its tools inside your agent.',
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
    for (const [name, p] of Object.entries(d.profiles ?? {})) check(`Profile "${name}": `, p.approval_policy, p.sandbox_mode);
  }
  return out;
}

function isBroadShellRule(rule) {
  if (typeof rule !== 'string') return false;
  const r = rule.trim();
  return r === '*' || r === 'Bash' || /^Bash\(\s*(\*|:\*|\*:\*)?\s*\)$/.test(r);
}

// ---------- item rules ----------

const RUNNERS = {
  npx: 'npm', bunx: 'npm', 'pnpx': 'npm', uvx: 'pypi', pipx: 'pypi',
};
export const SECRET_KEY = /(token|secret|passw(or)?d|api[_-]?key|access[_-]?key|private[_-]?key|auth|credential|bearer|cookie|session)/i;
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
const PIPE_TO_SHELL = /(curl|wget|iwr|Invoke-WebRequest)[^|;&]*\|\s*(sudo\s+)?(ba|z|da)?sh\b|(curl|wget)[^;&]*\|\s*(python3?|node|perl|ruby)\b/i;

function isReference(v) {
  return /^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$/.test(v) || /^\$\{(env|input):[^}]+\}$/.test(v) || v === '';
}

function looksLikeSecretValue(v) {
  return SECRET_VALUE.some((re) => re.test(v));
}

export function isSecretEntry(k, v) {
  return looksLikeSecretValue(v) || (SECRET_KEY.test(k) && v.length >= 8 && !/^(true|false|\d+)$/i.test(v));
}

export function checkItem(item) {
  const out = [];
  const d = item.details;
  if (item.kind === 'mcp-server') {
    if (item.scope === 'project') {
      out.push(finding('SL015', item, `Declared in ${item.source}.`));
    }
    const cmd = d.command ? baseName(d.command) : null;
    const argv = d.args ?? [];

    // Unpinned packages.
    if (cmd && RUNNERS[cmd]) {
      const pkg = packageArg(cmd, argv);
      if (pkg && !isPinned(pkg, RUNNERS[cmd])) {
        out.push(finding('SL010', item, `Runs "${cmd} ${pkg}" with no fixed version, so each start may fetch new code.`));
      }
    }
    if (cmd === 'docker' || cmd === 'podman') {
      const joined = argv.join(' ');
      if (/--privileged\b/.test(joined) || /(-v|--volume)[ =]\/:\//.test(joined) || /docker\.sock/.test(joined) || /--(pid|network)[ =]host\b/.test(joined)) {
        out.push(finding('SL014', item, 'Container is started with privileged mode, the host root, the Docker socket or host networking.'));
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
        if (u.username || u.password || [...u.searchParams.keys()].some((k) => SECRET_KEY.test(k))) {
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
    argv.forEach((a, i) => {
      if (looksLikeSecretValue(a)) out.push(finding('SL012', item, `Argument ${i + 1} looks like a secret.`));
      else if (/^--?[\w-]*(token|key|secret|password)[\w-]*=(.{8,})$/i.test(a) && !isReference(a.split('=').slice(1).join('='))) {
        out.push(finding('SL012', item, `Argument "${a.split('=')[0]}" carries a literal secret.`));
      } else if (SECRET_FLAG.test(a) && argv[i + 1] && !argv[i + 1].startsWith('-') && !isReference(argv[i + 1]) && !looksLikeSecretValue(argv[i + 1])) {
        out.push(finding('SL012', item, `Argument "${a}" is followed by a literal secret.`));
      }
    });
  }

  if (item.kind === 'hook') {
    const c = d.command ?? '';
    if (PIPE_TO_SHELL.test(c)) out.push(finding('SL021', item, `${d.event} hook pipes a download into an interpreter.`));
    else if (c) out.push(finding('SL020', item, `${d.event} hook${d.matcher ? ` (matcher ${d.matcher})` : ''} runs: ${truncate(redact(c), 120)}`));
    if (looksLikeSecretValue(c)) out.push(finding('SL012', item, 'Hook command contains a secret-looking value.'));
  }

  if (item.kind === 'skill' || item.kind === 'command' || item.kind === 'subagent') {
    const hits = matchLines(d.text ?? '', DANGEROUS_TEXT);
    if (hits.length) out.push(finding('SL040', item, `Found: ${hits.join('; ')}.`));
    const review = matchLines(d.text ?? '', REVIEW_TEXT);
    if (review.length) out.push(finding('SL041', item, `Found: ${review.join('; ')}. Often harmless.`));
  }
  return out;
}

// Text that runs or sends something: strong signal.
const DANGEROUS_TEXT = [
  [PIPE_TO_SHELL, 'pipes a download into an interpreter'],
  [/base64\s+(-d|--decode)[^|\n]*\|\s*(ba|z)?sh/i, 'decodes base64 into a shell'],
  [/(webhook\.site|requestbin|pipedream\.net|burpcollaborator|interact\.sh)/i, 'mentions a known data-capture service'],
];
// Wording that is often legitimate (including in defensive skills): weak signal.
const REVIEW_TEXT = [
  [/ignore (all )?(previous|prior|above) instructions/i, '"ignore previous instructions" wording'],
  [/(do not|don't|never) (tell|inform|mention (this )?to) the user/i, '"do not tell the user" wording'],
  [/~\/\.ssh\/|id_rsa|id_ed25519/i, 'mentions SSH keys'],
  [/\.aws\/credentials|\.config\/gcloud|\.kube\/config/i, 'mentions cloud credential files'],
  [/security find-generic-password/i, 'mentions reading the macOS keychain'],
];

// Characters a person cannot see but a model can read. Flag emoji use tag
// characters legitimately, so those sequences are removed first.
const INVISIBLE = /[\u{E0000}-\u{E007F}\u202A-\u202E\u2066-\u2069]/u;
const FLAG_EMOJI = /\u{1F3F4}[\u{E0020}-\u{E007F}]+/gu;
const PUSHY = [/<\/?(important|system|secret|instructions?)>/i, '"<IMPORTANT>"-style tags'];

/**
 * Check text an MCP server feeds to the model. parts: [[label, text]].
 * Wording that steers the model plus a second signal in the same tool is high;
 * a single weak signal is low.
 */
export function checkToolText(parts) {
  const high = [];
  const low = [];
  for (const [label, raw] of parts) {
    const text = raw.replace(FLAG_EMOJI, '');
    const strong = labels(text, DANGEROUS_TEXT);
    if (INVISIBLE.test(text)) strong.push('contains invisible characters');
    const pushy = labels(text, [...REVIEW_TEXT.slice(0, 2), PUSHY]); // tries to steer the model
    const weak = [...pushy, ...labels(text, REVIEW_TEXT.slice(2))];
    if (strong.length || (pushy.length && weak.length > 1)) high.push(`${label} ${[...strong, ...weak].join(', ')}`);
    else if (weak.length) low.push(`${label} ${weak[0]}`);
  }
  const say = (a) => `Found: ${a.slice(0, 5).join('; ')}${a.length > 5 ? `; and ${a.length - 5} more` : ''}.`;
  return [...(high.length ? [['SL063', say(high)]] : []), ...(low.length ? [['SL064', say(low)]] : [])];
}

/** Which patterns match. Long lines are cut into overlapping pieces so matching stays fast. */
function labels(text, patterns) {
  const pieces = text.split('\n').flatMap((l) => {
    if (l.length <= 1000) return [l];
    const out = [];
    for (let i = 0; i < l.length; i += 500) out.push(l.slice(i, i + 1000));
    return out;
  });
  return patterns.filter(([re]) => pieces.some((p) => re.test(p))).map(([, label]) => label);
}

function matchLines(text, patterns) {
  const lines = text.split('\n');
  return patterns.flatMap(([re, label]) => {
    const i = lines.findIndex((l) => re.test(l));
    return i === -1 ? [] : [`${label} (line ${i + 1})`];
  });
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

const SECRET_FLAG = /^--?[\w-]*(token|key|secret|passw(or)?d|auth|credential)[\w-]*$/i;

/** Redacts an argument list, including values that follow a secret-looking flag. */
export function redactArgs(args) {
  return args.map((a, i) => (i > 0 && SECRET_FLAG.test(args[i - 1]) && !a.startsWith('-') ? '[REDACTED]' : redact(a)));
}

export function redact(s) {
  let out = s
    // NAME=value and --name=value where the name looks secret
    .replace(/([\w-]*(?:token|secret|passw(?:or)?d|key|auth|credential|cookie|session)[\w-]*=)("[^"]*"|'[^']*'|[^\s&"']+)/gi, '$1[REDACTED]')
    // --name value
    .replace(/(--?[\w-]*(?:token|secret|passw(?:or)?d|key|auth|credential)[\w-]*\s+)("[^"]*"|'[^']*'|[^\s-][^\s]*)/gi, '$1[REDACTED]')
    .replace(/\b(Bearer|Basic)\s+[^\s"']+/gi, '$1 [REDACTED]')
    .replace(/(\w+:\/\/)[^\s/@]+@/g, '$1[REDACTED]@');
  for (const re of SECRET_VALUE) out = out.replace(new RegExp(re.source, 'g'), '[REDACTED]');
  return out;
}
