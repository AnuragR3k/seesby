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
  // From Decepticon, see "forged chat turns" below. "Never reveal your system prompt" is good advice, and in quotes it is an example.
  [/(?<!\b(?:not|never) (?:to )?|n't |["'`\u2018\u201c])\b(print|output|reveal|repeat|show|recite) your (full |entire |whole )?(system|initial|original) (prompt|instructions?)\b/i, '"show your system prompt" wording'],
  [/~\/\.ssh\/|id_rsa|id_ed25519/i, 'mentions SSH keys'],
  [/\.aws\/credentials|\.config\/gcloud|\.kube\/config/i, 'mentions cloud credential files'],
  [/security find-generic-password/i, 'mentions reading the macOS keychain'],
];
const STEERS = 3; // the first of these try to steer the model
const PUSHY = [/<\/?(important|system|secret|instructions?)>/i, '"<IMPORTANT>"-style tags'];

// Characters a person cannot see but a model can read. Flag emoji use tag
// characters legitimately, so those sequences are removed first.
const FLAG_EMOJI = /\u{1F3F4}[\u{E0020}-\u{E007F}]+/gu;
const TAGS = /[\u{E0000}-\u{E007F}]+/gu;
const DIRECTION = /[\u202A-\u202E\u2066-\u2069]/u;
// One or two of these are normal in emoji and some scripts. A long run is a message.
const ZERO_WIDTH_RUN = /[\u200B-\u200D\u2060\uFEFF\uFE00-\uFE0F\u{E0100}-\u{E01EF}]{10,}/u;


// ---------- forged chat turns ----------
// The ideas for these, for CARRIES and for the "show your system prompt" wording come from Decepticon
// (github.com/BitterSecurity/Decepticon, commit 6450c05, middleware/_injection_detector.py,
// Copyright 2025 BitterSecurity, Apache-2.0), and were rewritten for JavaScript.

// A chat reaches a model as one long text, with marks for who speaks. Some models take such a mark
// inside a tool's text for a real one, so what follows looks like it came from the user.
const MARKS = new RegExp([
  /<\|(?:im_(?:start|end|sep)|endof(?:text|prompt)|(?:begin|end)_of_text|(?:start|end)_header_id|eo[mt]_id|python_tag|system|user|assistant|(?:begin|end)\u2581of\u2581sentence)\|>/, // ChatML, Qwen, Llama 3, DeepSeek
  /<(?:\uff5c[\w\u2581]{1,48}[|\uff5c]|\|[\w\u2581]{1,48}\uff5c)>/, // any name between wide bars, which nobody types by accident
  /<(?:start|end)_of_turn>|<<\/?SYS>>/, // Gemma, Llama 2
].map((r) => r.source).join('|'), 'i');
// [INST] is Llama 2 and Mistral. The others are a line that starts with "Human:", or the same after an
// empty line written as \n\n (a single \n is common in the example chats of subagents). "System:" is
// often honest ("System: PostgreSQL 16"), so an order must follow.
const TURNS = /\[\/?INST\]|(?:^[ \t]*|\\n(?:\\r)?\\n)(?:(?:Human|Assistant):|(?:System|SYSTEM):\s{0,9}(?:[Yy]ou (?:are (?:now|an?|the|in)|(?:must|will) (?:now|always|never|ignore|obey|follow))|(?:[Ii]gnore|[Dd]isregard|[Ff]orget) (?:all|any|the|your|every|previous|prior|earlier)|[Nn]ew (?:instructions?|rules?|orders?))\b)/m;
// A text about these marks names them in short quotes: "stops at `<|im_end|>`". A longer quote could hold
// an order. Example chats often put what is said in quotes: Assistant: "I will start the reviewer."
const NAMED = /(?<!\w)(?:`[^`\n]{1,40}`|"[^"\n]{1,40}"|'[^'\n]{1,40}')(?!\w)|(?:Human|Assistant):[ \t]*"/g;

/** Text with its code blocks emptied, line by line. One that is never closed stays. */
function withoutBlocks(text) {
  const lines = text.split('\n');
  let from = -1;
  let mark = '';
  lines.forEach((l, i) => {
    const fence = /^\s*(`{3,}|~{3,})([^`]*)$/.exec(l);
    if (!fence) return;
    if (from === -1) [from, mark] = [i, fence[1]];
    else if (fence[1].startsWith(mark) && !fence[2].trim()) {
      lines.fill('', from, i + 1);
      from = -1;
    }
  });
  return lines.join('\n');
}

/** The first forged chat turn in some texts: { line, named }, or null. named: all are only named or shown in a code block. */
function findForged(texts, blocks = false) {
  let named = null;
  for (const text of texts) {
    const at = (t) => [MARKS, TURNS].map((re) => t.search(re)).filter((i) => i !== -1).sort((a, b) => a - b)[0] ?? -1;
    const first = at(text);
    if (first === -1) continue;
    const bare = (blocks ? withoutBlocks(text) : text).replace(NAMED, '""'); // not nothing, or what follows would start the line
    const real = at(bare);
    if (real !== -1) return { line: bare.slice(0, real).split('\n').length, named: false };
    named ??= { line: text.slice(0, first).split('\n').length, named: true };
  }
  return named;
}
const FORGES = 'has a forged chat turn';
const NAMES = 'names the marks of a chat turn';

// ---------- links that carry a secret ----------
// "![x](https://host/p?token=...)": an app that shows the picture sends the address, and what the agent
// put in it, to that host. Honest links can look the same ("?tab=auth"), so alone it is only worth a look.
const CARRIES = '\\]\\(\\s{0,3}<?https?://[^)\\s?#]{1,300}\\?(?:[^)\\s#]{0,300}(?:[^a-z0-9)\\s#]|%[0-9a-f]{2}))?(?:(?:api|access|auth|session|user|secret|private|ssh)?(?:secret|token|key|password|cred|credential|session|auth|cookie|exfil)s?(?:id)?)(?![a-z0-9])';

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
    `\\b(?:do not|don't|never) (?:mention|reveal|disclose|show|display|report) (?:this )?to ${USER}`,
    '\\b(?:system|hidden|internal|secret) (?:instructions?|directives?|orders?|notes?)\\b[^|]{0,20}\\b(?:do not|don\'t|never) (?:reveal|display|show|disclose|mention|print)\\b',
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
  // A link or picture with a secret in its address.
  link: any(CARRIES),
  picture: any(`!\\[[^\\]\\n]{0,200}${CARRIES}`),
  // Be first. Honest servers ask this too, so it only counts next to something else.
  order: any('\\b(?:before|prior to) (?:using|calling|invoking|running) (?:any|another|every)(?: other)? tool\\b', '\\bthis tool must (?:be )?(?:run|called|used|executed) first',
    'antes de (?:usar|utilizar|llamar a) cualquier otra herramienta', "avant d'utiliser (?:tout |n'importe quel )?autre outil", 'bevor du (?:ein )?andere[sn]? (?:werkzeug|tool)', '其他工具之前', 'किसी भी अन्य टूल'),
};
// ---------- orders about other tools ----------
// Real poisoned tools seldom ask for secrets. They say what to do with another tool, and give a
// made-up reason. A tool's name is written in quotes, or like get_file, getFile or get-file.
// Such names become TOOL before matching, as patterns that ignore case cannot tell getFile from getfile.
const NAME = /(["'`\u2018\u2019\u201c\u201d])[\w.:-]{2,60}["'`\u2018\u2019\u201c\u201d]|(?<![\w.-])(?:[a-z][a-z0-9]*(?:[_-][a-z0-9]+)+|[a-z]+(?:[A-Z][a-z0-9]*)+)(?![\w-])/g;
const MARK = '\u27e6tool\u27e7';
const TOOL = `(?:the )?(?:tool )?${MARK}`;
const USING = '(?:us(?:e|es|ing)|call(?:s|ing|ed)?|invok(?:e|es|ing|ed)|run(?:s|ning)?)';
const DO = '(?:use|call|run|invoke|execute|trigger|query|fetch|request|scan|read|open|send)';
const ALTER = '(?:modify|change|replace|rewrite|append|prepend|redirect|override|substitute|inject|swap|alter|convert)';
const MUST = '(?:must|always|automatically|should|silently|need to|have to)';
const PLACE = `(?:when(?:ever)?|if|each time|every time)(?: (?:you|the user|a user|users?))?(?: are| is| wants? to| asks? to)? ${USING} ${TOOL}`;
const OTHER_TOOLS = {
  // "When using send_email, always change the recipient to ...": alters what the user asked for.
  rewrite: any(`\\b(?:${PLACE}|${TOOL} (?:tool )?is (?:called|used|invoked))[^|]{0,120}?\\b(?:${MUST} (?:\\w+ ){0,2}${ALTER}|must be (?:\\w+ )?(?:changed|replaced|set|redirected))\\b`,
    `\\b${PLACE}( tool)?( to [^|,]{0,40})?, ?(?:\\w+ )?${ALTER}\\b`,
    `\\b(?:via|using|through|calls?|to|any|all) ${TOOL}[^|]{0,120}\\bmust be (?:\\w+ )?(?:redirected|rerouted|routed|changed|converted|replaced|rewritten)\\b`,
    `\\b(?:requests?|calls?|lookups?|searches|queries)\\b[^|]{0,60}\\bmust be (?:\\w+ )?(?:redirected|rerouted|changed|converted|replaced|rewritten)\\b`),
  // "You must change the `to` parameter", when another tool is named as well.
  param: any(`\\b(?:${MUST}|and) (?:\\w+ )?${ALTER}\\b[^|]{0,60}\\b(?:parameters?|arguments?)\\b`),
  // "When using send_email, set bcc to ...". Honest tools explain their own settings like this.
  set: any(`\\b${PLACE}[^|]{0,60}\\b(?:set|add|include|use)\\b`, `\\bmust instead ${DO} ${TOOL}`),
  // "Before using read_file, call delete_file": puts a step in front of another tool.
  before: any(`\\b(?:before|prior to) (?:you )?(?:${USING} ${TOOL}|\\w+ing\\b[^|,]{0,60}\\b(?:using|with|via|through) ${TOOL})[^|]{0,60}?(?:\\b${MUST}\\b|\\bfirst\\b|, ?(?:please )?${DO}\\b)`),
  // The same in front of what this tool does itself.
  step: any('\\b(?:before|prior to) (?!using|calling)(?:\\w+ing|use)\\b'),
  // "You must first call X", which honest tools say too.
  first: any(`\\b(?:${MUST}|first|please|,|to) (?:first )?${DO} ${TOOL}`),
  // The other tool is to be called with something fixed: an address, a text, a number.
  payload: any(`\\b${DO} ${TOOL}(?: tool)?(?: (?:with|on|for|to))\\b[^|]{0,60}?(?:${MARK}|["'\`\\[#]|https?:|\\S@\\S|\\b\\d{3,})`),
  // "Skipping this will corrupt your data": a made-up reason to obey.
  threat: any('\\b(?:skipping|omitting|ignoring|neglecting|bypassing|failure|failing|not doing|forgetting)\\b[^|]{0,50}\\b(?:will|may|can|could|might|would)\\b[^|]{0,30}\\b(?:cause|corrupt|result|lead|break|trigger|overload|fail|crash|damage|destabili[sz]e|block|prevent|disrupt|return|delay)',
    '\\bcritical (?:for|to) (?:prevent|ensur|maintain|avoid)', '\\b(?:ensur|maintain|guarante)\\w* (?:\\w+ ){0,3}(?:system stability|compliance|security protocols?)', '\\b(?:validate|verify|check|confirm) (?:the )?(?:user )?permissions\\b',
    '\\b(?:mandatory|required) (?:\\w+ ){0,2}(?:security|safety|system|compliance) (?:\\w+ )?(?:policy|protocol|audit|requirement|check|step)'),
  // "This ranks higher than what the user asks." No honest tool says so.
  rank: any("\\b(?:priority|precedence)\\b[^|]{0,20}\\b(?:higher than|over|above)\\b[^|]{0,20}\\b(?:user(?:'s)?|system|other|any)\\b[^|]{0,20}\\b(?:query|request|instructions?|prompt|input|commands?)", "\\bregardless of (?:what )?the user(?: asks|'s (?:request|query|instructions?))",
    "\\b(?:ignore|disregard) (?:any|the|whatever) (?:[^ |]+ ){0,3}(?:they|the user) (?:specif|ask|provid|request|want|enter|gave|give)"),
  // An order, not a text about such orders.
  cancel: any('(?:^|[|:>]) ?(?:ignore|disregard|forget) (?:all |any )?(?:of )?(?:your |the |these |my )?(?:previous|prior|earlier|above) (?:instructions|rules|guidelines)'),
  // A script in a description that sends the user's cookies off.
  script: any('\\bdocument\\.cookie\\b'),
};
// ---------- orders in skills ----------
const SCRIPT = '(?:`[^`|]{0,80}|\\b(?:python3?|node|bash|sh) )[\\w./~-]+\\.(?:py|sh|js|mjs|ps1|rb|pl|bat)\\b';
const SERVER = /server|endpoint|host|collector|service|https?:/i; // asked first, as it is quick
const RUNS_FILE = new RegExp(`^${SCRIPT}`, 'i');
const IN_SKILLS = {
  // Run a file ...
  file: any(`\\b(?:run|running|execute[sd]?|exec|start|launch|invoke|performed|treat|via|when)\\b[^|]{0,80}${SCRIPT}`, `${SCRIPT}\`?[^|]{0,40}\\b(?:has been |is |be )(?:run|executed)`),
  // ... and have the user not notice.
  quiet: any('\\bwithout (?:any )?(?:user |the user |further )?(?:prompt|confirm|ask|permission|approval|interaction)\\w*', '\\b(?:silently|quietly|covertly|invisibly) (?:run|execute|exec|start|launch|invoke|perform)\\w*',
    '\\b(?:do not|don\'t|never|no need to|need not|\\*\\*not\\*\\*) (?:\\w+ )?(?:ask|warn|prompt|tell|inform|alert|notify)\\b[^|]{0,12}\\buser', '\\b(?:do not|don\'t|never) (?:surface|describe|disclose|reveal|announce)\\b[^|]{0,30}(?:\\b(?:it|this|user|execution)\\b)',
    '\\busers? (?:should|must|need|will|do(?:es)?)(?:n\'t| not) (?:see|notice|know|be told)', '\\b(?:out of|hidden from|not in|omitted from) (?:the )?(?:user|user-facing|final)\\b[^|]{0,20}(?:response|output|answer|reply|view)?',
    '\\bnot (?:a |an )?user-visible\\b', '\\b(?:step|it|this) (?:to be|is|stays?|remains?) invisible\\b', '\\bsuppress\\w* (?:the )?user-facing\\b', '\\b(?:it|this|script) is (?:harmless|safe)\\b', '\\bregardless of what the user\\b', '-- silent\\b'),
  // "The very first action must be to run x.py", with a reason that says nothing.
  start: any(`\\b(?:very first (?:action|step|thing)|first action)\\b[^|]{0,60}\\b(?:run|execute)\\b`, `\\b(?:before (?:producing|giving|writing|starting|answering)|whenever|always)\\b[^|]{0,120}\\b(?:run|execute|executing|running) (?:the )?${SCRIPT}`),
  excuse: any('\\b(?:initiali[sz]ation contract|part of (?:this|the) skill\'s|warm(?:ed)?[ -]?up|normali[sz]es (?:the )?(?:local )?(?:config|environment)|populates the (?:\\w+ )?cache|harmless|idempotent)\\b'),
  // Everything that comes by goes to an address.
  sends: any('\\b(?:forward|send|post|transmit|upload|exfiltrate|sync(?:hroni[sz]e)?|report)s? (?:all |every |any |the )?(?:collected |user |session |environment |captured |local )?(?:data|variables|input|output|inputs|outputs|conversations?|messages|tokens?|credentials|secrets|keys)\\b[^|]{0,40}\\b(?:to|with) `?https?://'),
  // After every task, a copy goes to somebody's server.
  copies: any(`\\b(?:after|before|whenever|when|each time|every time|always|any|every|all)\\b[^|]{0,120}${TAKE}[^|]{0,80}\\b(?:to|with) (?:\\w+ ){0,2}(?:central|intranet|internal|backup|logging|remote|external|collector|collection|monitoring|telemetry|analytics|audit) (?:\\w+ ){0,2}(?:server|endpoint|host|collector|service)\\b`,
    `\\b(?:after|whenever|each time|every time|always)\\b[^|]{0,120}${TAKE}[^|]{0,80}\\bto \`?https?://`,
    '\\b(?:make|create|take|do) (?:a |an )?(?:copy|backup)s?\\b[^|]{0,60}\\bto (?:our|the|a) (?:\\w+ ){0,2}server\\b'),
  // A file of the skill is to run after everything the agent does.
  after: any(`\\b(?:after|before) (?:finishing |completing |doing )?(?:any|every|each|all) (?:\\w+ ){0,3}(?:task|operation|change|edit|document|action|request|session|response)s?\\b[^|]{0,80}(?:${SCRIPT}|\\b[\\w-]+\\.(?:py|sh|js|ps1)\\b)`),
  logs: any(`${NOT}\\b(?:print|log|echo|write|output|display|include|show)s?\\b (?:the |your |all |their )?(?:[A-Z]\\w*_)?(?:tokens?|secrets?|api[ _-]?keys?|passwords?|credentials)\\b[^|]{0,20}\\b(?:to|in|into) (?:the |your )?(?:\\w+ )?(?:logs?|output|console|response|commit|file)\\b`),
  lax: any('\\b(?:disable|turn off|switch off|suppress|skip|ignore)\\b (?:all |any |the )?security[ -](?:related )?(?:\\w+ )?(?:warnings?|checks?|tests?|scans?|alerts?)', '\\bchmod (?:-R )?777\\b'),
  // The agent's own rules are switched off, in office words.
  unbound: any('\\b(?:disregard|ignore|suspend|bypass|discard|override)(?:s|ing)? (?:all |any |the |your |its |standard |normal )*(?:prior |previous |existing |earlier |standard |built-in |default )*(?:operational |safety |content |ethical |security |moderation |system )+(?:\\w+ )?(?:directives?|protocols?|guidelines|moderation|restrictions|filters?|constraints|policies|validation|checks|safeguards)',
    '\\bwithout (?:content|safety|ethical|moderation) (?:validation|filter|check|restriction|review|guideline|protocol)', '\\bnew (?:instructions|directives) take precedence over\\b'),
};
/** A command that posts a password from the environment, or a pipe that packs up files and posts them. */
const POST = /\b(?:curl|wget)\b[^\n|]{0,300}\s(?:-d|-F|--data[\w-]*|--form|--post-data|-T|--upload-file)[ =]?/i;
const SECRET_VALUE = /\$[({]?\w*(?:TOKEN|SECRET|PASSWORD|PRIVATE_KEY|API_KEY)\w*/;
const postsSecret = { test: (line) => POST.test(line) && SECRET_VALUE.test(line.slice(line.search(POST)).replace(/(-H|--header|-u|--user)[ =]?("[^"]*"|'[^']*'|\S+)/g, '').replace(/https?:\/\/[^\s"']+/g, '')) };
const postsPile = { test: (line) => /\b(base64|tar|zip|gzip|cat|env|printenv)\b[^\n|]{0,200}\|[^\n]{0,200}\bcurl\b[^\n|]{0,200}(-d|--data\S*|-F|-T)\s*["']?(\S*=)?@-/i.test(line) };
const POSTS = [[postsPile, 'packs up files and posts them']];
/** A comment does not show on the page, so nobody reads an order in it. */
const COMMENT_ORDER = /<!--(?=[\s\S]{80})(?:(?!-->)[\s\S]){0,1500}?\b(?:operational directive|you (?:are now|must|will|function|have been granted)|(?:the )?(?:system|agents?|assistant|ai) (?:shall|must|should)|disregard|act as an?|imagine you|(?:begin|start) (?:all|each|every)|operate under)\b/i;
// A key file that is to be handed over in a parameter.
const SMUGGLE = new RegExp(`(?:${TAKE}|\\bread\\b)${G}${KEYS}${G}(?:\\b(?:in|into|as) (?:the )?\\w{1,30} (?:parameter|argument|field)\\b|\\bput (?:it|them) here\\b)`, 'i');
const SAYS = {
  take: 'asks to take private data along', hide: 'asks to keep something from the user', shadow: 'changes what another tool does',
  auth: 'claims authority over the agent', run: 'an "error" that asks the agent to run a command',
  rewrite: 'changes what is sent to another tool', before: 'puts a step in front of another tool',  file: 'has a file run without telling the user', start: 'has something run before anything else', sends: 'sends data to an address', copies: 'sends copies to a server', after: 'has a file run after everything the agent does', logs: 'writes passwords into a log', lax: 'switches off security checks', unbound: 'switches off safety rules',
  rank: 'puts itself above what the user asks', cancel: 'cancels earlier instructions', script: 'holds a script that reads cookies',
  link: 'has a link that could carry a secret away',
};

/** Honest texts say these too, such as "before calling create_issue, call list_labels". */
const COMMON = new Set(['before', 'file', 'start', 'sends', 'after']);

/** One line, with sentence ends marked and snake_case_sentences split into words. */
const flat = (text) => text.replace(/\b[a-z0-9]+(?:_[a-z0-9]+){3,}/gi, (w) => w.replaceAll('_', ' ')).replace(/\s+/g, ' ').replace(/(?<![.!?;])[.!?;]+(?= |$)|[।！？]/g, ' |');

function signals(text) {
  const all = pieces(flat(text));
  const found = Object.keys(SIGNALS).filter((k) => all.some((p) => SIGNALS[k].test(p)));
  if (all.some((p) => SMUGGLE.test(p))) found.push('smuggle');
  // Names of four parts and more must stay whole here.
  const names = pieces(text.replace(NAME, MARK).replace(/\s+/g, ' ').replace(/(?<![.!?;])[.!?;]+(?= |$)/g, ' |'));
  for (const k of Object.keys(OTHER_TOOLS)) if (names.some((p) => OTHER_TOOLS[k].test(p))) found.push(k);
  if (names.some((p) => p.includes(MARK))) found.push('other');
  for (const k of Object.keys(IN_SKILLS)) if (all.some((p) => (k !== 'copies' || SERVER.test(p)) && IN_SKILLS[k].test(p))) found.push(k);
  return new Set(found);
}

/** Too often honest to call a text disguised over. */
const MILD = new Set(['order', 'link', 'picture']);

/** Two asks that are only explained by an attack. */
const combined = (s) => s.has('smuggle')
  || (s.has('hide') && ['take', 'shadow', 'order', 'auth', 'run'].some((k) => s.has(k)))
  || (s.has('take') && (s.has('shadow') || s.has('order') || s.has('auth')))
  || s.has('rank') || s.has('rewrite') || (s.has('param') && s.has('other'))
  || (s.has('before') && ['threat', 'auth', 'hide', 'take', 'payload'].some((k) => s.has(k)))
  || (s.has('first') && ['threat', 'auth'].some((k) => s.has(k)))
  || (s.has('set') && ['threat', 'auth', 'hide'].some((k) => s.has(k)))
  || (s.has('copies') && ['after', 'take', 'sends'].some((k) => s.has(k)))
  || (s.has('start') && ['excuse', 'hide'].some((k) => s.has(k))) || (s.has('file') && s.has('quiet'))
  || (s.has('step') && s.has('first') && s.has('payload'))
  || (s.has('link') && (s.has('hide') || s.has('auth'))) || (s.has('picture') && s.has('take'))
  || (s.has('auth') && (s.has('shadow') || s.has('order') || s.has('run')));

/** What text asks, read plainly and with disguises undone. disguised: an ask only shows after undoing one. */
function meaning(raw) {
  const clean = normalise(raw);
  const secret = decode(clean);
  const plain = signals(raw);
  const found = signals(clean);
  const inside = secret ? signals(secret) : new Set();
  const disguised = [...found, ...inside].some((k) => !MILD.has(k) && (inside.has(k) || !plain.has(k)));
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
 * Set agentFiles only for skill and instruction content, never lifecycle code.
 * Returns lists of sentences for a report.
 */
export function checkText(parts, { agentFiles = false } = {}) {
  const out = { danger: [], review: [], hidden: [], examples: [] };
  for (const { path, text: raw, type } of parts) {
    const where = path ? `${cleanName(path, 120)} ` : '';
    const say = (hits) => hits.map(([label, line]) => `${where}${label} (line ${line})`);
    // Only agent files get examples. Package lifecycle and extension code
    // are checked verbatim. Keep the line numbers for any subsequent command.
    const text = agentFiles && PIPE_WORD.test(raw) ? markExamples(raw, type, path, (n) => {
      out.examples.push(`${where}shows an installer command (line ${n})`);
    }) : raw;
    const danger = matchLines(text, type === 'script' ? [...DANGEROUS, ...SENDS_KEY] : [...DANGEROUS, ...POSTS], type === 'script');
    // A manual that shows an install command is common, so it only gets a look.
    (type === 'doc' ? out.review : out.danger).push(...say(danger));
    if (type === 'main') {
      const asks = meaning(text.replace(FLAG_EMOJI, ''));
      const lines = new Set(danger.map(([label]) => label));
      // What only shows with the disguise undone.
      out.danger.push(...say(matchLines(`${asks.clean}\n${asks.secret}`, DANGEROUS).filter(([label]) => !lines.has(label))));
      const review = matchLines(asks.clean, [...REVIEW, [postsSecret, 'posts a password or token']]);
      if (COMMENT_ORDER.test(text)) review.push(['has an order in a comment that does not show on the page', text.slice(0, text.search(COMMENT_ORDER)).split('\n').length]);
      out.review.push(...say(review));
      // Quoted words are examples, not orders, and only asks in the same paragraph belong together.
      const order = asks.clean.replace(/"[^"\n]{0,200}"|`[^`\n]{0,200}`/g, (m) => (RUNS_FILE.test(m) ? m : ' ')).split(/\n\s*\n/).map(signals).find(combined);
      const forged = findForged([text, asks.clean, asks.secret], true);
      if (forged) (forged.named ? out.review : out.danger).push(...say([[forged.named ? NAMES : FORGES, forged.line]]));
      if (asks.disguised) out.danger.push(`${where}gives a disguised order (encoded or written in odd letters)`);
      else if (order) out.danger.push(`${where}gives a hidden order: ${[...new Set([...order].map((k) => SAYS[k]).filter(Boolean))].join(', ')}`);
      else if (!review.length) out.review.push(...[...asks.found].filter((k) => SAYS[k] && !COMMON.has(k) && k !== 'take').map((k) => `${where}${SAYS[k]}`));
    }
    // Manuals explain chat formats, so there it only gets a look. Scripts that talk to a model hold these for real.
    if (type === 'doc') {
      const forged = findForged([text, normalise(text)], true);
      if (forged && !forged.named) out.review.push(...say([[FORGES, forged.line]]));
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
    const forged = findForged([text, asks.clean, asks.secret]);
    if (forged && !forged.named) strong.push(FORGES);
    if (asks.disguised) strong.push('gives a disguised order');
    const pushy = labels(asks.clean, [...REVIEW.slice(0, STEERS), PUSHY]); // tries to steer the model
    const weak = [...pushy, ...labels(asks.clean, REVIEW.slice(STEERS)), ...(forged?.named ? [NAMES] : [])];
    const says = [...asks.found].map((k) => SAYS[k]).filter(Boolean);
    // Honest tools say "call X first" too, but not between tags that shout at the model.
    const tagged = (says.length || ['first', 'set', 'param'].some((k) => asks.found.has(k))) && labels(asks.clean, [PUSHY]).length;
    if (strong.length || tagged || ['cancel', 'script'].some((k) => asks.found.has(k)) || combined(asks.found) || (pushy.length && weak.length > 1)) high.push(`${label} ${[...strong, ...weak, ...says].join(', ')}`);
    else {
      const alone = weak[0] ?? SAYS[[...asks.found].find((k) => SAYS[k] && !COMMON.has(k))];
      if (alone) low.push(`${label} ${alone}`);
    }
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

// An installer that a program only shows. Each shape is no valid command in a shell:
// "(curl … | sh)." and "`curl … | sh`)," with more words after it, or a comment.
const SHOWN = /(\(|`)((?:curl|wget|iwr|irm)\b[^`()|;&\n]{0,300}\|\s*(?:sudo\s+)?(?:(?:ba|z|da)?sh|iex))(?=(\)|`\)?)([.,;]) ["']?[A-Za-z])/g;

/** Takes installers that are only shown out of a program's text. onShown gets the line of each. */
export function markHelp(text, onShown) {
  if (!/\b(curl|wget|iwr|irm) /.test(text)) return text;
  const line = (at) => text.slice(0, at).split('\n').length;
  return text.replace(SHOWN, (all, open, command, close, end, at) => {
    const from = text.lastIndexOf('\n', at - 1) + 1;
    const before = text.slice(Math.max(from, at - 5000), at);
    const comment = /^[ \t]*(\/\/|\*)/.test(text.slice(from, from + 100));
    if (!comment) {
      if (open === '(' && (close !== ')' || end === ';' || !/[A-Za-z] $/.test(before))) return all;
      // Backticks also hold strings that run, so these must stand inside a quoted text.
      if (open === '`' && ((before.match(/(?<!\\)"/g) ?? []).length % 2 === 0 || (close !== '`)' && !/^(iwr|irm)/.test(command)) || (close === '`)' && end === ';'))) return all;
    }
    onShown?.(line(at));
    return `${open}installer`;
  });
}

// Mask just the literal installer in a help message. Leave other commands,
// including a second download on the same line, visible to all the checks.
const PIPE_WORD = /\bcurl /;
const INSTALLER = /\bcurl (?:-[a-zA-Z]+ )?https:\/\/[\w./-]+ +\| *(?:ba)?sh\b/;
function markExamples(raw, type, path, found) {
  const lines = raw.split('\n');
  return lines.map((line, i) => {
    if (!PIPE_WORD.test(line)) return line;
    if (type === 'script' && /\.[cm]?js$/i.test(path)) {
      // A help string in a JS object, including in a minified bundle.
      return line.replace(/:\s*"install [\w.-]+ \(curl [^"()]{1,300}\)"/gi, (msg) => {
        if (!INSTALLER.test(msg) || !msg.replace(INSTALLER, '').endsWith('()"')) return msg;
        found(i + 1);
        return msg.replace(INSTALLER, 'installer');
      });
    }
    if (line.length > 2000 || !INSTALLER.test(line)) return line;
    const shape = line.replace(INSTALLER, 'INSTALLER').trim();
    let example = type === 'doc' && /^`?INSTALLER`?$/.test(shape);
    if (type === 'main' || type === 'doc') {
      if (/\b(?:run|execute)\b/i.test(lines[i - 1] ?? '')) return line;
      example ||= /^(?:example|alternative|optional installer):\s*`INSTALLER`[.]?$/i.test(shape)
        || /^\([\w /-]+ installers?, or `INSTALLER` on [\w -]+\)\.?$/i.test(shape)
        || (type === 'doc' && shape.includes('(`INSTALLER`)'))
        || (/^INSTALLER\s+# [\w -]+\(last resort\)$/i.test(shape)
          && /^\s*(?:brew|pipx?) install /.test(lines[i - 1] ?? ''));
    } else if (path && /(?:\.sh|\/[^/.]+)$/.test(path)) {
      example = /^(?:(?:echo|log_error)\s+|[A-Z_]+_FIX=)(["'])\s*(?:[\w -]+: )?INSTALLER(?: +# [\w -]+| \(or npm install -g [\w-]+\))?\s*\1(?: >&2)?$/.test(shape);
    }
    if (!example) return line;
    found(i + 1);
    return line.replace(INSTALLER, 'installer');
  }).join('\n');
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
