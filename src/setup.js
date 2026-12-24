// seesby setup: safe settings for someone who starts from zero. It only adds what makes an
// agent stricter than it is by itself, and leaves alone what a person has set already.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EditError, addItems, addText, addToml, valueAt } from './edit.js';
import { backupFolder, makeFile, openTarget, reason, shellWord, undoCommand, writeFix } from './fix.js';
import { CLIENTS } from './report.js';
import { parseToml } from './toml.js';
import { cleanName, parseJson, tilde } from './util.js';

export class SetupError extends Error {}

const read = (list) => list.map((p) => `Read(${p})`);
// Rules for Claude Code's file tools, and for simple commands such as cat. The guard knows more files.
const KEYS = read(['~/.ssh/**', '~/.gnupg/**', '~/.aws/**', '~/.azure/**', '~/.config/gcloud/**', '~/.config/gh/hosts.yml', '~/.kube/config', '~/.docker/config.json', '~/.netrc', '~/.git-credentials', '~/.npmrc', '~/.pypirc', '~/.password-store/**']);
const ENV = read(['//**/.env', '//**/.env.local', '//**/.env.*.local', '//**/.env.production', '//**/.envrc']);

/**
 * For each agent: where its settings are, and what to add. A list gets the entries it lacks.
 * Codex gets no approval_policy or sandbox_mode: without them it is stricter by itself in
 * folders the user does not trust, and a fixed value would undo that.
 */
const AGENTS = {
  'claude-code': {
    file: (home, env) => path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'settings.json'),
    add: [
      { why: 'It is kept out of your keys and saved passwords.', keys: ['permissions', 'deny'], list: KEYS },
      { why: 'It asks before it opens a .env file, which often holds passwords.', keys: ['permissions', 'ask'], list: ENV },
      { why: 'The mode that skips every question is off, for as long as this is there.', keys: ['permissions', 'disableBypassPermissionsMode'], value: 'disable' },
    ],
  },
  codex: {
    file: (home, env) => path.join(env.CODEX_HOME || path.join(home, '.codex'), 'config.toml'),
    add: [{ why: 'Commands it runs do not get variables with KEY, SECRET or TOKEN in their name.', keys: ['shell_environment_policy', 'ignore_default_excludes'], value: false }],
  },
  gemini: {
    file: (home, env) => path.join(env.GEMINI_CLI_HOME || home, '.gemini', 'settings.json'),
    add: [
      { why: 'It asks whether you trust a folder before it uses the settings in it.', keys: ['security', 'folderTrust', 'enabled'], value: true },
      { why: 'The mode that skips every question is off, for as long as this is there.', keys: ['security', 'disableYoloMode'], value: true },
      { why: 'Commands it runs do not get variables that look like passwords.', keys: ['security', 'environmentVariableRedaction', 'enabled'], value: true },
    ],
  },
};

const exists = (p) => fs.lstatSync(p, { throwIfNoEntry: false }) !== undefined;

/** What to add to the settings in a text: { text, added: [{ why, keys, values }], kept: [{ keys, value }] }. */
export function planText(text, add, format = 'json') {
  const parse = format === 'toml' ? parseToml : parseJson;
  let out = format === 'json' && !text.trim() ? '{}\n' : text;
  const added = [];
  const kept = [];
  for (const { why, keys, list, value } of add) {
    const old = valueAt(parse(out), keys);
    if (list) {
      if (old !== undefined && !Array.isArray(old)) throw new EditError(`"${keys.join('.')}" is not a list`);
      const missing = list.filter((x) => !old?.includes(x));
      if (!missing.length) continue;
      out = old ? addItems(out, keys, missing) : addText(out, keys, missing);
      added.push({ why, keys, values: missing });
    } else if (old === undefined) {
      out = format === 'toml' ? addToml(out, keys, value) : addText(out, keys, value);
      added.push({ why, keys, values: [value] });
    } else if (old !== value) kept.push({ keys, value: old });
  }
  return { text: out, added, kept };
}

function columns(values) {
  const lines = [];
  for (const v of values.map((x) => JSON.stringify(x))) {
    if (lines.length && lines.at(-1).length + v.length < 84) lines.push(`${lines.pop()}, ${v}`);
    else lines.push(v);
  }
  return lines;
}

/** opts: { agents, write, command, home, env, say }. Returns the exit code. */
export function runSetup({ agents = [], write = false, command = 'seesby', home = os.homedir(), env = process.env, say = (s) => process.stdout.write(s + '\n') } = {}) {
  const unknown = agents.find((a) => !Object.hasOwn(AGENTS, a));
  if (unknown) throw new SetupError(`There is no starter setup for "${cleanName(unknown)}". Use ${Object.keys(AGENTS).join(', ')}.`);
  const show = (p) => cleanName(tilde(p, home), 400);
  // An agent that has a folder is one that is used here.
  const here = agents.length ? [...new Set(agents)] : Object.keys(AGENTS).filter((a) => exists(path.dirname(AGENTS[a].file(home, env))));
  if (!here.length) throw new SetupError(`Found none of ${Object.keys(AGENTS).map((a) => CLIENTS[a]).join(', ')} here. To set one up before its first start: ${command} setup --agent claude-code`);

  let folder;
  let failed = 0;
  let changed = 0;
  for (const [i, agent] of here.entries()) {
    const file = AGENTS[agent].file(home, env);
    const format = file.endsWith('.toml') ? 'toml' : 'json';
    say(`${i ? '\n' : ''}${CLIENTS[agent]}\n  ${show(file)}${exists(file) ? '' : ' (new file)'}`);
    try {
      const target = exists(file) ? openTarget({ source: file }, home) : null;
      const { text, added, kept } = planText(target?.text ?? '', AGENTS[agent].add, format);
      for (const { why, keys, values } of added) say([`  + ${why}`, `      ${keys.join(' > ')}`, ...columns(values).map((l) => `        ${l}`)].join('\n'));
      for (const { keys } of kept) say(`  You set ${keys.join(' > ')} differently yourself, so that stays.`);
      if (!added.length) {
        say(`  ${kept.length ? 'Nothing else to add.' : 'Has all of this already.'}`);
        continue;
      }
      if (write && target) {
        folder ??= backupFolder(home);
        const backup = path.join(folder, `${i + 1}-${path.basename(file)}`);
        writeFix({ source: file, target, text }, backup);
        const undo = undoCommand(backup, target.real);
        say(`  Done. ${undo ? `To undo: ${undo}` : `Backup: ${show(backup)}`}`);
      } else if (write) {
        makeFile(file, text, { root: home, mode: 0o600 });
        say('  Done. To undo, delete the file.');
      }
      changed++;
    } catch (e) {
      if (!(e instanceof EditError) && !e.code) throw e;
      failed++;
      say(`  Not changed: ${reason(e)}.`);
    }
  }
  if (changed && !write) say(`\nNothing was changed. To add these: ${[command, 'setup', ...agents.flatMap((a) => ['--agent', shellWord(a)]), '--write'].join(' ')}`);
  else if (!failed) say(`\n${changed ? 'Restart the agents that are open. ' : ''}Next:\n  ${command} scan     what your agents can load, and what to fix\n  ${command} guard    have Claude Code check each tool and command before it runs`);
  return failed ? 1 : 0;
}
