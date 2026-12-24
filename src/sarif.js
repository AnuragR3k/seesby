// SARIF 2.1.0, the file format GitHub's code scanning reads. GitHub's rules for it:
// https://docs.github.com/en/code-security/reference/code-scanning/sarif-files/sarif-support-for-code-scanning
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { redact, SEVERITIES } from './rules.js';
import { CLIENTS } from './report.js';
import { VERSION, cleanName, sha256, shortName } from './util.js';

const LEVEL = { critical: 'error', high: 'error', medium: 'warning', low: 'note', info: 'note' };
// GitHub: over 9.0 is critical, from 7.0 high, from 4.0 medium, from 0.1 low, 0.0 none.
const SCORE = { critical: '9.5', high: '8.0', medium: '5.5', low: '2.0', info: '0.0' };
const ROOT = '%SRCROOT%'; // the top of the repository

/** Findings of a scan. Files in cwd get a path relative to it, those in the home folder start with "~". */
export function scanSarif(result, { cwd = process.cwd(), minSeverity = 'low' } = {}) {
  const homes = both(result.home);
  const roots = both(cwd).filter((r) => !homes.some((h) => inside(r, h))); // never "me/.claude" for a scan of /home
  const shorten = (p) => {
    for (const r of roots) if (inside(r, p)) return { uri: address(path.relative(r, p) || '.'), uriBaseId: ROOT };
    for (const h of homes) if (inside(h, p)) return { uri: address(path.join('~', path.relative(h, p))) };
    return { uri: pathToFileURL(p).href };
  };
  const tidy = (s) => [...roots.map((r) => [r, '.']), ...homes.map((h) => [h, '~'])].reduce((out, pair) => replaceFolder(out, pair), s);
  return sarif(result.findings, { shorten, tidy, minSeverity });
}

/** Findings of a check. Their paths are relative to the top of the repository already. */
export function checkSarif(result, { minSeverity = 'low' } = {}) {
  return sarif(result.findings, { shorten: (p) => ({ uri: address(p), uriBaseId: ROOT }), tidy: (s) => s, minSeverity });
}

function sarif(findings, { shorten, tidy, minSeverity }) {
  const shown = findings.filter((f) => SEVERITIES.indexOf(f.severity) <= SEVERITIES.indexOf(minSeverity));
  const rules = [...new Map(shown.map((f) => [f.rule, f])).values()].sort((a, b) => a.rule.localeCompare(b.rule));
  const index = new Map(rules.map((f, i) => [f.rule, i]));
  const seen = new Map();
  const results = shown.map((f) => {
    const place = shorten(f.source ?? '.');
    const key = fingerprint(f, place.uri, tidy, shorten);
    const nth = seen.get(key) ?? 0;
    seen.set(key, nth + 1);
    const line = lineOf(f);
    return {
      ruleId: f.rule,
      ruleIndex: index.get(f.rule),
      level: LEVEL[f.severity],
      message: { text: message(f, tidy) },
      locations: [{ physicalLocation: { artifactLocation: place, region: { startLine: line, startColumn: 1, endLine: line, endColumn: 1 } } }],
      partialFingerprints: { primaryLocationLineHash: `${sha256(key).slice(0, 32)}:${nth + 1}` },
    };
  });
  return JSON.stringify({
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: { driver: { name: 'Seesby', semanticVersion: VERSION, informationUri: 'https://www.seesby.com', rules: rules.map(descriptor) } },
      results,
    }],
  }, null, 2);
}

const descriptor = (f) => ({
  id: f.rule,
  shortDescription: { text: f.title },
  fullDescription: { text: `${f.title} (OWASP ${f.owasp}).` },
  help: { text: `Fix: ${f.fix} (OWASP ${f.owasp})` },
  defaultConfiguration: { level: LEVEL[f.severity] },
  properties: { tags: ['security', `OWASP ${f.owasp}`], 'security-severity': SCORE[f.severity] },
});

function message(f, tidy) {
  const name = f.item ? `${shortName(f.item.slice(f.item.indexOf(':') + 1))}: ` : '';
  // "[text](address)" would become a link, and part of this comes from the files checked.
  return cleanName(redact(tidy(`${CLIENTS[f.client] ?? f.client}: ${name}${f.detail}`)), 4000).replace(/\]\(/g, '] (');
}

/**
 * What makes two findings the same one. Line numbers, dates and the place of a hook
 * in its list are left out: they move when something else is edited.
 */
function fingerprint(f, uri, tidy, shorten) {
  const item = f.item?.replace(/^(hook:.*)#\d+\.\d+$/s, '$1') ?? null;
  // Changes are about the item, and SL070 about all servers of an agent.
  const detail = /^SL0(3\d|6\d|70)$/.test(f.rule) ? null : f.detail.replace(/\b(line|Argument|and) \d+/g, '$1');
  return JSON.stringify([f.rule, f.client, uri, f.project ? shorten(f.project).uri : null, f.rule === 'SL070' ? null : item && tidy(item), detail && tidy(detail)]);
}

// Only these are one text file, so only there is a line of the text a line of the file.
const TEXT_ITEM = /^(skill|command|subagent|instructions):/;
const OWN_LINE = /^Found: (?:hidden text at line (\d+)|(?:pipes a download into an interpreter|decodes base64 into a shell|mentions [\w -]+|"[^"]+" wording) \(line (\d+)\))/;

/** The line of the first problem in the file itself, or 1 if it is not known. */
function lineOf(f) {
  const m = TEXT_ITEM.test(f.item ?? '') && f.detail.match(OWN_LINE);
  return m ? Number(m[1] ?? m[2]) : 1;
}

function both(dir) {
  const full = path.resolve(dir);
  try {
    return [...new Set([full, fs.realpathSync.native(full)])];
  } catch {
    return [full];
  }
}

const inside = (dir, p) => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

/** Windows also takes forward slashes, doubled ones and any case. */
export function replaceFolder(text, [dir, short], windows = path.sep === '\\') {
  if (dir === path.parse(dir).root) return text;
  if (windows) {
    const parts = dir.split(/[\\/]+/).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return text.replace(new RegExp(`${parts.join('[\\\\/]+')}(?![\\w-])`, 'giu'), () => short);
  }
  return text.split(dir).reduce((out, rest) => out + (/^[\w-]/.test(rest) ? dir : short) + rest);
}

/** A path as a relative address with forward slashes. */
const address = (p) => p.split(path.sep === '\\' ? /[\\/]/ : '/').map((part) => encodeURIComponent(part.replace(/\p{Cs}/gu, '\ufffd'))).join('/');
