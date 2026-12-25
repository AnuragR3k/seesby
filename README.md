<p align="center">
  <a href="https://www.seesby.com">
    <img src="https://raw.githubusercontent.com/AnuragR3k/seesby/main/site/icon.svg" width="80" height="80" alt="Seesby logo" />
  </a>
</p>

<h1 align="center">Seesby</h1>

<p align="center">See everything your AI coding agents can load, and what changed.</p>

<p align="center">
  <a href="https://www.seesby.com"><strong>Website</strong></a> ·
  <a href="https://www.npmjs.com/package/seesby">npm</a> ·
  <a href="https://github.com/AnuragR3k/seesby/blob/main/docs/guide.md">Guide</a> ·
  <a href="https://github.com/AnuragR3k/seesby/blob/main/CHANGELOG.md">Changelog</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/AnuragR3k/seesby/main/.github/images/scan.png" width="100%" alt="A Seesby scan in a terminal: it lists the servers, skills and hooks of Claude Code and Cursor, grades the setup D, and warns about a server that uses plain HTTP" />
</p>

MCP servers, skills, plugins and hooks run with your files, your keys and your shell. Seesby lists them all, flags the risky ones, and tells you when one changes after you approved it.

```bash
npx seesby scan
```

Needs Node 18 or later. No account, no dependencies, and a normal scan sends nothing.

## What you get

- **One list.** Every server, skill, plugin and hook, under the agent that loads it.
- **Changes.** Anything new or edited shows up in each scan until you approve it.
- **Clear fixes.** A grade from A to F, and what to fix first.
- **A check before you install.** `npx seesby vet <package>` reads an npm or PyPI package or a GitHub repository without running it.
- **A live guard.** It stops servers you have not approved, and agents that try to read your SSH keys. For Claude Code, Codex and Cursor.
- **Pull request checks.** A [GitHub Action](https://github.com/AnuragR3k/seesby/blob/main/docs/guide.md#check-pull-requests) shows what a change gives to your agents.

Scans work with Claude Code, Codex, Cursor, Gemini CLI, GitHub Copilot CLI, VS Code, Claude Desktop, Devin, OpenCode, Kiro and Antigravity.

## Turn on the guard

```bash
npm install -g seesby
seesby scan
seesby guard on --write
```

What the first scan finds counts as approved, so read it first. In Codex, also type `/hooks` and trust the new hook. `seesby guard off --write` takes it out again.

## What it is not

Seesby is early, and it is not a sandbox. It catches accidents and simple attacks, and a clean scan is no promise that you are safe. See the [limits](https://github.com/AnuragR3k/seesby/blob/main/docs/guide.md#limits).

## Develop

```bash
git clone https://github.com/AnuragR3k/seesby.git
cd seesby
npm test
```

Found a security problem? See [SECURITY.md](https://github.com/AnuragR3k/seesby/blob/main/SECURITY.md).

[MIT licensed](https://github.com/AnuragR3k/seesby/blob/main/LICENSE).
