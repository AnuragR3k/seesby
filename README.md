# agentfleet

See every MCP server, skill, plugin and hook your AI coding agents can load,
flag risky settings, and catch changes between scans.

Working name. v0.1, not published to npm yet.

## Use

```bash
node bin/agentfleet.js scan
```

Needs Node 18 or later. No dependencies, no account.

- `--verbose` lists every item, `--all` includes info-level findings
- `--json` prints machine-readable output
- `--fail-on high` exits 2 on high or critical findings, for CI
- `--only-cwd` skips the other projects your agents remember
- `--no-save` leaves the drift baseline alone
- `agentfleet rules` lists every rule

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

- Read-only: it never starts an MCP server or runs a skill.
- It makes no network requests.
- Detected secrets are redacted. Detection is pattern-based, so check `--json`
  output before sharing it.
- The baseline in `~/.agentfleet/state.json` holds names, paths and hashes, not
  config values.

## Limits

- Drift covers config and files on disk. It cannot see a remote server changing
  its tool descriptions, because that needs a live connection.
- It does not watch running agents or secret-file reads.
- It does not see connectors managed in a cloud account.
- Very large skills are hashed up to 200 files or 2 MB.
- Text rules are pattern matches: they miss things and raise false alarms.

## Develop

```bash
npm test
```
