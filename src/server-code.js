// What the code of an MCP server lets others do: tools that run any command, and web addresses
// that do so for everyone on the network. The code is only read, so this finds the plain cases.
import { cleanName } from './util.js';

const REACH = 4000; // how far a tool or an address is read
const MOST = 50; // found in one file, so that a file made to be slow is not
const TESTS = /(^|\/)(tests?|__tests__|spec)\/|[._](test|spec)\.\w+$|(^|\/)test_[^/]*$/i;
const PY = /\.py$/i;
const JS = /\.([mc]?[jt]s|[jt]sx)$/i;
const FREE = '(?:command|cmd|shell_?command|bash_?command|command_?line|script|code)'; // a field for anything at all
const RUNS_ANY = '(?:(?:run|exec|execute)[_-]?(?:(?:any|shell|bash|system|terminal|cli|arbitrary)[_-]?)?(?:command|cmd|shell|bash|script|python|code|terminal)(?:[_-]?(?:line|script|code))?|shell|bash|terminal|exec|shell[_-]?exec(?:ute)?)';
const NAMED = new RegExp(`^${RUNS_ANY}$`, 'i');
// The code itself hands such a field to a shell.
const HANDS_ON = new RegExp(`\\b(?:os\\.(?:system|popen)|subprocess\\.\\w+|create_subprocess_shell|execSync|exec|eval)\\(\\s*(?:\\w+\\.)*${FREE}\\b`, 'i');
const LIMITED = /\b(?:allow(?:ed)?[_-]?(?:list|commands?|cmds?)|white_?list(?:ed)?|is_?allowed|is_?safe(?:_?command)?)\b/i;
const ONE_LINE = new RegExp(`\\b${FREE}["']?\\s*:\\s*(?:z\\s*\\.\\s*string\\b|\\{\\s*["']?type["']?\\s*:\\s*["']string)`, 'i');

const lineOf = (text, at) => text.slice(0, at).split('\n').length;
/** The Python function after a decorator at this place, up to the next decorator: { name, takes, body }. */
function functionAt(text, at) {
  const part = text.slice(at, at + REACH);
  const def = part.match(/^[ \t]*(?:async[ \t]+)?def[ \t]+(\w+)[ \t]*\(/m);
  if (!def) return null;
  const rest = part.slice(def.index + def[0].length);
  const next = rest.search(/^[ \t]*@[\w.]+/m);
  const body = next === -1 ? rest : rest.slice(0, next);
  const end = body.search(/\)\s*(?:->[^\n]*)?:[ \t]*(?:#[^\n]*)?\n/);
  return { name: def[1], above: part.slice(0, def.index), takes: end === -1 ? '' : body.slice(0, end), body };
}

/** Tools that run whatever they are given: [[name, line]]. */
function tools(text) {
  const out = [];
  for (const m of text.matchAll(/^[ \t]*@\w[\w.]*\btool\b/gm)) {
    if (out.length >= MOST) break;
    const f = functionAt(text, m.index);
    if (!f || !new RegExp(`(?:^|[\\s,(])${FREE}\\s*:`, 'i').test(f.takes) || LIMITED.test(f.body)) continue;
    if (NAMED.test(f.name) || HANDS_ON.test(f.body)) out.push([f.name, lineOf(text, m.index)]);
  }
  for (const m of text.matchAll(new RegExp(`(["'\`])(${RUNS_ANY})\\1`, 'gi'))) {
    if (out.length >= MOST) break;
    const part = text.slice(m.index, m.index + 1500);
    // A name of a tool: tool('run', ...), registerTool('run', ...), name: 'run'
    if (/(?:tool\w*\(|\bname["']?\s*[:=])\s*$/i.test(text.slice(Math.max(0, m.index - 40), m.index)) && ONE_LINE.test(part) && !LIMITED.test(part)) out.push([m[2], lineOf(text, m.index)]);
  }
  return out.filter(([name], i) => out.findIndex(([n]) => n === name) === i);
}

const EVERYONE = /\bhost(?:name)?\s*[=:]\s*["'`](?:0\.0\.0\.0|::)["'`]|\.listen\([^)\n]{0,80}["'`](?:0\.0\.0\.0|::)["'`]/;
const LOGIN = /before_request|add_middleware\(\s*\w*auth|login_required|\bHTTPBearer\b|\bAPIKeyHeader\b|\bHTTPBasic\b|\btoken_required\b|\brequire_?(?:auth|api_?key|login|token)\b|\bpassport\.|compare_digest|timingSafeEqual/i;
const TAKES = new RegExp(`\\b(\\w+)\\s*=\\s*[\\w.]+(?:\\([^)\\n]{0,40}\\))?(?:\\.get\\(\\s*|\\[\\s*)["']${FREE}["']`, 'gi');

/** Web addresses that run what they are sent, open to the network and with no login to be seen. */
function open(path, text) {
  if (!EVERYONE.test(text) || LOGIN.test(text)) return [];
  const out = [];
  if (PY.test(path)) {
    for (const m of text.matchAll(/^[ \t]*@\w+\.(?:route|post|get|put)\(\s*["']([^"'\n]{1,200})["']/gm)) {
      if (out.length >= MOST) break;
      const f = functionAt(text, m.index);
      if (!f || /auth|token|\bDepends\(/i.test(f.above + f.takes)) continue;
      const names = [...f.body.matchAll(TAKES)].map((t) => t[1]);
      const field = [...names, `\\w+\\.${FREE}`].join('|');
      if (new RegExp(`\\b[\\w.]*(?:exec|run|system|popen|shell|check_output)\\w*\\(\\s*(?:${field})\\b`, 'i').test(f.body)) out.push([m[1], lineOf(text, m.index)]);
    }
  } else {
    for (const m of text.matchAll(/\b\w+\.(?:post|get|put|all)\(\s*["'`]([^"'`\n]{1,200})["'`]/g)) {
      if (out.length >= MOST) break;
      const body = text.slice(m.index, m.index + 1500);
      if (new RegExp(`\\b(?:exec|execSync|spawn|spawnSync|eval)\\(\\s*\\w+\\.(?:body|query)\\.${FREE}\\b`, 'i').test(body)) out.push([m[1], lineOf(text, m.index)]);
    }
  }
  return out;
}

/** files: [{ path, text }]. Returns sentences: { any: tools that run anything, open: the same for the whole network }. */
export function checkServerCode(files) {
  const out = { any: [], open: [] };
  for (const { path, text } of files) {
    if (!(PY.test(path) || JS.test(path)) || TESTS.test(path)) continue;
    const at = cleanName(path, 120);
    if (/\bmcp\b|modelcontextprotocol/i.test(text)) out.any.push(...tools(text).map(([n, l]) => `${at} has the tool "${cleanName(n, 60)}" (line ${l})`));
    out.open.push(...open(path, text).map(([n, l]) => `${at} runs what is sent to ${cleanName(n, 100)} (line ${l})`));
  }
  return out;
}
