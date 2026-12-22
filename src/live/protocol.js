// Just enough MCP to ask a server for its tool list. It never calls a tool.
// Speaks both eras: 2026-07-28 (stateless, server/discover) and earlier
// versions (initialize handshake).

import { VERSION } from '../util.js';

export const MODERN = '2026-07-28';
export const LEGACY = '2025-11-25';
const CLIENT_INFO = { name: 'strayload', version: VERSION };
const MAX_PAGES = 50;
const MAX_TOOLS = 5000;

/** A failure with a message that is safe to print: never server-supplied text. */
export class LiveError extends Error {}

const modernMeta = () => ({
  'io.modelcontextprotocol/protocolVersion': MODERN,
  'io.modelcontextprotocol/clientInfo': CLIENT_INFO,
  'io.modelcontextprotocol/clientCapabilities': {},
});

/**
 * transport: {
 *   request(method, params, { modern, timeout }) -> { result } | { error } | { none: true },
 *   notify(method),
 *   restart?() -> called when the server exits on the first probe
 * }
 */
export async function listTools(transport, { probeTimeout = 6000 } = {}) {
  let modern = false;
  let info;

  const probe = await transport.request('server/discover', { _meta: modernMeta() }, { modern: true, timeout: probeTimeout });
  const offered = [probe.result?.supportedVersions, probe.error?.data?.supported].find(Array.isArray);
  if (probe.result && offered?.includes(MODERN)) {
    modern = true;
    info = probe.result;
  } else if (offered && !offered.some((v) => typeof v === 'string' && v < MODERN)) {
    // Only versions newer than this client. Date-named, so they sort as text.
    throw new LiveError('The server uses an MCP version Strayload does not know.');
  } else {
    if (probe.exited) await transport.restart?.();
    const init = await transport.request('initialize', { protocolVersion: LEGACY, capabilities: {}, clientInfo: CLIENT_INFO }, { modern: false });
    if (!init.result) throw new LiveError(describe(init, 'the opening handshake'));
    info = init.result;
    await transport.notify('notifications/initialized', info.protocolVersion);
  }

  const tools = [];
  if (!info.capabilities || info.capabilities.tools) {
    let cursor;
    const seen = new Set();
    for (let page = 0; ; page++) {
      if (page >= MAX_PAGES) throw new LiveError('The tool list never ends.');
      const params = { ...(cursor === undefined ? {} : { cursor }), ...(modern ? { _meta: modernMeta() } : {}) };
      const r = await transport.request('tools/list', params, { modern });
      if (!Array.isArray(r.result?.tools)) throw new LiveError(describe(r, 'the tool list request'));
      tools.push(...r.result.tools.filter((t) => t && typeof t === 'object' && typeof t.name === 'string'));
      if (tools.length > MAX_TOOLS) throw new LiveError('The server listed too many tools.');
      cursor = r.result.nextCursor;
      if (typeof cursor !== 'string' || !cursor) break;
      if (seen.has(cursor)) throw new LiveError('The tool list never ends.');
      seen.add(cursor);
    }
  }
  return { tools, instructions: typeof info.instructions === 'string' ? info.instructions : '' };
}

function describe(r, step) {
  if (r.exited) return `The server exited during ${step}. It may need a real secret, a file or the network.`;
  if (r.none) return `The server did not answer ${step} in time.`;
  const code = Number.isInteger(r.error?.code) ? ` (error ${r.error.code})` : '';
  return `The server rejected ${step}${code}.`;
}
