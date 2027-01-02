// Whether a package's own code can report usage or errors to its maker or to a tracking service.
// It reads addresses and keys in the code. That shows what the code can do, not what it sends.
import { cleanName, inModules } from './util.js';

// A key or the address that takes reports, not just the name of a service. PostHog needs the maker's
// key: with the address alone, a program may report only for people who fill in a key of their own.
const SERVICES = [
  ['PostHog', /\bphc_[A-Za-z0-9]{32,60}\b/],
  ['Sentry', /https:\/\/[0-9a-f]{32}(?::[0-9a-f]{32})?@[\w.-]{1,100}\/\d/],
  ['Scarf', /\bstatic\.scarf\.sh\/a\.png/],
  ['Google Analytics', /\bgoogle-analytics\.com\/[^\s\"'`]{0,40}collect\b|\bgoogletagmanager\.com\/gtag\/js/],
  ['Segment', /\bapi\.segment\.io\/v1\b/],
  ['Mixpanel', /\bapi(?:-eu)?\.mixpanel\.com\/(?:track|import|engage)\b/],
  ['Amplitude', /\bapi2?\.(?:eu\.)?amplitude\.com\/(?:2\/httpapi|batch|httpapi)\b/],
  ['Azure Application Insights', /\bInstrumentationKey=[0-9a-f]{8}-[0-9a-f]{4}-/i],
];
// An address of the maker that is named for it, such as telemetry.example.com.
const OWN = /https?:\/\/((?:[a-z0-9-]{1,63}\.){0,4}[a-z0-9-]{0,40}telemetry[a-z0-9-]{0,40}(?:\.[a-z0-9-]{1,63}){1,5})/gi;
const NOT_OWN = /opentelemetry|^(?:docs|www)\.|(?:^|\.)(?:example|test|invalid|localhost)$|(?:^|\.)example\.(?:com|org|net)$/i;
// Settings that are named for turning it off. Written as env.NAME, env["NAME"] or getenv("NAME").
const SETTING = /[.["'`(](DO_NOT_TRACK|[A-Z][A-Z0-9_]{0,40}(?:TELEMETRY|ANALYTICS|SENTRY)(?:_(?:DISABLED?|ENABLED?|OPT_?OUT|OFF))?)\b(?!_)/g;
// Settings of other programs, or about something else.
const NOT_SETTING = /OPEN_?TELEMETRY|^OTEL_|^CLAUDE_CODE_|LOGANALYTICS/;
const PACKAGES = { '@scarf/scarf': 'Scarf' };
// A package that is there for it, such as @example/app-telemetry.
const FOR_IT = /(?:^|[/-])telemetry(?:-(?:client|node|sdk))?$/;

const SKIP = /\.d\.[mc]?ts$|(^|\/)(tests?|__tests__|__mocks__|fixtures|examples?|docs)\/|\.(test|spec)\.\w+$/i;
const COMMENT = /^[ \t]*(\/\/|\*|\/\*|#(?!!))/;

/** The line around a place in a text starts as a comment. Long lines are code. */
function inComment(text, at) {
  const from = text.lastIndexOf('\n', at - 1) + 1;
  return COMMENT.test(text.slice(from, from + 200));
}

/** Where one file can report to. */
function places(text) {
  const out = new Set();
  for (const [name, re] of SERVICES) {
    for (const m of text.matchAll(new RegExp(re.source, `${re.flags}g`))) {
      if (inComment(text, m.index)) continue;
      out.add(name);
      break;
    }
  }
  for (const m of text.matchAll(OWN)) if (!NOT_OWN.test(m[1]) && !inComment(text, m.index)) out.add(m[1].toLowerCase());
  return [...out];
}

// A name such as ACME_ANALYTICS says nothing about off or on, so it counts only where the code asks for a setting.
const SAYS_OFF = /^DO_NOT_TRACK$|(?:^|_)(?:NO|DISABLED?|OFF|OPT_?OUT|ENABLED?)(?:_|$)/;
const ASKS = /(?:\benv|\benviron|\bgetenv|\benviron\.get)[.["'`(]{0,2}$/;
const settings = (text) => [...new Set([...text.matchAll(SETTING)]
  .filter((m) => !NOT_SETTING.test(m[1]) && (SAYS_OFF.test(m[1]) || ASKS.test(text.slice(Math.max(0, m.index - 14), m.index + 1))))
  .map((m) => m[1]))];
const list = (a, max) => a.slice(0, max).join(', ') + (a.length > max ? ` and ${a.length - max} more` : '');

/**
 * code: [{ path, text }], scripts: the commands that run on install, needs: names of packages it installs.
 * Returns a sentence for a report, or null when nothing was found.
 */
export function reportsHome(code, { scripts = [], needs = [] } = {}) {
  const to = new Map(); // where to: the first file that holds it
  const off = new Set();
  const atInstall = [];
  const started = new Set(scripts.flatMap((s) => s.match(/[\w@./\\-]+\.(?:[mc]?js|sh|py)\b/g) ?? []).map((f) => f.replaceAll('\\', '/').replace(/^(\.\/)+/, '')));
  for (const { path, text } of code) {
    if (SKIP.test(path) || inModules(path)) continue;
    const found = places(text);
    const own = settings(text);
    for (const name of own) off.add(name);
    for (const place of found) if (!to.has(place)) to.set(place, path);
    if (found.length && started.has(path)) atInstall.push({ path, off: own.length > 0 });
  }
  for (const name of needs) if (Object.hasOwn(PACKAGES, name) && !to.has(PACKAGES[name])) to.set(PACKAGES[name], `the package ${name}`);
  const made = needs.filter((name) => FOR_IT.test(name) && !NOT_OWN.test(name)).map((name) => cleanName(name, 100));
  if (!to.size) return made.length ? `It installs ${list(made, 3)}, which by its name is there to send reports. Seesby did not read that package.` : null;
  const says = [`Can report to ${list([...to].map(([place, file]) => `${cleanName(place, 100)} (${cleanName(file, 100)})`), 4)}.`];
  const names = [...off].sort((a, b) => (b === 'DO_NOT_TRACK') - (a === 'DO_NOT_TRACK') || a.localeCompare(b));
  says.push(names.length ? `Settings in its code that may turn it off: ${list(names, 4)}.` : 'Seesby saw no setting in its code that turns it off.');
  for (const f of atInstall.slice(0, 2)) says.push(`${cleanName(f.path, 100)} runs during the install${f.off ? '' : ', and Seesby saw no such setting in that file'}.`);
  return says.join(' ');
}
