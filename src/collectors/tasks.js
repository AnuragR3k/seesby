// Tasks an editor starts by itself, from tasks.json. VS Code and the editors made from it
// run a "folderOpen" task when the folder is opened and a "worktreeCreated" task when an agent
// gets a worktree of its own. The person has to trust the folder and allow such tasks once.
import { hookItems } from '../inventory.js';
import { asText, cleanName } from '../util.js';

const WHEN = { folderopen: 'folderOpen', worktreecreated: 'worktreeCreated' };
const SYSTEMS = ['windows', 'osx', 'linux'];
const MAX = 200; // tasks that one task may start

const object = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const word = (v) => (Array.isArray(v) ? v.map(word).join(' ') : asText(object(v).value ?? v ?? ''));
const named = (t) => t.label ?? t.taskName ?? t.identifier;

/** Every command a task may run, on any system. A person on another one reads the same file. */
function commands(task, whole) {
  const out = [];
  const add = (command, args) => {
    const line = [word(command), ...(Array.isArray(args) ? args.map(word) : [])].join(' ').trim();
    if (command != null && line && !out.some((c) => c.line === line)) out.push({ line, cwd: object(task.options).cwd ?? object(whole.options).cwd });
  };
  const base = task.command ?? (task.dependsOn == null && !task.script && !task.task ? whole.command : null);
  add(base, task.args ?? (task.command == null ? whole.args : null));
  for (const s of SYSTEMS) {
    const at = object(task[s]);
    if (at.command != null || at.args) add(at.command ?? base, at.args ?? task.args);
    if (task.command == null && base != null && object(whole[s]).command != null) add(whole[s].command, whole[s].args ?? task.args);
  }
  if (typeof task.type === 'string' && (task.script ?? task.task) != null && task.command == null) add(`${task.type} run`, [task.script ?? task.task]);
  return out;
}

/** Tasks in cfg that start by themselves, as hooks. ctx.source: the file. */
export function taskItems(cfg, ctx, prefix = '') {
  const whole = object(cfg);
  const tasks = [whole, ...SYSTEMS.map((s) => object(whole[s]))].flatMap((w) => (Array.isArray(w.tasks) ? w.tasks : [])).filter((t) => t && typeof t === 'object');
  const byName = new Map(tasks.map((t) => [asText(named(t) ?? ''), t]).reverse());
  // A task may also be named by what it is, such as { "type": "npm", "script": "build" }.
  const find = (d) => (typeof d === 'string' ? byName.get(d) : tasks.find((t) => ['type', 'script', 'task', 'command'].some((k) => object(d)[k] != null) && ['type', 'script', 'task', 'command'].every((k) => object(d)[k] == null || t[k] === d[k])));
  const seenNames = new Map();
  return tasks.flatMap((task) => {
    const event = WHEN[asText(object(task.runOptions).runOn ?? '').toLowerCase()];
    if (!event) return [];
    const all = new Set([task]);
    for (const t of all) {
      if (all.size > MAX) break;
      for (const d of [t.dependsOn ?? []].flat()) {
        const next = find(d);
        if (next) all.add(next);
      }
    }
    const list = [...all].flatMap((t) => commands(t, whole));
    const label = cleanName(asText(named(task) ?? 'task'), 80);
    const n = (seenNames.get(label) ?? 0) + 1;
    seenNames.set(label, n);
    const runs = (list.length ? list : [{ line: '' }]).map(({ line, cwd }) => ({
      command: line, ...(typeof cwd === 'string' ? { cwd: cwd.replace(/^\$\{workspaceFolder\}[\\/]?/, './') } : {}),
    }));
    return hookItems({ [event]: runs }, ctx, `${prefix}tasks/${label}${n > 1 ? ` (${n})` : ''}/`)
      .map((i) => ({ ...i, track: 'editor-tasks', details: { ...i.details, task: true } }));
  });
}
