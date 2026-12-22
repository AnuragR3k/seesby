import { LiveError, MODERN } from './protocol.js';

const MAX_BODY = 4 * 1024 * 1024;

/**
 * Streamable HTTP transport. Sends no credentials: configured headers are
 * dropped and redirects are not followed.
 */
export function httpTransport(url, { timeout = 20000 } = {}) {
  let id = 0;
  let session = null;
  let version = null;

  const post = async (body, { modern, timeout: t = timeout, wantId }) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), t);
    try {
      const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
      if (modern) {
        headers['mcp-protocol-version'] = MODERN;
        headers['mcp-method'] = body.method;
      } else {
        if (session) headers['mcp-session-id'] = session;
        if (version) headers['mcp-protocol-version'] = version;
      }
      const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), redirect: 'manual', signal: ctl.signal });
      if (res.status === 401 || res.status === 403) throw new LiveError('The server needs sign-in, and Strayload never sends credentials.');
      if (res.status >= 300 && res.status < 400) throw new LiveError('The server redirects elsewhere; redirects are not followed.');
      if (body.method === 'initialize') session = res.headers.get('mcp-session-id');
      if (wantId === undefined) {
        await res.body?.cancel();
        return {};
      }
      const sse = (res.headers.get('content-type') ?? '').includes('text/event-stream');
      const msg = await readReply(res, sse, wantId);
      if (msg) return msg;
      return res.ok ? { none: true } : { error: { code: res.status } };
    } catch (e) {
      if (e instanceof LiveError) throw e;
      if (ctl.signal.aborted) return { none: true };
      throw new LiveError('Could not connect to the server.');
    } finally {
      clearTimeout(timer);
      ctl.abort(); // drops any stream still open
    }
  };

  return {
    async request(method, params, o) {
      const n = ++id;
      const r = await post({ jsonrpc: '2.0', id: n, method, params }, { ...o, wantId: n });
      if (method === 'initialize' && typeof r.result?.protocolVersion === 'string' && /^[\w.-]{1,32}$/.test(r.result.protocolVersion)) {
        version = r.result.protocolVersion;
      }
      return r;
    },
    notify: (method) => post({ jsonrpc: '2.0', method }, { modern: false }),
    async close() {
      if (!session) return;
      await fetch(url, { method: 'DELETE', headers: { 'mcp-session-id': session }, redirect: 'manual', signal: AbortSignal.timeout(3000) })
        .then((r) => r.body?.cancel()).catch(() => {});
    },
  };
}

async function readReply(res, sse, wantId) {
  if (!res.body) return null;
  const dec = new TextDecoder();
  let size = 0;
  let buf = '';
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > MAX_BODY) throw new LiveError('The server sent too much data.');
    buf += dec.decode(chunk, { stream: true });
    if (!sse) continue;
    const events = buf.split(/\r?\n\r?\n/);
    buf = events.pop();
    for (const ev of events) {
      const m = parse(eventData(ev), wantId);
      if (m) return m;
    }
  }
  return parse(sse ? eventData(buf) : buf, wantId);
}

const eventData = (ev) => ev.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n');

function parse(text, wantId) {
  try {
    const m = JSON.parse(text);
    if (m && typeof m === 'object' && !m.method && (m.id === wantId || (m.id == null && m.error)) && (m.result || m.error)) return m;
  } catch { /* not JSON */ }
  return null;
}
