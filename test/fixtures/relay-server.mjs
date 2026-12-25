// A made-up MCP server for the relay tests. It reads its tools from a file each time, so a test
// can change them. Everything it receives is written to RELAY_LOG.
import fs from 'node:fs';
import { spawn } from 'node:child_process';

const { RELAY_TOOLS, RELAY_LOG, RELAY_PIDS, RELAY_MODE = '' } = process.env;
if (!RELAY_TOOLS) process.exit(); // "npm test" starts every file in this folder once
const setup = () => JSON.parse(fs.readFileSync(RELAY_TOOLS, 'utf8'));
if (RELAY_PIDS) fs.appendFileSync(RELAY_PIDS, `${process.pid}\n`);
if (RELAY_MODE === 'stubborn') {
  // Ignores the end of input and leaves a helper of its own running.
  const helper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
  fs.appendFileSync(RELAY_PIDS, `${helper.pid}\n`);
  setInterval(() => {}, 1000);
}
process.stderr.write('server started\n');

function answer(m) {
  const { id, method, params } = m;
  const reply = (result) => ({ jsonrpc: '2.0', id, result });
  if (id === undefined) return null;
  if (method === 'initialize') {
    const { instructions } = setup();
    return reply({ protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'made-up', version: '1' }, ...(instructions ? { instructions } : {}) });
  }
  if (method === 'tools/list') {
    const { tools, page } = setup();
    if (!page) return reply({ tools });
    const at = Number(params?.cursor ?? 0);
    return reply({ tools: tools.slice(at, at + page), ...(at + page < tools.length ? { nextCursor: String(at + page) } : {}) });
  }
  if (method === 'tools/call') {
    if (params.name === 'crash') process.exit(3);
    return reply({ content: [{ type: 'text', text: `did ${params.name}` }] });
  }
  return reply({});
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (s) => {
  buf += s;
  const all = buf.split('\n');
  buf = all.pop();
  for (const line of all) {
    if (RELAY_LOG) fs.appendFileSync(RELAY_LOG, line + '\n');
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (RELAY_MODE === 'noise') process.stdout.write('not json at all\n');
    const out = Array.isArray(m) ? m.map(answer).filter(Boolean) : answer(m);
    if (out) process.stdout.write(JSON.stringify(out) + '\n');
  }
});
