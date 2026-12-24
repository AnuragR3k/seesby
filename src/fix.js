// seesby fix: repairs problems that have one safe answer. It only makes settings
// stricter, and shows what it would do unless told to write.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scan, defaultStatePath } from './scan.js';
import { RULES, redact } from './rules.js';
import { isCalled, needsApprove, place } from './accept.js';
import { CLIENTS } from './report.js';
import { EditError, editText, valueAt } from './edit.js';
import { parseJson, cleanName, tilde } from './util.js';
import { parseToml } from './toml.js';

/** A change if the setting has one of the bad values. to: undefined removes it. */
const when = (data, keys, bad, to) => (bad.includes(valueAt(data, keys)) ? [{ keys, from: valueAt(data, keys), to }] : []);

function codexApprovals(data) {
  const profiles = Object.keys(valueAt(data, ['profiles']) ?? {}).map((name) => ['profiles', name]);
  return [[], ...profiles].flatMap((at) => {
    const found = [...when(data, [...at, 'approval_policy'], ['never'], 'on-request'), ...when(data, [...at, 'sandbox_mode'], ['danger-full-access'], 'workspace-write')];
    return found.length === 2 ? found : []; // one alone is another rule, with more than one answer
  });
}

// What is changed for each rule and agent. The Fix lines in rules.js say the same.
const REPAIRS = {
  SL001: {
    'claude-code': (d) => [['permissions', 'defaultMode'], ['defaultMode']].flatMap((k) => when(d, k, ['bypassPermissions'])),
    codex: codexApprovals,
    copilot: (d) => when(d, ['defaultPermissionMode'], ['allow-all'], 'manual'),
    cursor: (d) => when(d, ['approvalMode'], ['unrestricted'], 'allowlist'),
    windsurf: (d) => [...when(d, ['permission_mode'], ['dangerous', 'bypass']), ...when(d, ['local_tools_bypass_permissions'], [true])],
    vscode: (d) => [
      ...when(d, ['chat.tools.global.autoApprove'], [true]),
      ...when(d, ['chat.permissions.default'], ['autoApprove', 'autopilot']),
      ...when(d, ['chat.defaultConfiguration', 'approvals'], ['allowAll', 'autoApprove']),
    ],
  },
  SL002: { 'claude-code': (d) => when(d, ['skipDangerousModePermissionPrompt'], [true]) },
  SL004: {
    'claude-code': (d) => when(d, ['enableAllProjectMcpServers'], [true], false),
    gemini: (d) => when(d, ['security', 'folderTrust', 'enabled'], [false], true),
    vscode: (d) => when(d, ['security.workspace.trust.enabled'], [false], true),
  },
  SL009: { gemini: (d, f) => when(d, ['mcpServers', f.item?.slice('mcp-server:'.length), 'trust'], [true]) },
};

const repairOf = (f) => REPAIRS[f.rule]?.[f.client];
const formatOf = (file) => (file.endsWith('.toml') ? 'toml' : 'json');
const inside = (dir, p) => p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);

/** The file behind a finding, or an EditError if it is not ours to change. */
export function openTarget(f, home) {
  if (f.scope === 'managed') throw new EditError('your organization manages it');
  const root = f.project ?? (inside(home, f.source) ? home : path.dirname(f.source));
  const real = fs.realpathSync(f.source);
  if (!inside(fs.realpathSync(root), real)) throw new EditError(`it is a link to a file outside ${f.project ? 'the project' : 'its folder'}`);
  const stat = fs.lstatSync(real);
  if (!stat.isFile()) throw new EditError('it is not a normal file');
  if (stat.nlink > 1) throw new EditError('the same file is also kept under another name');
  if (process.getuid && stat.uid !== process.getuid()) throw new EditError('it belongs to another user');
  const bytes = fs.readFileSync(real);
  const text = bytes.toString('utf8');
  if (!Buffer.from(text).equals(bytes)) throw new EditError('it is not UTF-8 text');
  return { real, stat, bytes, text };
}

/**
 * What can be repaired. Nothing is written.
 * Returns { files: [{ source, client, target, text, changes }], refused: [{ source, client, why, rules }], rest: findings for a person }
 */
