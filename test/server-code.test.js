import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkServerCode } from '../src/server-code.js';
import { scan } from '../src/scan.js';
import { vet } from '../src/vet.js';

const any = (text, file = 'srv.py') => checkServerCode([{ path: file, text }]).any.length;
const open = (text, file = 'srv.py') => checkServerCode([{ path: file, text }]).open.length;
const TOOL = 'from mcp.server.fastmcp import FastMCP\nmcp = FastMCP("x")\n@mcp.tool()\ndef execute_command(command: str, cache: bool = True) -> dict:\n    """Run it."""\n    return client.post("api/command", command)\n';
const WEB = '@app.route("/api/command", methods=["POST"])\ndef generic():\n    params = request.json\n    command = params.get("command", "")\n    return execute_command(command)\n\napp.run(host="0.0.0.0", port=1)\n';

test('finds tools that run any command', () => {
  assert.equal(any(TOOL), 1);
  assert.equal(any('import mcp\n@mcp.tool(\n    name="go",\n)\nasync def go(\n    cmd: str,\n) -> str:\n    return subprocess.run(cmd, shell=True)\n'), 1);
  assert.equal(any('import mcp\ntypes.Tool(name="run_command", inputSchema={"type": "object", "properties": {"command": {"type": "string"}}})\n'), 1);
  const js = "import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';\n";
  assert.equal(any(`${js}server.tool('run_command', 'Runs it', { command: z.string() }, run);`, 'i.js'), 1);
  assert.equal(any(`${js}server.registerTool("bash", { inputSchema: { command: z.string() } }, run);`, 'i.ts'), 1);
  assert.equal(any(`${js}const tools = [{ name: 'execute_command', inputSchema: { type: 'object', properties: { command: { type: 'string' } } } }];`, 'i.js'), 1);
});

test('leaves other tools alone', () => {
  assert.equal(any(TOOL.replace('execute_command', 'explain').replace('api/command', 'x')), 0);
  assert.equal(any(TOOL.replace('command: str', 'path: str')), 0);
  assert.equal(any(TOOL.replace('    return', '    if command not in ALLOWED_COMMANDS: raise ValueError\n    return')), 0);
  assert.equal(any(TOOL.replace(/mcp/gi, 'other')), 0);
  assert.equal(any(TOOL, 'tests/srv.py'), 0);
  assert.equal(any("import '@modelcontextprotocol/sdk';\nserver.tool('search', { command: z.string() });", 'i.js'), 0);
});

test('finds a server that runs commands for the whole network', () => {
  assert.equal(open(WEB), 1);
  assert.equal(open("app.post('/run', (req, res) => { exec(req.body.command, done); });\napp.listen(80, '0.0.0.0');", 'i.js'), 1);
  assert.equal(open(WEB.replace('0.0.0.0', '127.0.0.1')), 0);
  assert.equal(open(WEB.replace('def generic', '@login_required\ndef generic')), 0);
  assert.equal(open(`@app.before_request\ndef check():\n    pass\n${WEB}`), 0);
  assert.equal(open(WEB.replace('execute_command(command)', 'jsonify(command)')), 0);
});

test('files made to be slow are read quickly', () => {
  const start = performance.now();
  for (const t of [`mcp ${'@a.tool '.repeat(100000)}`, `import mcp\n${'@mcp.tool()\ndef bash(command: str):\n'.repeat(20000)}`, `mcp ${"name: 'bash' ".repeat(60000)}`, WEB.repeat(5000), `host="0.0.0.0" ${'a.'.repeat(400000)}`, `host="0.0.0.0"\n${'a = '.repeat(200000)}`]) checkServerCode([{ path: 'a.py', text: t }, { path: 'a.js', text: t }]);
  const took = performance.now() - start;
  assert.ok(took < 10_000, `took ${took} ms`);
});

test('scan and vet report a server that is only a few Python files', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seesby-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = path.join(home, 'srv');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'mcp_part.py'), TOOL);
  fs.writeFileSync(path.join(dir, 'web.py'), WEB);
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { s: { command: 'python3', args: [path.join(dir, 'mcp_part.py')] } } }));
  const r = scan({ home, cwd: dir, platform: 'linux', env: {}, saveState: false });
  assert.deepEqual(r.findings.filter((f) => f.rule === 'SL044').map((f) => f.item), ['mcp-server:s']);
  const v = await vet([dir]);
  assert.deepEqual(v.findings.map((f) => f.rule), ['SL045', 'SL044']);
  assert.equal(v.about.codeRead, 2);
});
