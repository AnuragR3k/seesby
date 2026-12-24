// The company's rules as they travel: the text of the policy, and of the team's list when it
// needs one. The server reads them from files, and each computer keeps the copy it was given.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CATALOG_FILE } from './catalog.js';
import { PolicyError, readPolicy } from './policy.js';
import { cleanName } from './util.js';

const text = (v) => (typeof v === 'string' ? v : null);

/** { policy, catalog } as text, checked. Returns { policy, catalog, id, rules: from readPolicy }. */
export function openRules(d, name) {
  const [policy, catalog] = [text(d?.policy), text(d?.catalog)];
  if (policy === null) throw new PolicyError(`${cleanName(name, 400)}: there are no rules in it.`);
  return { policy, catalog, id: createHash('sha256').update(JSON.stringify([policy, catalog])).digest('hex'), rules: readPolicy(policy, name, () => catalog) };
}

/** Rules from a policy file, with the team's list from the same folder. */
export function rulesFromFile(file) {
  let policy;
  try {
    policy = fs.readFileSync(file, 'utf8');
  } catch {
    throw new PolicyError(`Cannot read ${cleanName(file, 400)}.`);
  }
  const list = path.join(path.dirname(file), path.basename(CATALOG_FILE));
  return openRules({ policy, catalog: fs.existsSync(list) ? fs.readFileSync(list, 'utf8') : null }, file);
}

export const teamRulesPath = (home) => path.join(home, '.seesby', 'team-rules.json');

/** The rules this computer was given, or null. Damaged ones stop the scan: skipping them would look like "all fine". */
export function savedRules(home) {
  const file = teamRulesPath(home);
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new PolicyError(`Cannot read your company's rules in ${file}.`);
  }
  let d;
  try {
    d = JSON.parse(raw);
  } catch {
    throw new PolicyError(`Your company's rules in ${file} are damaged. Run "seesby send" to get them again.`);
  }
  return { ...openRules(d, file), from: cleanName(text(d.from) ?? 'your company', 200) };
}

/** Keep the rules a server gave, or with null drop those kept before. */
export function keepRules(home, given, from) {
  const file = teamRulesPath(home);
  if (!given) return fs.rmSync(file, { force: true });
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ from, policy: given.policy, catalog: given.catalog }, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
}
