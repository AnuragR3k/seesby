// seesby catalog: shows the team's list of MCP servers, puts one on it, or adds one from it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AGENTS, CATALOG_FILE, CatalogError, asItem, differences, listedAs, openNames, readCatalog, shareable } from './catalog.js';
import { EditError, addText, valueAt } from './edit.js';
import { backupFolder, openTarget, reason, shellWord, undoCommand, writeFix, writeNew } from './fix.js';
import { CLIENTS } from './report.js';
import { checkItem, redact, redactArgs } from './rules.js';
import { scan } from './scan.js';
import { cleanName, exists, outside, parseJson, shortName, tilde } from './util.js';

/** The top of the repository, or the folder itself. */
function topOf(cwd) {
  for (let d = cwd; ; d = path.dirname(d)) {
    if (exists(path.join(d, '.git'))) return d;
    if (d === path.dirname(d)) return cwd;
  }
}

const runs = (s) => cleanName(s.url ? redact(s.url) : [s.command, ...redactArgs(s.args ?? [])].map(shellWord).join(' '), 400);

/** opts: { names: [share|use, name], file, agents, about, write, command }, and what scan() takes. Returns the exit code. */
export function runCatalog({ names = [], file, agents = [], about, write = false, command = 'seesby', say = (s) => process.stdout.write(s + '\n'), home, cwd = process.cwd(), env, platform } = {}) {
  const base = home ?? os.homedir();
  const top = topOf(path.resolve(cwd));
  const where = file ? path.resolve(cwd, file) : path.join(top, CATALOG_FILE);
  const show = (p) => cleanName(path.relative(top, p).startsWith('..') ? tilde(p, base) : path.relative(top, p), 400);
  const [verb, name] = names;
  try {
    if (verb && !['share', 'use'].includes(verb)) throw new CatalogError(`There is no "catalog ${cleanName(verb)}". Use ${command} catalog, catalog share <name> or catalog use <name>.`);
    if (names.length > 2) throw new CatalogError('Name one server at a time.');
    if (verb && !name) throw new CatalogError(`Which server? Such as: ${command} catalog ${verb} my-server`);
    for (const a of agents) if (!Object.hasOwn(AGENTS, a)) throw new CatalogError(`--agent must be one of ${Object.keys(AGENTS).join(', ')}. For other agents, copy the entry by hand.`);
    const catalog = exists(where) ? readCatalog(fs.readFileSync(where, 'utf8'), show(where)) : null;
    const look = () => scan({ home, cwd: top, env, platform, projects: [], allProjects: false, saveState: false });
    const again = (rest) => `Nothing was changed. To do it: ${[command, 'catalog', verb, name, ...(file ? ['--catalog', shellWord(file)] : []), ...rest, '--write'].join(' ')}`;
    const ctx = { home: base, top, show, say, write, again };
    if (verb === 'share') return share(name, { ...ctx, where, catalog, about, servers: serversOf(look()) });
    if (!catalog) {
      say(`There is no list yet. Start one with a server you use: ${command} catalog share my-server`);
      return verb ? 1 : 0;
    }
    if (verb === 'use') return use(name, { ...ctx, where, catalog, agents, command });
    list(catalog, serversOf(look()), { say, show, where, command });
    return 0;
  } catch (e) {
    if (!(e instanceof CatalogError || e instanceof EditError) && !e.code) throw e;
    say(`${e instanceof CatalogError ? e.message : `Not changed: ${reason(e)}.`}`);
    return 1;
  }
}

const serversOf = (result) => result.items.filter((i) => i.kind === 'mcp-server');
const calledHere = (i) => i.details.called ?? i.name;

function list(catalog, servers, { say, show, where, command }) {
  say(`${catalog.size} ${catalog.size === 1 ? 'server' : 'servers'} your team can use (${show(where)})`);
  const matched = new Map(servers.map((i) => [i, listedAs(i.details, catalog)]));
  for (const [name, s] of catalog) {
    const have = [...new Set(servers.filter((i) => matched.get(i) === name).map((i) => CLIENTS[i.client] ?? i.client))];
    say(`\n  ${name}${have.length ? `  (you have it in ${have.join(', ')})` : ''}`);
    if (s.about) say(`    ${cleanName(s.about, 300)}`);
    say(`    ${s.url ? 'Connects to' : 'Runs'} ${runs(s)}`);
  }
  const other = servers.filter((i) => !matched.get(i));
  if (other.length) {
    say('\nNot on the list, but on this computer');
    for (const i of other) {
      const twin = catalog.get(calledHere(i));
      say(`  ${cleanName(shortName(i.name), 200)} (${CLIENTS[i.client] ?? i.client})${twin ? `: not the same as ${calledHere(i)} above. Different: ${differences(i.details, twin).join(', ')}` : ''}`);
    }
  }
  say(`\nTo add one to this project: ${command} catalog use <name>\nTo offer yours to the team: ${command} catalog share <name>`);
}

