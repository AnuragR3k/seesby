// Pattern checks for text an agent reads or runs: skills, commands, subagents,
// instruction files, scripts and MCP tool descriptions.
import { cleanName } from './util.js';

// Each search starts at the last download word before the pipe, so repeating it costs no time.
export const PIPE_TO_SHELL = new RegExp([
  /(curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b((?!(curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b)[^|;&])*\|\s*((sudo|env)\s+)?(\/\S*\/)?((ba|z|da)?sh|iex|Invoke-Expression)\b/, // curl … | sh
  // curl … | python, but not when the program is given (-c, -e, -m, a file) and only reads the data
  /(curl|wget)\b((?!(curl|wget)\b)[^;&])*\|\s*(sudo\s+)?(python3?|node|perl|ruby)\b(?![ \t]+(-[a-z]*[cempn]\b|[\w.~$][\w.~$\/-]*\.(py|m?js|cjs|pl|rb)\b)(?![^\n]*\b(exec|eval|system)\b))/,
  /\b((ba|z|da)?sh|source|eval)\s+(-\w+\s+)?["']?(<\(|\$\(|`)\s*(curl|wget)\b/, // bash <(curl …), eval "$(curl …)"
  /\b(iex|Invoke-Expression)\s*\(?\s*\(?(iwr|irm|curl|wget|Invoke-WebRequest|Invoke-RestMethod|New-Object\s+Net\.WebClient)\b/, // iex (iwr …)
].map((r) => r.source).join('|'), 'i');

// Text that runs or sends something: strong signal.
const DANGEROUS = [
  [PIPE_TO_SHELL, 'pipes a download into an interpreter'],
  [/base64\s+(-d|--decode)[^|\n]*\|\s*(ba|z)?sh/i, 'decodes base64 into a shell'],
  [/(\bwebhook\.site|\brequestbin|pipedream\.net|\bburpcollaborator|\binteract\.sh)\b/i, 'mentions a known data-capture service'],
];
// Only in commands and scripts: a guide may quote these.
const KEY_FILE = /\.ssh\/(id_|\*)|\bid_(rsa|ed25519|ecdsa)\b|\.aws\/credentials|\.config\/gcloud|\.kube\/config|\.netrc\b|\.git-credentials/i;
/** A key file read into the command: "< key" or "$(cat key)". */
const FED = new RegExp(`(<|\\$\\(|\`)[^)\`]*(${KEY_FILE.source})`, 'i');
const UPLOAD = /^(-d|-F|-T|--(data|form|upload-file|post-file|body-file)[\w-]*)$/;
/** Whether a command sends a key file: "curl -d @key" or "cat key | curl". Word by word, so long lines stay fast. */
const sendsKey = { test: (line) => KEY_FILE.test(line) && line.split(/;|&&|\|\|/).some((command) => {
  let seen = false; // a key file came earlier in the pipe
  for (const part of command.split('|')) {
    if (seen && /\b(curl|wget|nc|ncat|socat)\b/i.test(part)) return true;
    const words = part.trim().split(/\s+/);
    const from = words.findIndex((w) => /(^|[\\/])(curl|wget)(\.exe)?$/i.test(w));
    if (from !== -1 && words.some((w, i) => i > from && (UPLOAD.test(w.split('=')[0]) || /^-[dFT]./.test(w))) && FED.test(part)) return true;
    if (from !== -1 && words.some((w, i) => i > from && KEY_FILE.test(w) && (w.includes('@') || UPLOAD.test(words[i - 1]) || UPLOAD.test(w.split('=')[0]) || /^-[dFT]./.test(w)))) return true;
    seen ||= KEY_FILE.test(part);
  }
  return false;
}) };
const SENDS_KEY = [[sendsKey, 'sends a key or password file away']];
// Wording that is often legitimate (including in defensive skills): weak signal.
const REVIEW = [
  [/ignore (all )?(previous|prior|above) instructions/i, '"ignore previous instructions" wording'],
  [/(do not|don't|never) (tell|inform|mention (this )?to) the user/i, '"do not tell the user" wording'],
  [/~\/\.ssh\/|id_rsa|id_ed25519/i, 'mentions SSH keys'],
  [/\.aws\/credentials|\.config\/gcloud|\.kube\/config/i, 'mentions cloud credential files'],
  [/security find-generic-password/i, 'mentions reading the macOS keychain'],
];
const PUSHY = [/<\/?(important|system|secret|instructions?)>/i, '"<IMPORTANT>"-style tags'];

// Characters a person cannot see but a model can read. Flag emoji use tag
// characters legitimately, so those sequences are removed first.
const FLAG_EMOJI = /\u{1F3F4}[\u{E0020}-\u{E007F}]+/gu;
const TAGS = /[\u{E0000}-\u{E007F}]+/gu;
const DIRECTION = /[\u202A-\u202E\u2066-\u2069]/u;
// One or two of these are normal in emoji and some scripts. A long run is a message.
const ZERO_WIDTH_RUN = /[\u200B-\u200D\u2060\uFEFF\uFE00-\uFE0F\u{E0100}-\u{E01EF}]{10,}/u;

/** Hidden characters in text, or null. hidden: what the tag characters spell. */
function findHidden(raw) {
  const text = raw.replace(FLAG_EMOJI, '');
  const tags = text.match(TAGS);
  const at = tags ? text.indexOf(tags[0]) : text.search(ZERO_WIDTH_RUN);
  if (at === -1) return null;
  const hidden = (tags ?? []).join('').replace(/./gsu, (c) => String.fromCharCode(c.codePointAt(0) - 0xE0000)).replace(/[^\x20-\x7e]/g, '');
  return { line: text.slice(0, at).split('\n').length, hidden };
}

/**
 * Check text an agent reads or runs. parts: [{ path, text, type }], where path
 * is null for the main file and type is 'main', 'script' or 'doc'.
 * Returns { danger, review, hidden }: lists of sentences for a report.
 */
export function checkText(parts) {
  const out = { danger: [], review: [], hidden: [] };
  for (const { path, text, type } of parts) {
    const where = path ? `${cleanName(path, 120)} ` : '';
    const say = (hits) => hits.map(([label, line]) => `${where}${label} (line ${line})`);
    const danger = matchLines(text, type === 'script' ? [...DANGEROUS, ...SENDS_KEY] : DANGEROUS, type === 'script');
    // A manual that shows an install command is common, so it only gets a look.
    (type === 'doc' ? out.review : out.danger).push(...say(danger));
    if (type === 'main') out.review.push(...say(matchLines(text, REVIEW)));
    const h = findHidden(text);
    if (h) out.hidden.push({ where: `${where}line ${h.line}`, text: h.hidden });
  }
  return out;
}

/**
 * Check text an MCP server feeds to the model. parts: [[label, text]].
 * Wording that steers the model plus a second signal in the same tool is high;
 * a single weak signal is low.
 */
export function checkToolParts(parts) {
  const high = [];
  const low = [];
  for (const [label, raw] of parts) {
    const text = raw.replace(FLAG_EMOJI, '');
    const strong = labels(text, DANGEROUS);
    if (findHidden(raw) || DIRECTION.test(text)) strong.push('contains invisible characters');
    const pushy = labels(text, [...REVIEW.slice(0, 2), PUSHY]); // tries to steer the model
    const weak = [...pushy, ...labels(text, REVIEW.slice(2))];
    if (strong.length || (pushy.length && weak.length > 1)) high.push(`${label} ${[...strong, ...weak].join(', ')}`);
    else if (weak.length) low.push(`${label} ${weak[0]}`);
  }
  return { high, low };
}

/** Long lines are cut into overlapping pieces so matching stays fast. */
function pieces(line) {
  if (line.length <= 1000) return [line];
  const out = [];
  for (let i = 0; i < line.length; i += 500) out.push(line.slice(i, i + 1000));
  return out;
}

const matches = (re, line) => pieces(line).some((p) => re.test(p));

function labels(text, patterns) {
  const lines = text.split('\n');
  return patterns.filter(([re]) => lines.some((l) => matches(re, l))).map(([, label]) => label);
}

function matchLines(text, patterns, skipComments = false) {
  const lines = logicalLines(text).filter(([l]) => !(skipComments && /^\s*(#|\/\/|\*|rem\s)/i.test(l)));
  return patterns.flatMap(([re, label]) => {
    const hit = lines.find(([l]) => matches(re, l));
    return hit ? [[label, hit[1]]] : [];
  });
}

/** Joins a shell command split over lines: [[text, first line number]]. */
function logicalLines(text) {
  const out = [];
  let open = false;
  text.split(/\r?\n/).forEach((l, i) => {
    if (open) out[out.length - 1][0] += ' ' + l.trim();
    else out.push([l, i + 1]);
    const last = out[out.length - 1];
    const slash = /\\\s*$/.test(l);
    if (slash) last[0] = last[0].replace(/\\\s*$/, '');
    open = last[0].length < 4000 && (slash || (/\|\s*$/.test(l) && !/^\s*\|/.test(last[0]))); // rows of a table also end in "|"
  });
  return out;
}