export function planFixes(findings, home) {
  const byFile = new Map();
  for (const f of findings.filter(repairOf)) byFile.set(f.source, [...(byFile.get(f.source) ?? []), f]);
  const files = [];
  const refused = [];
  for (const [source, list] of byFile) {
    const { client } = list[0];
    try {
      const target = openTarget(list[0], home);
      const format = formatOf(source);
      const data = format === 'toml' ? parseToml(target.text) : parseJson(target.text);
      const changes = new Map();
      for (const f of list) {
        const found = repairOf(f)(data, f);
        if (!found.length) throw new EditError('it changed while Seesby looked at it');
        for (const c of found) changes.set(JSON.stringify(c.keys), { ...c, rule: f.rule });
      }
      const all = [...changes.values()];
      const { text, lines } = editText(target.text, format, all);
      files.push({ source, client, target, format, text, changes: all.map((c, i) => ({ ...c, line: lines[i] })) });
    } catch (e) {
      refused.push({ source, client, why: reason(e), rules: [...new Set(list.map((f) => f.rule))] });
    }
  }
  return { files, refused, rest: findings.filter((f) => !repairOf(f)) };
}

export const reason = (e) => (e instanceof EditError ? e.message : `it could not be read or written${e.code ? ` (${e.code})` : ''}`);

export function writeNew(file, bytes, { mode = 0o600, owner } = {}) {
  const fd = fs.openSync(file, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, bytes);
    if (owner && process.getuid) fs.fchownSync(fd, owner.uid, owner.gid);
    fs.fchmodSync(fd, mode);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/** Makes a new file and its folder. A link inside root must not lead it out of there. */
export function makeFile(file, text, { root, mode }) {
  const dir = path.dirname(file);
  let known = dir;
  while (!fs.lstatSync(known, { throwIfNoEntry: false })) known = path.dirname(known);
  if (!fs.existsSync(known)) throw new EditError('its folder is a broken link');
  const real = fs.realpathSync(known);
  const top = fs.realpathSync(root);
  if ((dir === root || inside(root, dir)) && real !== top && !inside(top, real)) throw new EditError(`its folder is a link to a place outside the ${root === os.homedir() ? 'home folder' : 'project'}`);
  fs.mkdirSync(dir, { recursive: true });
  writeNew(file, text, { mode });
}

/** A new folder for the backups of one run, next to the saved scan. */
export function backupFolder(home, now = new Date()) {
  const dir = path.join(path.dirname(defaultStatePath(home)), 'backups');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(dir).isDirectory()) throw new EditError('the backup folder is a link');
  fs.chmodSync(dir, 0o700);
  return fs.mkdtempSync(path.join(dir, `${now.toISOString().slice(0, 19).replace(/:/g, '-')}-`));
}

