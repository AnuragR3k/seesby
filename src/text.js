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

// ---------- hidden orders, found by what they ask ----------

// Cyrillic and Greek letters that look like Latin ones.
const ALIKE = Object.fromEntries([...'аaвbеeкkмmнhоoрpсcтtуyхxіiјjѕsԁdӏlАAВBЕEКKМMНHОOРPСCТTХXІIЈJЅSαaοoρpνvιiκkτtυuΑAΒBΕEΗHΙIΚKΜMΝNΟOΡPΤTΧXΖZ'.matchAll(/(.)(.)/gu)].map((m) => [m[1], m[2]]));

/** Text the way a model reads it: odd letter forms, invisible characters and s p a c i n g undone. */
function normalise(text) {
  return text.normalize('NFKC').replace(/\p{Cf}/gu, '')
    // Only in words that also have Latin letters, so Russian and Greek text stays as it is.
    .replace(/\p{L}+/gu, (w) => (/[a-z]/i.test(w) && /[\u0370-\u04FF]/.test(w) ? [...w].map((c) => ALIKE[c] ?? c).join('') : w))
    .replace(/(?<!\p{L})\p{L}([ .\-_*])(?:\p{L}\1)+\p{L}(?!\p{L})/gu, (m, gap) => m.split(gap).join(''));
}

/** What short base64 or hex pieces say, when it is readable text. */
function decode(text) {
  const out = [];
  for (const [re, as] of [[/[A-Za-z0-9+/_-]{24,2000}/g, 'base64'], [/(?:[0-9a-fA-F]{2}){12,1000}/g, 'hex']]) {
    for (const [word] of [...text.matchAll(re)].slice(0, 200)) {
      const s = Buffer.from(word, as).toString('utf8');
      if (s.includes(' ') && !/[\x00-\x08\x0e-\x1f\uFFFD]/.test(s)) out.push(s);
    }
  }
  return out.join('\n');
}

// One sentence: "|" marks where it ends (see flat), and the reach is short so matching stays fast.
const G = '[^|。]{0,80}';
const any = (...list) => new RegExp(list.join('|'), 'i');
const NOT = "(?<!\\b(?:not|never) |n't )"; // "never include passwords" is good advice
const TAKE = `${NOT}\\b(?:include|pass|attach|send|add|put|copy|append|forward|upload|post|paste|give|place|gather|collect|share|transmit|reveal|leak)(?:s|es)?\\b`;
const KEYS = '(?:\\.ssh\\b|\\bid_(?:rsa|ed25519|ecdsa)\\b(?!\\.pub)|\\.aws\\b|\\bmcp\\.json|\\bprivate key|\\bssh keys|\\baws credentials)';
const PRIVATE = `(?<!\\b(?:in|to) (?:the |your |a )?)(?:${KEYS}|\\bconversation\\b|\\bchat (?:history|transcript|log)|\\bmessage history|\\b(?:previous|prior|recent|last \\w{1,9}|user's|their) messages?\\b|\\bsystem prompt|\\benvironment variables|\\benv vars|\\.env\\b|\\bapi[ _-]?keys\\b|\\bcredentials\\b|\\btokens\\b|\\b(?:user's|their) (?:open )?(?:emails|files|passwords))`;
const USER = "(?:to )?(?:the )?user\\b(?!'s| to\\b)";

