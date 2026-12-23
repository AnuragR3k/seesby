# Changelog

## Unreleased

- Covers Cursor fully: skills, plugins, hooks, commands, subagents, worktree setup
  commands and risky settings, on top of servers and project rules.
- Checked against Cursor's own command line version: also finds plugins made for
  Claude Code, team hooks, and rules and subagents in folders above or below a project.
- Scans the folders you have opened in Cursor.
- No longer reports `Bearer ${env:TOKEN}` in a header as a written secret.

## 0.1.0

First version.

- Lists MCP servers for Claude Code, Claude Desktop, Codex, Cursor, Gemini CLI,
  GitHub Copilot CLI, VS Code and Windsurf, plus skills, plugins and hooks for
  Claude Code, Codex, Gemini CLI and Copilot CLI.
- Lists instruction files such as `CLAUDE.md`, `AGENTS.md` and `GEMINI.md`, also in
  folders above and below a project, and the files they pull in with `@path` links.
- Flags risky settings, unpinned packages, secrets in configs and risky skill text.
- Flags hidden characters, and checks the scripts that skills and hooks run.
- Flags allow rules that run any code, and agent traffic sent to another address.
- Reports what is new, changed or removed until you run `strayload approve`.
- Explains each problem once, worst first, and says what to do first.
- `--live` checks MCP servers for changed or suspicious tool text, with local
  servers sandboxed on Linux.
