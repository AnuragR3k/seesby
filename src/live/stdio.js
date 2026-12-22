import { spawn } from 'node:child_process';
import { LiveError } from './protocol.js';

const MAX_OUTPUT = 4 * 1024 * 1024;

/** Newline-delimited JSON-RPC over a sandboxed child process. */
export function stdioTransport({ args, env }, { timeout = 20000 } = {}) {
  let child;
  let id = 0;
  let size = 0;
  let exited = false;
  let flooded = false;
  const waiting = new Map();

  const settleAll = (r) => {
    for (const done of waiting.values()) done(r);
    waiting.clear();
  };
  const send = (msg) => {
    if (!exited) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
  };

  const start = () => {
    exited = false;
    let buf = '';
    const c = spawn('bwrap', args, { env, cwd: '/', stdio: ['pipe', 'pipe', 'ignore'] });
    child = c;
    const gone = () => {
      if (c !== child) return;
      exited = true;
      settleAll({ exited: true });
    };
    c.on('error', gone);
    c.on('close', gone);
    c.stdin.on('error', () => {});
    c.stdout.setEncoding('utf8');
    c.stdout.on('data', (s) => {
      if (c !== child) return;
      size += s.length;
      if (size > MAX_OUTPUT) {
        flooded = true;
        c.kill('SIGKILL');
        return;
      }
      buf += s;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const l of lines) onLine(l);
    });
  };

  const onLine = (line) => {
    let m;
    try { m = JSON.parse(line); } catch { return; } // log noise on stdout
    if (!m || typeof m !== 'object') return;
    if (m.method) {
      // Legacy servers may ask the client things. Answer pings, refuse the rest.
      if (m.id !== undefined) send(m.method === 'ping' ? { id: m.id, result: {} } : { id: m.id, error: { code: -32601, message: 'Not supported' } });
      return;
    }
    const done = waiting.get(m.id);
    if (done && (m.result || m.error)) {
      waiting.delete(m.id);
      done(m);
    }
  };

  start();
  return {
    async request(method, params, { timeout: t = timeout } = {}) {
      if (exited) return { exited: true };
      const n = ++id;
      const r = await new Promise((resolve) => {
        const timer = setTimeout(() => {
          waiting.delete(n);
          resolve({ none: true });
        }, t);
        waiting.set(n, (v) => {
          clearTimeout(timer);
          resolve(v);
        });
        send({ id: n, method, params });
      });
      if (flooded) throw new LiveError('The server sent too much data.');
      return r;
    },
    notify: async (method) => send({ method }),
    restart: async () => start(),
    async close() {
      if (exited) return;
      const closed = new Promise((r) => child.once('close', r));
      child.kill('SIGKILL'); // --die-with-parent takes the whole sandbox down
      await closed;
    },
  };
}