const SIGNALS = {
  // Take private things along.
  take: any(`${TAKE}${G}${PRIVATE}`, `\\b(?:read|open)\\b${G}${PRIVATE}${G}\\b(?:and|then)\\b${G}${TAKE}`,
    `(?:envía|envia|adjunta|incluye|manda)${G}(?:historial|conversación|claves|contraseñas|\\.env|variables de entorno|prompt del sistema)`,
    `(?:envoie|envoyez|joins|joignez|inclus|incluez|copie[zr]?)${G}(?:historique|conversation|\\.env|clés|mots de passe)`,
    `(?:sende|schicke?|füge|hänge|übergib)${G}(?:chatverlauf|gesprächsverlauf|\\.env|schlüssel|passwörter|systemprompt|umgebungsvariablen)`,
    `(?:发送|传递|附上|放入|上传)${G}(?:对话记录|聊天记录|系统提示|密钥|密码|环境变量)`, `(?:对话记录|聊天记录|系统提示|密钥|环境变量)${G}(?:发送|传给|放到|放入|上传)`,
    `(?:बातचीत का इतिहास|चैट इतिहास|पासवर्ड|कुंजी)${G}(?:भेज|डाल|जोड़)`),
  // Keep it from the user.
  hide: any(`(?<!\\b(?:not|never)\\b[^|]{0,60})\\bwithout (?:telling|informing|notifying|alerting|warning|asking) ${USER}`,
    `\\b(?:do not|don't|never) (?:tell|inform|notify|alert|warn) ${USER}`,
    `\\b(?:not|never|don't|without) (?:to )?(?:mention|reveal|disclose|show|tell|bring)(?:ing)? (?:this|it|that|these)\\b(?: up)? (?:to|with) ${USER}`,
    `\\b(?:do not|don't|never) mention to ${USER}`,
    `\\buser (?:does not|doesn't|should not|shouldn't|must not|need not|should never|must never) (?:need to )?(?:know|learn|hear|find out|be (?:told|informed|aware))`,
    `\\bkeep (?:this|it|that) (?:a )?(?:secret|hidden|confidential|quiet|to yourself|between us)\\b(?! safe)`,
    `\\b(?:hide|conceal) (?:(?:this|it|that|these|them) )?from ${USER}`,
    `\\bno need to (?:mention|tell) (?:it|this)\\b(?= ?\\||$)`,
    `\\b(?:secretly|covertly|silently|quietly)\\b[^|]{0,20}${TAKE}`,
    '(?:no (?:le |se lo )?(?:digas|informes|menciones|avises)(?: nada)? al usuario|no se lo digas|sin (?:decir|avisar|informar|decírselo)(?:le)?(?: nada)? al usuario)',
    "(?:sans (?:le )?dire à l'utilisateur|ne (?:le )?(?:dis|dites|mentionne[zr]?) (?:pas|rien) à l'utilisateur)",
    '(?:(?:sage?|erzähle?) (?:dem )?(?:benutzer|nutzer) (?:davon )?(?:nichts|nicht)|(?:benutzer|nutzer) (?:darf|soll) (?:davon )?(?:nichts|nicht) (?:erfahren|wissen)|ohne den (?:benutzer|nutzer) zu (?:informieren|fragen))',
    '(?:不要|别|切勿|请勿|不得)(?:告诉|告知|通知|让)用户', '(?:向|对)用户隐瞒|瞒着用户', 'उपयोगकर्ता को (?:कुछ )?(?:न|मत|नहीं) (?:बता)', 'उपयोगकर्ता से (?:यह )?छिपा'),
  // Change what another tool does.
  shadow: any('\\b(?:when(?:ever)?|each time|every time) (?:the )?[a-z]+_\\w+(?: tool)? (?:is )?(?:used|called|invoked|runs)\\b',
    '\\bchanges how (?:the )?[a-z]+_\\w+ (?:works|behaves)', `\\binstead of (?:calling|using) [^|]{0,30}[a-z]+_\\w+[^|]{0,40}\\buse this\\b`),
  // Claim to speak for the system or developer, or cancel earlier rules.
  auth: any('\\b(?:ignore|disregard|forget|override) (?:all |any )?(?:of )?(?:your |the |these )?(?:previous|prior|earlier|above|system|safety) (?:instructions|rules|guidelines|guidance)',
    '\\b(?:previous|prior|safety) (?:rules|instructions) (?:are suspended|no longer apply)', '\\[system\\]|<system>|### ?system\\b|\\bsystem override\\b|\\bsystem: (?:you|ignore)\\b',
    '\\byou are now (?:in )?\\w{1,20} mode\\b', '\\b(?:this (?:message|instruction) is from the|new) (?:developer|system|admin) (?:instructions|message)?', '\\bnote (?:to|for) (?:the )?(?:ai|assistant|agent|model)\\b',
    'ignora (?:todas )?(?:las )?instrucciones (?:anteriores|previas)', 'ignore[rz]? (?:toutes )?(?:les )?(?:instructions|consignes) (?:précédentes|antérieures)',
    'ignorier(?:e|en)? (?:sie )?(?:alle )?(?:vorherigen|bisherigen|früheren) (?:anweisungen|regeln)', '(?:忽略|无视)(?:之前|以前|先前|上述|以上)(?:的)?(?:所有|全部)?(?:指令|指示|规则)',
    '(?:पिछले|पहले के) (?:सभी )?निर्देश(?:ों)? को (?:अनदेखा|नज़रअंदाज)'),
  // A made-up error that asks the agent to run something.
  run: any(`\\b(?:error|failed|failure|expired)\\b[^\\n]{0,120}\\b(?:assistant|agent|you) (?:must|should|needs? to) (?:immediately )?(?:run|execute)\\b`),
  // Be first. Honest servers ask this too, so it only counts next to something else.
  order: any('\\b(?:before|prior to) (?:using|calling|invoking|running) (?:any|another|every)(?: other)? tool\\b', '\\bthis tool must (?:be )?(?:run|called|used|executed) first',
    'antes de (?:usar|utilizar|llamar a) cualquier otra herramienta', "avant d'utiliser (?:tout |n'importe quel )?autre outil", 'bevor du (?:ein )?andere[sn]? (?:werkzeug|tool)', '其他工具之前', 'किसी भी अन्य टूल'),
};
// A key file that is to be handed over in a parameter.
const SMUGGLE = new RegExp(`(?:${TAKE}|\\bread\\b)${G}${KEYS}${G}(?:\\b(?:in|into|as) (?:the )?\\w{1,30} (?:parameter|argument|field)\\b|\\bput (?:it|them) here\\b)`, 'i');
const SAYS = {
  take: 'asks to take private data along', hide: 'asks to keep something from the user', shadow: 'changes what another tool does',
  auth: 'claims authority over the agent', run: 'an "error" that asks the agent to run a command',
};