/** Puts a planned text in place of a file, all at once, after saving the old one to backup. */
export function writeFix({ source, target: { real, stat, bytes }, text }, backup) {
  writeNew(backup, bytes);
  const tmp = path.join(path.dirname(real), `.${path.basename(real)}.${process.pid}.seesby-tmp`);
  try {
    writeNew(tmp, text, { mode: stat.mode & 0o7777, owner: stat });
    const now = fs.lstatSync(real);
    if (fs.realpathSync(source) !== real || now.ino !== stat.ino || now.mode !== stat.mode || !fs.readFileSync(real).equals(bytes)) throw new EditError('it changed while Seesby looked at it');
    fs.renameSync(tmp, real);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// ---------- the command ----------

const literal = (format, c, value) => {
  const key = c.keys.at(-1);
  return format === 'toml' ? `${key} = ${JSON.stringify(value)}` : `${JSON.stringify(key)}: ${JSON.stringify(value)}`;
};

/** Only the setting itself is shown: the lines around it may hold secrets. */
function changeLines({ format, changes }) {
  return changes.flatMap((c) => {
    const at = c.keys.slice(0, -1).map((k) => cleanName(redact(k))).join(' > ');
    return [
      `  ${c.rule} ${RULES[c.rule].title}`,
      `    line ${c.line}${at ? `, in ${at}` : ''}`,
      `    - ${literal(format, c, c.from)}`,
      ...(c.to === undefined ? [] : [`    + ${literal(format, c, c.to)}`]),
    ];
  });
}

/** The command that puts a backup back, or null when a name is not safe to paste. */
export function undoCommand(backup, file) {
  if ([backup, file].some((p) => cleanName(p, 4000) !== p || (process.platform === 'win32' && /["%]/.test(p)))) return null;
  if (process.platform === 'win32') return `copy /Y "${backup}" "${file}"`;
  const quote = (p) => `'${p.replace(/'/g, "'\\''")}'`;
  return `cp ${quote(backup)} ${quote(file)}`;
}

/** Narrows findings like accept does. Returns { list } or { error }. */
function pick(findings, [id, ...names], home, command) {
  if (!id) return { list: findings };
  const rule = id.toUpperCase();
  if (!Object.hasOwn(RULES, rule)) return { error: `There is no rule "${cleanName(id)}". Start with the rule, such as: ${command} fix SL004` };
  if (needsApprove(rule)) return { error: `${rule} is about a change. Use ${command} approve for that.` };
  const all = findings.filter((f) => f.rule === rule);
  if (!all.length) return { error: `No ${rule} problem was found here.` };
  if (!names.length) return { list: all };
  const list = new Set();
  for (const name of names) {
    const found = all.filter((f) => isCalled(f, name, home));
    const places = [...new Set(found.map(place))];
    if (!found.length) return { error: `No ${rule} problem was found for "${cleanName(name)}".` };
    if (places.length > 1) return { error: `${rule} matches "${cleanName(name)}" in ${places.length} places. Use one of these instead, in quotes:\n${places.map((p) => `  ${cleanName(p, 400)}`).join('\n')}` };
    for (const f of found) list.add(f);
  }
  return { list: [...list] };
}

/** opts: { names: [rule, ...names], write, projects, command }, and what scan() takes. Returns the exit code. */
export function runFix({ names = [], write = false, projects = [], command = 'seesby', say = (s) => process.stdout.write(s + '\n'), home, cwd, env, platform } = {}) {
  const result = scan({ home, cwd, env, platform, projects, allProjects: false, saveState: false });
  const base = result.home ?? os.homedir();
  const show = (p) => cleanName(tilde(p, base), 400);
  const mine = new Set(result.projects);
  const { list, error } = pick(result.findings.filter((f) => !f.project || mine.has(f.project)), names, base, command);
  if (error) {
    say(`${error}\nNothing was changed.`);
    return 1;
  }
  const { files, refused, rest } = planFixes(list, base);
  let failed = 0;
  let folder;

  say(files.length ? (write ? 'Changes' : 'This would change') : 'There is nothing Seesby can repair by itself.');
  for (const [i, file] of files.entries()) {
    say(`\n${show(file.source)} (${CLIENTS[file.client] ?? file.client})\n${changeLines(file).join('\n')}`);
    if (!write) continue;
    try {
      folder ??= backupFolder(base);
      const backup = path.join(folder, `${i + 1}-${path.basename(file.target.real)}`);
      writeFix(file, backup);
      const undo = undoCommand(backup, file.target.real);
      say(`  Done. Backup: ${show(backup)}\n  ${undo ? `To undo: ${undo}` : 'To undo, copy the backup over the file.'}`);
    } catch (e) {
      failed++;
      say(`  Not changed: ${reason(e)}.`);
    }
  }
  for (const r of refused) say(`\n${show(r.source)} (${CLIENTS[r.client] ?? r.client})\n  Not changed: ${r.why}. Repair ${r.rules.join(', ')} there by hand.`);

  const person = new Map();
  for (const f of rest) if (names.length || (f.severity !== 'info' && !needsApprove(f.rule))) person.set(f.rule, [...(person.get(f.rule) ?? []), f]);
  if (person.size) {
    say(`\nNeeds a person${names.length ? '' : `. The Fix line of each says what to do: ${command} scan`}`);
    for (const [rule, found] of [...person].sort()) say(`  ${rule} ${found[0].title} (${found.length})${names.length ? `\n    Fix: ${found[0].fix}` : ''}`);
  }
  if (files.length && !write) say(`\nNothing was changed. To make these changes: ${[command, 'fix', ...names.map(shellWord), ...projects.flatMap((p) => ['--project', shellWord(p)]), '--write'].join(' ')}`);
  if (write && files.length > failed) say('\nRestart the agents that are open. Backups may hold secrets: delete them when all is well.');
  return write && (failed || refused.length) ? 1 : 0;
}

export const shellWord = (s) => (/^[\w@%+=:,./~-]+$/.test(s) ? s : `'${cleanName(s, 400).replace(/'/g, "'\\''")}'`);
