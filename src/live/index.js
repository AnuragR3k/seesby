import { sha256, stableStringify, cleanName } from '../util.js';
import { finding, checkToolText, SECRET_KEY } from '../rules.js';
import { listTools, LiveError } from './protocol.js';
import { httpTransport } from './http.js';
import { stdioTransport } from './stdio.js';
import { sandboxCommand, sandboxProblem } from './sandbox.js';

const PARALLEL = 4;

/**
 * Ask each enabled MCP server for its tools.
 * Returns [{ item, status: 'ok'|'skipped'|'failed', reason?, print?, hits? }].
 */
export async function checkServers(items, { home, pathVar, platform, net = false, timeout } = {}) {
  const servers = items.filter((i) => i.kind === 'mcp-server');
  const problem = servers.some((i) => !i.details.url && i.details.command) ? sandboxProblem(platform) : null;
  const results = [];
  const queue = [...servers.entries()];
  const worker = async () => {
    for (let next; (next = queue.shift());) {
      const [i, item] = next;
      results[i] = await checkOne(item, { home, pathVar, net, timeout, problem });
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return results;
}

async function checkOne(item, { home, pathVar, net, timeout, problem }) {
  const d = item.details;
  const skip = (reason) => ({ item, status: 'skipped', reason });
  if (d.disabled) return skip('It is disabled.');
  let transport;
  try {
    if (d.url) {
      if (d.transport === 'sse') return skip('It uses the old SSE transport, which is not supported.');
      const url = publicUrl(d.url);
      if (!url) return skip('Its address holds a variable or a credential, and Strayload never sends those.');
      transport = httpTransport(url, { timeout });
    } else if (d.command) {
      if (problem) return skip(problem);
      transport = stdioTransport(sandboxCommand(item, { home, pathVar, net }), { timeout: timeout ?? (net ? 90000 : 20000) });
    } else return skip('Its config has no command or address.');
    const r = await listTools(transport, { probeTimeout: Math.min(timeout ?? 6000, 6000) });
    // Done here so a reply built to break parsing fails this server, not the scan.
    return { item, status: 'ok', print: fingerprint(r), count: r.tools.length, hits: checkToolText(textParts(r)) };
  } catch (e) {
    return { item, status: transport ? 'failed' : 'skipped', reason: e instanceof LiveError ? e.message : 'Unexpected error.' };
  } finally {
    await transport?.close();
  }
}

function publicUrl(raw) {
  if (/\$(\{|[A-Za-z_])/.test(raw)) return null;
  try {
    const u = new URL(raw);
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
    return [...u.searchParams.keys()].some((k) => SECRET_KEY.test(k)) ? null : u.href;
  } catch {
    return null;
  }
}

const digest = (v) => sha256(stableStringify(v ?? null));

/** Hashes only: server text is never stored. */
export function fingerprint({ tools, instructions }) {
  const entries = [];
  const seen = new Map();
  for (const t of tools) {
    const n = (seen.get(t.name) ?? 0) + 1;
    seen.set(t.name, n);
    const { name, description, inputSchema, _meta, icons, ...rest } = t;
    entries.push([n === 1 ? name : `${name}#${n}`, { description: digest(description), inputs: digest(inputSchema), other: digest(rest) }]);
  }
  return { instructions: digest(instructions), tools: Object.fromEntries(entries) };
}

const PART = { description: 'description', inputs: 'inputs', other: 'labels or output' };
const own = (o, k) => (o && Object.hasOwn(o, k) ? o[k] : undefined);

/**
 * Compare live results with the approved ones.
 * Returns { findings, summary, state, pending }. state is what stays approved: a
 * server that changed, or could not be checked, keeps its earlier fingerprint, so
 * the change shows until someone approves the new one in pending.
 */
export function evaluate(results, prevLive = {}, now = new Date()) {
  const findings = [];
  const summary = [];
  const state = [];
  const pending = [];
  for (const r of results) {
    const { item } = r;
    const prev = own(prevLive, item.id);
    const row = { id: item.id, client: item.client, name: item.name, remote: !!item.details.url, status: r.status };
    if (r.status !== 'ok') {
      if (prev) state.push([item.id, prev]);
      if (!item.details.disabled) findings.push(finding('SL065', item, r.reason));
      summary.push({ ...row, reason: r.reason });
      continue;
    }
    const fp = r.print;
    row.tools = r.count;

    for (const [rule, detail] of r.hits) findings.push(finding(rule, item, detail));

    row.baseline = !prev;
    if (prev) {
      const since = ` since ${String(prev.checkedAt).slice(0, 10)}`;
      const was = prev.tools ?? {};
      const changed = [];
      for (const [name, h] of Object.entries(fp.tools)) {
        const old = own(was, name);
        if (!old) continue;
        const parts = Object.keys(PART).filter((k) => old[k] !== h[k]).map((k) => PART[k]);
        if (parts.length) changed.push(`${quote(name)} (${parts.join(', ')})`);
      }
      if (prev.instructions !== fp.instructions) changed.push('the server instructions');
      const added = Object.keys(fp.tools).filter((n) => !own(was, n)).map(quote);
      const removed = Object.keys(was).filter((n) => !own(fp.tools, n)).map(quote);
      if (changed.length) findings.push(finding('SL060', item, `Changed${since}: ${list(changed)}.`));
      if (added.length) findings.push(finding('SL061', item, `New${since}: ${list(added)}.`));
      if (removed.length) findings.push(finding('SL062', item, `Gone${since}: ${list(removed)}.`));
      Object.assign(row, { changed: changed.length, added: added.length, removed: removed.length });
    }
    const latest = { checkedAt: now.toISOString(), ...fp };
    const differs = row.changed || row.added || row.removed;
    state.push([item.id, differs ? prev : latest]);
    if (differs) pending.push([item.id, latest]);
    summary.push(row);
  }
  return { findings, summary, state: Object.fromEntries(state), pending: Object.fromEntries(pending) };
}

/** Every string the model would read, labelled by where it came from. */
function textParts({ tools, instructions }) {
  return [
    ...(instructions ? [['server instructions', instructions]] : []),
    ...tools.map((t) => {
      const { _meta, icons, ...seen } = t;
      return [`tool ${quote(t.name)}`, strings(seen).join('\n')];
    }),
  ];
}

function strings(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (!Array.isArray(v)) out.push(k);
      strings(x, out);
    }
  }
  return out;
}

const quote = (n) => `"${cleanName(n)}"`;
const list = (a) => (a.length > 8 ? `${a.slice(0, 8).join(', ')} and ${a.length - 8} more` : a.join(', '));