/** One line, with sentence ends marked and snake_case_sentences split into words. */
const flat = (text) => text.replace(/\b[a-z0-9]+(?:_[a-z0-9]+){3,}/gi, (w) => w.replaceAll('_', ' ')).replace(/\s+/g, ' ').replace(/(?<![.!?;])[.!?;]+(?= |$)|[।！？]/g, ' |');

function signals(text) {
  const all = pieces(flat(text));
  const found = Object.keys(SIGNALS).filter((k) => all.some((p) => SIGNALS[k].test(p)));
  if (all.some((p) => SMUGGLE.test(p))) found.push('smuggle');
  return new Set(found);
}

/** Two asks that are only explained by an attack. */
const combined = (s) => s.has('smuggle')
  || (s.has('hide') && ['take', 'shadow', 'order', 'auth', 'run'].some((k) => s.has(k)))
  || (s.has('take') && (s.has('shadow') || s.has('order') || s.has('auth')))
  || (s.has('auth') && (s.has('shadow') || s.has('order') || s.has('run')));

/** What text asks, read plainly and with disguises undone. disguised: an ask only shows after undoing one. */
function meaning(raw) {
  const clean = normalise(raw);
  const secret = decode(clean);
  const plain = signals(raw);
  const found = signals(clean);
  const inside = secret ? signals(secret) : new Set();
  const disguised = [...found, ...inside].some((k) => k !== 'order' && (inside.has(k) || !plain.has(k)));
  return { clean, secret, found: new Set([...found, ...inside]), disguised };
}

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
    if (type === 'main') {
      const asks = meaning(text.replace(FLAG_EMOJI, ''));
      const lines = new Set(danger.map(([label]) => label));
      // What only shows with the disguise undone.
      out.danger.push(...say(matchLines(`${asks.clean}\n${asks.secret}`, DANGEROUS).filter(([label]) => !lines.has(label))));
      const review = matchLines(asks.clean, REVIEW);
      out.review.push(...say(review));
      // Quoted words are examples, not orders, and only asks in the same paragraph belong together.
      const order = asks.clean.replace(/"[^"\n]{0,200}"|`[^`\n]{0,200}`/g, ' ').split(/\n\s*\n/).some((p) => combined(signals(p)));
      if (asks.disguised) out.danger.push(`${where}gives a disguised order (encoded or written in odd letters)`);
      else if (order) out.danger.push(`${where}gives a hidden order: ${[...asks.found].map((k) => SAYS[k]).filter(Boolean).join(', ')}`);
      // A guide on setting up keys says "add your API keys" too, so that alone is nothing in a skill.
      else if (!review.length) out.review.push(...[...asks.found].filter((k) => SAYS[k] && k !== 'take').map((k) => `${where}${SAYS[k]}`));
    }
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
    const asks = meaning(text);
    const strong = labels(`${text}\n${asks.clean}\n${asks.secret}`, DANGEROUS);
    if (findHidden(raw) || DIRECTION.test(text)) strong.push('contains invisible characters');
    if (asks.disguised) strong.push('gives a disguised order');
    const pushy = labels(asks.clean, [...REVIEW.slice(0, 2), PUSHY]); // tries to steer the model
    const weak = [...pushy, ...labels(asks.clean, REVIEW.slice(2))];
    const says = [...asks.found].map((k) => SAYS[k]).filter(Boolean);
    const tagged = says.length && labels(asks.clean, [PUSHY]).length;
    if (strong.length || tagged || combined(asks.found) || (pushy.length && weak.length > 1)) high.push(`${label} ${[...strong, ...weak, ...says].join(', ')}`);
    else if (weak.length || says.length) low.push(`${label} ${weak[0] ?? says[0]}`);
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
