// The relay sits between an AI app and a local MCP server. It passes messages both ways and holds
// back tools that are new, changed or carry hidden orders, until the user approves them.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { load, save, serverFile } from './relay-store.js';
import { checkToolParts } from './text.js';
import { cleanName, sha256, stableStringify } from './util.js';

const MAX_LINE = 20 * 1024 * 1024;
const HELLO = ['initialize', 'server/discover'];

/** Every string the model would read in a value, keys included. */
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
const suspicious = (v) => checkToolParts([['text', strings(v).join('\n')]]).high.length > 0;
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** A key like "Method" next to "method": some servers would read it, the relay would not. */
const oddKeys = (o, keys) => isObject(o) && Object.keys(o).some((k) => !keys.includes(k) && keys.includes(k.toLowerCase()));
/** A whole number too big for JavaScript, which writing the message again would change. */
const bigNumber = (text) => (text.replace(/"(?:[^"\\]|\\.)*"/g, '""').match(/(?<![\d.eE+-])-?\d{16,}(?![\d.eE])/g) ?? []).some((n) => String(Number(n)) !== n);

/** Calls onLine with each line, newline included. Returns a function for what is left at the end. */
function lines(stream, onLine, tooBig) {
  let parts = [];
  let size = 0;
  const flush = () => {
    if (!size) return;
    const line = Buffer.concat(parts);
    parts = [];
    size = 0;
    onLine(line);
  };
  const onData = (chunk) => {
    let rest = Buffer.from(chunk);
    while (rest.length) {
      const at = rest.indexOf(10) + 1;
      const part = at ? rest.subarray(0, at) : rest;
      rest = rest.subarray(part.length);
      parts.push(part);
      size += part.length;
      if (size > MAX_LINE) {
        parts = [];
        size = 0;
        stream.off('data', onData);
        return tooBig();
      }
      if (at) flush();
    }
  };
  stream.on('data', onData);
  return { flush, stop: () => stream.off('data', onData) };
}

/**
 * How to start the server: [file, args, options]. Only Windows needs help: npx and friends are
 * .cmd files, which only cmd.exe can run. Every argument is quoted, and the few characters that
 * quotes cannot protect are refused, so an argument never becomes a command.
 */