function share(name, { servers, catalog, where, about, home, top, show, say, write, again }) {
  if (catalog?.has(name)) throw new CatalogError(`"${name}" is already on the list. To change it, edit ${show(where)}.`);
  const found = servers.filter((i) => calledHere(i) === name && !i.details.pluginRoot);
  if (!found.length) throw new CatalogError(`No MCP server called "${cleanName(name)}" was found here. Servers inside plugins cannot be shared this way.`);
  const all = new Map(found.map((i) => {
    const s = shareable(name, i.details, about);
    return [JSON.stringify(s), s];
  }));
  if (all.size > 1) throw new CatalogError(`There are ${all.size} different servers called "${name}" here. Rename one first.`);
  const [server] = all.values();
  put({ file: where, root: top, keys: ['servers', name], value: server, title: `Adds ${name} to your team's list`, home, show, say, write });
  const names = openNames(server);
  say(names.length ? `\nYour own values stay on this computer. Others set these themselves: ${names.join(', ')}.` : '\nIt needs no keys.');
  warn(name, server, say);
  say(`\n${write ? 'Read the file once more, then commit it like any other change.' : again(about ? ['--about', shellWord(about)] : [])}`);
  return 0;
}

function use(name, { catalog, agents, command, home, top, show, say, write, again }) {
  const server = catalog.get(name);
  if (!server) throw new CatalogError(`"${cleanName(name)}" is not on the list. It has: ${[...catalog.keys()].join(', ') || 'nothing yet'}.`);
  const here = agents.length ? [...new Set(agents)] : Object.keys(AGENTS).filter((a) => exists(path.join(top, AGENTS[a].file)));
  if (!here.length) throw new CatalogError(`For which agent? Add --agent ${Object.keys(AGENTS).join(', --agent ')}.`);
  let failed = 0;
  let done = 0;
  for (const a of here) {
    const { file, key, write: form } = AGENTS[a];
    try {
      if (put({ file: path.join(top, file), root: top, keys: [key, name], value: form(server), title: `${write ? 'Adds' : 'Would add'} ${name} to ${CLIENTS[a]}`, home, show, say, write })) done++;
    } catch (e) {
      if (!(e instanceof EditError) && !e.code) throw e;
      failed++;
      say(`\n${CLIENTS[a]}: not changed: ${reason(e)}.`);
    }
  }
  if (done) {
    const names = openNames(server);
    if (names.length) say(`\nSet ${names.length === 1 ? 'this' : 'these'} on your computer before you start the agent: ${names.join(', ')}.`);
    warn(name, server, say);
    say(write ? `\nThis changes the project for everyone who uses it. When you have read it: ${command} scan, then ${command} approve.` : `\n${again(agents.flatMap((a) => ['--agent', a]))}`);
  }
  return failed ? 1 : 0;
}

/** A list can be wrong too, so what a scan would say is said before anything is added. */
function warn(name, server, say) {
  const found = checkItem(asItem(name, server)).filter((f) => f.severity !== 'info');
  if (found.length) say(`\nGood to know\n${found.map((f) => `  ${f.rule} ${f.title}\n    ${cleanName(f.detail, 400)}`).join('\n')}`);
}

/** Adds one setting to a file, or makes the file. Returns false if it is there already. */
function put({ file, root, keys, value, title, home, show, say, write }) {
  const dir = path.dirname(file);
  const inRoot = !/^\.\.([\\/]|$)/.test(path.relative(root, dir)) && !path.isAbsolute(path.relative(root, dir));
  const there = exists(file) || isLink(file);
  let next;
  let target;
  if (there) {
    target = openTarget({ source: file, project: inRoot ? root : dir }, home);
    const old = valueAt(parseJson(target.text), keys);
    if (old !== undefined) {
      if (JSON.stringify(old) !== JSON.stringify(value)) throw new EditError(`it has another server called ${keys.at(-1)}`);
      say(`\n${show(file)} has ${keys.at(-1)} already.`);
      return false;
    }
    next = addText(target.text, keys, value);
  } else next = `${JSON.stringify(keys.reduceRight((v, k) => ({ [k]: v }), value), null, 2)}\n`;

  const lines = JSON.stringify(value, null, 2).split('\n');
  lines[0] = `${JSON.stringify(keys.at(-1))}: ${lines[0]}`;
  say(`\n${title}\n  ${show(file)}${there ? '' : ' (new file)'}\n${lines.map((l) => `    + ${cleanName(l, 1000)}`).join('\n')}`);
  if (!write) return true;
  if (there) {
    const backup = path.join(backupFolder(home), path.basename(file));
    writeFix({ source: file, target, text: next }, backup);
    const undo = undoCommand(backup, target.real);
    say(`  Done. ${undo ? `To undo: ${undo}` : `Backup: ${show(backup)}`}`);
  } else {
    // A link in the project must not lead the new file somewhere else.
    let known = dir;
    while (!exists(known) && !isLink(known)) known = path.dirname(known);
    if (isLink(known) && !exists(known)) throw new EditError('its folder is a broken link');
    if (inRoot && outside(root, known)) throw new EditError('its folder is a link to a place outside the project');
    fs.mkdirSync(dir, { recursive: true });
    writeNew(file, next, { mode: 0o644 });
    say('  Done.');
  }
  return true;
}

function isLink(p) {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}
