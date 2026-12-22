# Strayload

See every MCP server, skill, plugin and hook your AI coding agents can load,
flag risky settings, and catch changes between scans.

v0.1, not published to npm yet.

## Use

```bash
node bin/strayload.js scan
```

Needs Node 18 or later. No dependencies, no account.

- `--verbose` lists every item, `--all` includes info-level findings
- `--json` prints machine-readable output
- `--fail-on high` exits 2 on high or critical findings, for CI
- `--only-cwd` skips the other projects your agents remember
- `--no-save` leaves the drift baseline alone
- `--live` also asks each MCP server for its tools (see below)
- `strayload rules` lists every rule

## Live check

A server can change what its tools say without any file changing on your
machine. The live check catches that:

```bash
node bin/strayload.js scan --live
```

It asks each server for its tool list, compares it with last time, and flags
tool text that looks like a hidden instruction. It never calls a tool. It is
off by default because it has to start or contact your servers.

- **Local servers** run in a `bwrap` sandbox: no home folder, no other
  processes, no network, read-only code, and placeholders instead of values
  that look like secrets. Linux only for now; needs the `bubblewrap` package.
- **`npx` and `uvx` servers** download their code on start, so they are skipped
  unless you add `--live-net`. That gives sandboxed servers network access,
  including to services on your own machine.
- **Remote servers** are contacted without configured headers or credentials.
  Servers that need sign-in are reported as not checked. A token inside the
  path of a server's own URL is still sent to that server.

## What it covers

| Client | Servers | Skills | Plugins | Hooks | Risky settings |
|---|---|---|---|---|---|
| Claude Code | yes | yes | yes | yes | yes |
| Codex | yes | yes | yes | user level | yes |
| Cursor, Claude Desktop, VS Code, Windsurf | yes | no | no | no | no |

It flags disabled permission checks, wildcard shell rules, unpinned packages,
plain-HTTP servers, secrets in configs, downloads piped into a shell,
over-privileged containers and risky skill text. Each rule maps to the OWASP
Top 10 for Agentic Applications.

## Safety

- Without `--live` it only reads files: no servers started, no network requests.
- It never runs a skill or calls an MCP tool.
- Detected secrets are redacted. Detection is pattern-based, so check `--json`
  output before sharing it.
- The baseline in `~/.strayload/state.json` holds names, paths and hashes, not
  config values or tool text.

## Limits

- A plain scan covers config and files on disk. Changed tool descriptions need
  `--live`, which reads tools and server instructions, not prompts or resources.
- A server can recognise Strayload and show it a clean tool list. Servers may
  also behave differently without their real secrets.
- The sandbox limits files, processes and network, not memory or CPU. It is not
  a safe place to study malware.
- It does not watch running agents or secret-file reads.
- It does not see connectors managed in a cloud account.
- Very large skills are hashed up to 200 files or 2 MB.
- Text rules are pattern matches: they miss things and raise false alarms.

## Develop

```bash
npm test
```