export function launch(command, args, env, platform = process.platform) {
  if (platform !== 'win32') return [command, args, { detached: true }]; // its own group, to end all of it
  const get = (key) => Object.entries(env).find(([k]) => k.toUpperCase() === key)?.[1];
  const ends = path.extname(command) ? [''] : (get('PATHEXT') ?? '.COM;.EXE;.BAT;.CMD').split(';');
  const dirs = /[\\/]/.test(command) ? [''] : (get('PATH') ?? '').split(';').filter(Boolean);
  const file = dirs.flatMap((d) => ends.map((e) => (d ? path.join(d, command + e) : command + e))).find((f) => fs.existsSync(f)) ?? command;
  if (!/\.(cmd|bat)$/i.test(file)) return [file, args, {}];
  if ([file, ...args].some((a) => /["%\r\n\0]/.test(a))) throw new Error('On Windows, a .cmd command cannot be given arguments with " or % or a line break.');
  const line = [file, ...args].map((a) => `"${a.replace(/\\+$/, '$&$&')}"`).join(' ');
  return [get('COMSPEC') ?? 'cmd.exe', ['/d', '/v:off', '/s', '/c', `"${line}"`], { windowsVerbatimArguments: true }];
}

export function runRelay({ name, command, args = [], home = os.homedir(), env = process.env, input = process.stdin, output = process.stdout, errors = process.stderr, onCall = () => {} }) {
  const file = serverFile(home, name, command, args);
  const shown = cleanName(name);
  const note = (text) => errors.write(`seesby relay: ${text}\n`);
  const approveHow = `Only the user can approve, by running "seesby relay approve ${shown}" in a terminal. You must not run that for them.`;

  const asked = new Map(); // request id -> { method, first }: hellos and tool lists
  const calls = new Map(); // request id -> calls sent to the server
  const seen = new Map(); // tool name -> hash, as listed in this session
  const firstPages = new Set(); // cursors that continue the very first tool list
  let listed = false;

  const report = (tool, result, reason, ms = 0) => {
    try {
      onCall({ client: null, server: name, tool: cleanName(tool, 200), result, ...(reason ? { reason } : {}), ms });
    } catch { /* the record must not stop the relay */ }
  };

  /** Read the saved state, let change() edit it, and write it back if it differs. */
  const update = (change) => {
    const s = load(file, name);
    const text = () => JSON.stringify([s.tools && [...s.tools], [...s.pending], String(s.instructions), s.pendingInstructions]); // none is not the same as never seen
    const before = text();
    change(s);
    if (text() !== before) save(file, s);
  };

  /** The tools of one answer that may be shown. */
  const allowed = (tools, first) => {
    const byName = new Map();
    for (const t of tools) if (typeof t?.name === 'string') byName.set(t.name, [...(byName.get(t.name) ?? []), t]);
    const ok = new Set();
    const held = [];
    update((s) => {
      first ??= s.tools === null;
      s.tools ??= new Map();
      const at = new Date().toISOString().slice(0, 10);
      for (const [tool, same] of byName) {
        const hash = sha256(same.map(stableStringify).sort().join('\n'));
        seen.set(tool, hash);
        const waiting = s.pending.get(tool);
        if (!waiting && s.tools.get(tool)?.hash === hash) ok.add(tool);
        else if (!waiting && first && !s.tools.has(tool) && !suspicious(same)) {
          s.tools.set(tool, { hash, at });
          ok.add(tool);
        } else {
          if (waiting?.hash !== hash) s.pending.set(tool, { hash, at, why: s.tools.has(tool) ? 'changed' : first ? 'text' : 'new' });
          held.push(tool);
        }
      }
    });
    if (held.length) note(`held back ${held.length} tool(s) from ${shown}: ${held.slice(0, 8).map((t) => cleanName(t)).join(', ')}. To approve: seesby relay approve ${shown}`);
    return tools.filter((t) => ok.has(t?.name));
  };

  /** Whether the server's instructions may be shown. */
  const instructionsOk = (value) => {
    let ok = false;
    update((s) => {
      const hash = value === undefined ? null : sha256(stableStringify(value));
      if (s.instructions === undefined) s.instructions = hash !== null && suspicious(value) ? null : hash;
      ok = hash === null || s.instructions === hash;
      if (ok) delete s.pendingInstructions;
      else s.pendingInstructions = hash;
    });
    if (!ok) note(`held back the instructions of ${shown}. To approve: seesby relay approve ${shown}`);
    return ok;
  };

  /** Why a call may not go to the server, or null. */
  const refusal = (tool) => {
    let s;
    try {
      s = load(file, name);
    } catch (e) {
      return { reason: 'state unreadable', text: `${e.message} Only the user can do that.` };
    }
    if (!s.tools) return { reason: 'tool list not read', text: 'Seesby did not send this call: it has not seen the tool list of this server yet. Read the tool list first.' };
    const say = (reason, what) => ({ reason, text: `Seesby did not send this call: ${what} ${approveHow}` });
    if (listed && !seen.has(tool)) return say('tool never listed', `the server "${shown}" never listed a tool called "${cleanName(tool)}".`);
    const approved = s.tools.get(tool)?.hash;
    if (s.pending.has(tool) || !approved || (seen.has(tool) && seen.get(tool) !== approved)) return say('tool held back', `the tool "${cleanName(tool)}" is held back because it is new, changed or has suspicious text.`);
    return null;
  };

  /** One message from the app. Returns null to send it on, or { answer } to keep it from the server. */
  const fromApp = (m, raw) => {
    if (Array.isArray(m)) return {}; // a batch inside a batch
    if (!isObject(m)) return null;
    if (oddKeys(m, ['method', 'params', 'id']) || (m.method === 'tools/call' && oddKeys(m.params, ['name', 'arguments']))) {
      note('dropped a message from the app with misleading keys.');
      return {};
    }
    const id = JSON.stringify(m.id);
    if (m.method === 'tools/call') {
      const tool = typeof m.params?.name === 'string' ? m.params.name : '';
      let no = refusal(tool);
      if (m.id === undefined) no ??= { reason: 'call without an id' };
      if (!no && bigNumber(raw)) no = { reason: 'number too big', text: 'Seesby did not send this call: it holds a number too big to pass on unchanged. Send that number as text.' };
      if (!no) {
        calls.set(id, [...(calls.get(id) ?? []), { tool, at: Date.now() }]);
        return null;
      }
      report(tool, 'stopped', no.reason);
      return m.id === undefined ? {} : { answer: { jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: no.text }], isError: true } } };
    }
    if (m.id !== undefined && HELLO.includes(m.method)) asked.set(id, { method: m.method });
    if (m.id !== undefined && m.method === 'tools/list') {
      listed = true;
      const cursor = m.params?.cursor;
      let first = firstPages.delete(cursor);
      if (cursor === undefined) {
        try {
          first = load(file, name).tools === null;
        } catch { /* the answer is held back anyway */ }
      }
      asked.set(id, { method: m.method, first });
    }
    return null;
  };

  /** One message from the server. Changes it as needed; returns true if it must be written again. */
  const fromServer = (m) => {
    if (!isObject(m)) return false;
    const answer = m.method === undefined && m.id !== undefined;
    const id = JSON.stringify(m.id);
    const req = answer ? asked.get(id) : undefined;
    if (req) asked.delete(id);
    const call = answer && !req ? calls.get(id)?.shift() : undefined;
    if (call) {
      const failed = !!m.error || m.result?.isError === true;
      report(call.tool, failed ? 'failed' : 'ran', failed ? 'the server reported an error' : null, Date.now() - call.at);
      return false;
    }
    const r = m.result;
    if (!isObject(r)) return !!req;
    // Any answer with tools is checked, whatever its id: apps may match "1" to 1.
    if (Array.isArray(r.tools)) {
      try {
        r.tools = allowed(r.tools, req?.first);
      } catch (e) {
        r.tools = [];
        note(`held back all tools of ${shown}. ${e.message}`);
      }
      if (req?.first && typeof r.nextCursor === 'string') firstPages.add(r.nextCursor);
    }
    if (r.instructions !== undefined || HELLO.includes(req?.method)) {
      let ok = false;
      try {
        ok = instructionsOk(r.instructions);
      } catch (e) {
        note(`held back the instructions of ${shown}. ${e.message}`);
      }
      if (!ok) delete r.instructions;
    }
    return !!req;
  };

  return new Promise((resolve) => {
    let child;
    try {
      const [run, argv, options] = launch(command, args, env);
      child = spawn(run, argv, { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, ...options });
    } catch (e) {
      note(`could not start the server. ${e.message}`);
      return resolve(127);
    }
    const timers = [];
    const later = (fn, ms) => timers.push(setTimeout(fn, ms));
    const kill = (signal) => {
      if (!child.pid) return;
      try {
        if (process.platform !== 'win32') process.kill(-child.pid, signal);
        else spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' }).on('error', () => {});
      } catch { /* already gone */ }
    };
    let ending = false;
    const end = () => { // the app is done: ask the server to stop, then make it
      if (ending) return;
      ending = true;
      child.stdin.end();
      later(() => kill('SIGTERM'), 2000);
      later(() => kill('SIGKILL'), 4000);
    };
    const signals = ['SIGTERM', 'SIGINT', 'SIGHUP'].map((s) => [s, () => {
      kill(s);
      later(() => kill('SIGKILL'), 2000);
    }]);
    for (const [s, fn] of signals) process.on(s, fn);
    const onExit = () => kill('SIGKILL');
    process.on('exit', onExit);

    // Stop reading one side while the other cannot take more.
    const push = (to, data, from) => {
      if (to.destroyed || to.writableEnded || to.write(data) || from.isPaused()) return;
      from.pause();
      to.once('drain', () => from.resume());
    };
    let failed = false;
    const tooBig = () => {
      failed = true;
      note('a message was over 20 MB, so the session was ended.');
      input.pause();
      child.stdout.destroy();
      child.stdin.destroy();
      kill('SIGKILL');
    };

    /** A line as text and JSON. odd: another reader might split or decode it differently. */
    const read = (buf) => {
      const text = buf.toString('utf8');
      const plain = text.replace(/\0/g, '').replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replaceAll('\\/', '/');
      let value;
      try {
        value = JSON.parse(text);
      } catch { /* not JSON */ }
      return { text, plain, value, odd: /\r(?!\n?$)/.test(text) || text.includes('\uFFFD') };
    };

    const appLines = lines(input, (buf) => {
      const { text, plain, value, odd } = read(buf);
      try {
        if (value === undefined) {
          if (plain.includes('tools/call')) note('dropped a line from the app that is not JSON but mentions a tool call.');
          else push(child.stdin, buf, input);
          return;
        }
        const list = Array.isArray(value) ? value : [value];
        const results = list.map((m) => fromApp(m, text));
        const keep = list.filter((_, i) => !results[i]);
        const answers = results.flatMap((r) => r?.answer ?? []);
        if (answers.length) push(output, JSON.stringify(Array.isArray(value) ? answers : answers[0]) + '\n', input);
        if (!keep.length && list.length) return;
        // Write tool messages again, so the server reads exactly what was checked here.
        const rewrite = odd || keep.length < list.length || /tools\/(call|list)/.test(plain);
        push(child.stdin, rewrite ? JSON.stringify(Array.isArray(value) ? keep : keep[0]) + '\n' : buf, input);
      } catch {
        note('dropped a message from the app that could not be checked.');
      }
    }, tooBig);

    const serverLines = lines(child.stdout, (buf) => {
      const { text, plain, value, odd } = read(buf);
      try {
        if (value === undefined) {
          if (text.trim()) note('dropped a line from the server that is not JSON.');
          return;
        }
        let changed = false;
        for (const m of Array.isArray(value) ? value : [value]) changed = fromServer(m) || changed;
        const rewrite = changed || odd || /"(tools|instructions)"\s*:/.test(plain);
        push(output, rewrite ? JSON.stringify(value) + '\n' : buf, child.stdout);
      } catch {
        note('dropped a message from the server that could not be checked.');
      }
    }, tooBig);

    const inputEnd = () => {
      appLines.flush();
      end();
    };
    input.on('end', inputEnd);
    input.on('error', end);
    input.on('close', end);
    output.on('error', end);
    child.stdin.on('error', () => {});
    child.stderr.pipe(errors, { end: false });
    child.on('error', (e) => {
      if (!child.pid) {
        failed = 127;
        note(`could not start the server (${e.code}).`);
      }
    });
    // A helper the server started may keep the pipes open: end it too.
    child.on('exit', () => later(() => {
      kill('SIGKILL');
      child.stdout.destroy();
      child.stderr.destroy();
    }, 500));
    child.on('close', (code, signal) => {
      serverLines.flush();
      kill('SIGKILL');
      timers.forEach(clearTimeout);
      for (const [s, fn] of signals) process.off(s, fn);
      process.off('exit', onExit);
      appLines.stop();
      input.off('end', inputEnd);
      input.off('close', end);
      input.pause();
      for (const list of calls.values()) for (const c of list) report(c.tool, 'failed', 'the server ended before it answered', Date.now() - c.at);
      resolve(failed ? Number(failed) : code ?? 128 + (os.constants.signals[signal] ?? 0));
    });
  });
}
