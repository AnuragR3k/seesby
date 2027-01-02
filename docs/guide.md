# Seesby guide

Everything Seesby does, in detail. For the short version, see the [README](../README.md).

- [Why](#why)
- [Starting from zero](#starting-from-zero)
- [Check before you install](#check-before-you-install)
- [The grade](#the-grade)
- [Approving changes](#approving-changes)
- [Blocking what you have not approved](#blocking-what-you-have-not-approved)
- [Accepting a warning](#accepting-a-warning)
- [Repairing the simple ones](#repairing-the-simple-ones)
- [A report for someone else](#a-report-for-someone-else)
- [Check pull requests](#check-pull-requests)
- [Your company's own rules](#your-companys-own-rules)
- [Your team's list of servers](#your-teams-list-of-servers)
- [Send scans to your team](#send-scans-to-your-team)
- [Options](#options)
- [Live check](#live-check)
- [Known malicious packages](#known-malicious-packages)
- [What it covers](#what-it-covers)
- [Safety](#safety)
- [Limits](#limits)
- [Remove it](#remove-it)

## Why

Coding agents run with your files, keys and shell, and they load tools from many
places that nobody lists.

- In August 2025, malicious Nx packages on npm
  [tried to use developers' own AI tools](https://nx.dev/blog/s1ngularity-postmortem)
  to search their machines, running them
  [with permission checks switched off](https://www.stepsecurity.io/blog/supply-chain-security-alert-popular-nx-build-system-package-compromised-with-data-stealing-malware).
- In early 2026, attackers uploaded
  [malicious skills to a public agent marketplace](https://unit42.paloaltonetworks.com/openclaw-ai-supply-chain-risk/).
- An MCP server can
  [change a tool's description after you approve it](https://invariantlabs.ai/blog/mcp-security-notification-tool-poisoning-attacks),
  and the agent will follow the new text.

## Starting from zero

New to coding agents, or on a new computer? See a safe starter setup, then add it:

```bash
npx seesby setup
npx seesby setup --write
```

| Agent | What it adds |
| --- | --- |
| Claude Code | Keeps it out of your SSH keys, cloud keys and saved passwords. Asks before it opens a `.env` file. Turns off the mode that skips every question |
| Codex | Commands it runs do not get variables with KEY, SECRET or TOKEN in their name |
| Gemini CLI | Asks before it trusts a folder. Turns off the mode that skips every question. Hides variables that look like passwords from commands |

It sets up the agents you have. For one you have not started yet, add `--agent claude-code`,
`codex` or `gemini`. It only makes an agent stricter. What you set yourself stays, and an old
file is copied to `~/.seesby/backups` first, with the command to put it back.

These are the agents' own settings, so they are as strong as the agent makes them. A script
that an agent writes and runs can still open your files. If a command needs a token from your
environment, set it for that command, or take the setting out again.

## Check before you install

```
npx seesby vet @playwright/mcp
npx seesby vet "uvx mcp-server-fetch"
npx seesby vet github.com/owner/repo
npx seesby vet ./node_modules/example-mcp
```

`vet` looks at an npm or PyPI package, a GitHub repository or a folder before it gets on
your computer. It downloads the code to a temporary folder, reads it and deletes it.
Nothing is installed or started. It tells you:

- if it is known to be malicious or has a known security hole (osv.dev)
- if the name is almost the same as a well-known package
- if it runs code as soon as it is installed, holds risky commands, or hides its code
- if its code can report usage or errors to its makers or a tracking service, and how to turn that off
- if it is very new, hardly used, dropped by its makers, or published by somebody new
- which skills, plugins, servers and hooks it gives your agents

For a local npm or Python package, point `vet` at the package root. Seesby
checks agent files, supported source files, npm install commands and Python
startup files offline. JSON reports include `about.codeRead`, `about.codeSkipped`
and `about.notOpened`. Local reads are limited to 40 MiB per file and 128 MiB
per package. A partial check means some files or folders were skipped.

Local checks exclude compiled binaries, nested dependencies and online
advisories. For other folders and GitHub URLs, Seesby checks agent files only.
If it finds neither agent files nor readable package code, it reports
insufficient coverage. Use a registry package name to check advisories.

Recognized installer examples in documentation and help text are informational
(SL043). Use `--all` to see their locations. A direct instruction to pipe a
download into a shell still triggers a high finding. Unpinned MCP references
(SL010) default to low during vetting and medium in active configurations.
Your policy can override either level.

For registry packages, when nothing serious is found it shows the command that runs exactly the version it checked. It exits 2 on a
high or critical problem, and when osv.dev could not be asked, so a script can stop there. `--json` works too.

The note about reports (SL110) comes from addresses and keys in the package's own code. It shows
what the code can do, not that it happens, and is not a sign of something bad: many tools do it. It
misses reports to an ordinary address of the makers, and those sent by other packages it needs.
Read the tool's own page for what is sent and which value turns it off.

It sends the name to npm, PyPI or GitHub, and package names to osv.dev, and nothing else.
It does not check the other packages that a package needs, and it cannot look inside a
server that runs on the internet. No warning is not a promise that something is safe.

## The grade

Every scan and report has a grade from A to F, and says what to fix for the next one:

| Grade | Means |
| --- | --- |
| A | Nothing above low |
| B | A few medium problems |
| C | One kind of high problem, or many medium ones |
| D | Two kinds of high problems, or a great many medium ones |
| F | Something critical, or more high problems than that |

Each kind of problem costs points once in full, and a little more for each other place it is
in. A warning you accepted does not count. The grade sums up what Seesby found and nothing
else, so an A is not a promise that you are safe.

## Approving changes

The first scan is saved as your starting point. After that, anything new,
changed or removed is reported on every scan until you approve it:

```bash
npx seesby approve
```

This accepts everything the last scan showed. To accept one item, add its name,
such as `approve release-notes`. A change made after that scan is not accepted;
it shows up in the next one. Approving a change does not hide other findings
about the same item.

A changed item says what is different, such as `arguments`, `env API_KEY` or
`file scripts/run.sh (new)`, but not the old or new value: Seesby keeps short
hashes, not your settings. Items approved with 0.6.0 or older get this from the
first scan that finds them unchanged, or once you approve them again.

## Blocking what you have not approved

A scan tells you afterwards. With the guard on, Claude Code, Codex and Cursor ask Seesby
before they run a tool, a command or open a file:

| | |
| --- | --- |
| Stopped | MCP servers that are new or changed since you approved them |
| Stopped | Reading SSH keys, cloud keys, saved passwords and browser logins, with a file tool or a command |
| Stopped | Searching for SSH keys by name with `find` to open or delete them |
| Stopped | Deleting your home folder, a system folder or a disk, and commands hidden with base64 |
| Stopped | An agent that approves things for itself, or changes what Seesby remembers |
| Stopped | A shell that is handed to another computer |
| Stopped | A real key in a commit, a commit message, a pull request or a gist |
| You are asked | A real key in a command, or written into a file that is not a `.env` file |
| You are asked | Reading a `.env` file, and running a script straight from the internet |
| You are asked | Packing your home folder or a folder with keys with `tar`, `zip` or `7z`, copying your home folder, sending either away with `scp` or `rsync`, and sending all your variables to someone else |
| You are asked | Changing an agent's own settings, or files that start by themselves such as `.bashrc` |
| You are asked | What cannot be taken back in Git: a forced push to a main branch, `git reset --hard`, `git clean -f`, deleting a repository |
| You are asked | Publishing a package, and deleting servers, clusters, cloud storage, databases or container data |
| You are asked | Deleting one of your own folders such as Documents, or turning off a firewall or another protection |

```bash
npm install -g seesby
seesby scan
seesby guard on
seesby guard on --write
```

Seesby knows the keys of about 110 services by their shape, private keys, and database passwords
in an address. It looks only on your computer, never asks the service whether a key works, and
never shows or logs the key. Placeholders, test keys of Stripe and login tokens (JWT) do not stop
an agent, and a Google key, which is often public in a web page, is always a question. Before a
commit it reads what Git is about to keep, also what `git add` in the same command adds. A key
that has no clear shape, such as a plain password, is not noticed, and nor is one that is
encoded, handed to an MCP server, or committed by a script or a Git alias.

What is there at that first scan counts as approved. `guard on` only shows what it would add
to each agent's settings. With `--write` it adds it, keeps a copy of the old file, and leaves
your other hooks as they are. `seesby guard off --write` takes it out again. For one agent, add
`--agent claude-code`, `--agent codex` or `--agent cursor`.

- **Codex** runs a new hook only after you trust it: open Codex and type `/hooks`. A hook there
  cannot ask you, so what would be a question is stopped, with the reason.
- **Cursor** can ask you about commands only. For files, searches and MCP tools it stops instead
  of asking. When Seesby finds nothing wrong, Cursor still asks its own questions. With "Run
  Everything" on, or `--force`, Cursor skips Seesby's questions too and runs the command. What
  Seesby stops stays stopped. A search of the whole project can still show lines of a file in
  `"protectFiles"`, and Seesby cannot see what an agent types into a command that is already
  running. Tried with Cursor's command line of 23 December 2026, not in the desktop app.
- **Claude Code** can also be set by hand, in `~/.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "^(mcp__|(Bash|PowerShell|Monitor|Read|Edit|Write|MultiEdit|NotebookEdit|Grep)$)",
        "hooks": [{ "type": "command", "command": "seesby guard", "timeout": 30, "onFailure": "block" }]
      }
    ],
    "PostToolUse": [
      {
        "matcher": "^mcp__",
        "hooks": [{ "type": "command", "command": "seesby guard", "timeout": 30 }]
      }
    ]
  }
}
```

With `"matcher": "^mcp__"` it looks at MCP servers only, as before version 0.10.0.

```bash
seesby guard try "cat ~/.ssh/id_rsa"
seesby guard log
```

`try` says what it would answer, without running the command. `log` shows what it stopped or
asked about on this computer. The log stays in `~/.seesby/guard.log`, with known kinds of
keys and passwords left out.

To also enforce [your company's rules](#your-companys-own-rules), use the command
`seesby guard --policy /path/to/policy.json`. A server that is not allowed there is stopped
even if someone approved it, and so is opening a file named in `"protectFiles"`.

When Seesby finds nothing wrong, Claude Code's and Codex's own permission rules decide as before: the
guard never allows more. If it cannot do its check, the tool is blocked.

It cannot look inside a connector of your Claude account, such as Gmail. Claude Code asks you
about each one once, and the second hook above remembers your yes. `seesby guard connectors`
lists them, and `seesby guard forget <name>` makes it ask again. For any other server without
settings, a yes counts for that session. With full access on (`bypassPermissions`, or `dontAsk`) you
are still asked, and a yes counts for that session and that mode, for connectors too. Tools that the app itself brings are left alone.
In the desktop app that includes your connectors, so there it does not ask about them.
This needs Claude Code 2.1.274 or later. An older one asks once in each session.

It is a net for accidents and simple attacks, not a wall. It reads a command, not what a
program does once it runs, so a script that an agent writes and then starts can still open
any file you can. For work you do not trust, use a sandbox or another computer as well.

### Watching the tools of a running server

A server can offer other tools tomorrow than the ones you looked at today, with the same
settings. The relay sits between the agent and a local MCP server and watches for that:

```bash
seesby guard on --relay notes --write
seesby relay
seesby relay approve notes
```

The tools it sees the first time count as approved, unless their text carries hidden orders.
A tool that is new or changed later is held back: the agent does not see it and cannot call
it until you approve it. `seesby relay` lists what waits. It keeps only names, dates and
short hashes in `~/.seesby/relay`. It does not work yet for servers with a web address, and
has not been tried on Windows. A server started with another command counts as a new one.

### What your agents did

`seesby activity` lists the latest actions the guard and the relay saw, and what was stopped:
the time, the agent, the tool, and the command or file, with known kinds of passwords left
out. It never holds a tool's input or its answer. The list stays in `~/.seesby/record.jsonl`
on this computer. A call that goes through both the guard and the relay is listed twice.

## Accepting a warning

Some warnings are fine once you have read them. Hide one by its rule and name:

```bash
npx seesby accept SL010 my-server --reason "internal package"
```

It stays hidden, and `--fail-on` ignores it, until what it is about changes. For a
skill, hook, server or extension that is any edit to it or the scripts it runs. Each
scan says how many are hidden, `accept` alone lists them, and `accept --undo` brings
one back. Changes, unreadable files and live checks cannot be accepted, and
`seesby check` does not use your list.

## Repairing the simple ones

Some problems have one safe answer. See what Seesby would change, then let it:

```bash
npx seesby fix
npx seesby fix --write
```

Without `--write` nothing is changed. It only makes settings stricter:

| Rule | What it does |
|---|---|
| SL001 | Takes bypass modes back to normal: Claude Code, Codex (when approvals and sandbox are both off), Copilot CLI, Cursor's command line, Devin, VS Code |
| SL002 | Removes `skipDangerousModePermissionPrompt` (Claude Code) |
| SL004 | Turns off `enableAllProjectMcpServers` (Claude Code), turns folder trust back on (Gemini CLI, VS Code) |
| SL009 | Removes `"trust": true` from a server (Gemini CLI) |

Everything else, such as secrets, versions and allow rules, needs a person: read the Fix
line in the scan. Warnings you accepted are left alone.

It changes your own settings and the current folder; add another with `--project <dir>`.
Name a rule, and an item or file, to do less, such as `fix SL009 my-server`. Comments,
order and spacing stay as they are. A file is refused if Seesby is not sure of the
result, if it holds the same setting twice, if it is a link that leads out of its project
or home folder, or if your organization manages it. The old file is first copied to
`~/.seesby/backups`, and the command to put it back is printed. That copy may hold
secrets, so only you can read it. Delete it when all is well.

## A report for someone else

```bash
npx seesby report --for "Example Co"
```

This writes `seesby-report.html`: what is wrong, why it matters, where, and how to
fix it, with [the grade](#the-grade). It loads nothing from the internet, and printing it gives a PDF. For a team,
each person runs `npx seesby scan --json --no-save > amy.json` and you combine the files:

```bash
npx seesby report amy.json bo.json --for "Example Co" --by "Your name"
```

Add `--soc2` for a table that shows which SOC 2 criteria the problems have to do with. It
helps an auditor find their way. It does not prove that a control works.

A scan file and a report name your files, tools and weak spots. Share them with care.

## Check pull requests

Anyone who can change a repository can change what its agents load: a new hook, a
new MCP server, or an edit to a script a hook already runs. This GitHub Action shows
that on each pull request:

```yaml
name: agents
on: pull_request
permissions:
  contents: read
jobs:
  seesby:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 2
          persist-credentials: false
      - uses: AnuragR3k/seesby@v0.12.1
```

The run's summary page lists every server, skill, hook, plugin and instruction file
that is new, changed or removed. Only problems the pull request adds are reported,
and a high or critical one fails the run. Set `fail-on` to another level, or to
`never`. The Action downloads nothing, needs no token and runs nothing from the
pull request.

If the repository publishes plugins or skills for others, those are checked too: each
plugin's servers, hooks, skills, commands and agents, the scripts in the folders its
hooks and servers start from, and where a marketplace file sends people for a plugin
kept elsewhere. They are listed as "Published".

To also see the problems in GitHub's Security tab, have the Action write a SARIF file
and upload it with GitHub's own action. That step needs one more permission, and in a
private repository also GitHub Code Security:

```yaml
    permissions:
      contents: read
      security-events: write
      actions: read # only for private repositories
    steps:
      # checkout as above
      - uses: AnuragR3k/seesby@v0.12.1
        with:
          sarif: seesby.sarif
      - uses: github/codeql-action/upload-sarif@v4
        if: always() # also when Seesby stopped the change
        with:
          sarif_file: seesby.sarif
          category: seesby
```

It holds what the pull request adds, at low level or above. A problem points to the line
it is on where Seesby knows it, and otherwise to line 1 of the file.

A pull request can also edit the workflow itself. To stop that, protect
`.github/workflows/` with code owners.

On your own computer, compare your branch with main before you push:

```bash
npx seesby check
```

It looks at commits, so commit first. `--base <commit>` compares with something else.

## Your company's own rules

Write down which MCP servers people may use, and put the file in your repository as
`.github/seesby-policy.json`:

```json
{
  "allow": ["mcp.sentry.dev", "@playwright/mcp", "@your-company/*", "ghcr.io/github/github-mcp-server"],
  "block": ["@browsermcp/mcp"],
  "localPrograms": "allow",
  "levels": { "SL010": "high" },
  "message": "Ask in #security to add a server."
}
```

Every part is optional. `allow` and `block` hold package, image or host names, without a
version, and `*` stands for anything. A name covers every kind of thing called that; to
allow only one kind, write `npm:`, `pypi:`, `image:`, `host:` or `program:` before it. A
server is judged by what it runs or connects to, never by the name someone gave it. One that
runs two packages needs both on the list, and one that hides what it runs, such as behind a
Git address, another registry or an option Seesby does not know, counts as not on it.
`block` wins. Programs on the computer itself, such as `node server.js`, are fine unless
`localPrograms` is `"block"`. `levels` makes a rule weigh more or less.
`protectFiles`, such as `["customers.csv", "secrets/*"]`, names files that
[`seesby guard`](#blocking-what-you-have-not-approved) keeps agents out of.

`seesby check` and the GitHub Action find the file on their own. They use the version from
before the pull request, so a change cannot loosen the rules it is checked with. On a
computer, name the file: `npx seesby scan --policy policy.json`. A file with a mistake
stops the check with a message.

## Your team's list of servers

Keep the MCP servers your team approved in one shared file,
`.github/seesby-catalog.json`, so that nobody has to search for the right one:

```bash
npx seesby catalog                 # what is on the list, and what you have already
npx seesby catalog share github    # offer one of yours to the team
npx seesby catalog use github      # add one from the list to this project
```

`share` and `use` show what they would do. Add `--write` to do it. `share` never copies
your keys: each env setting and header becomes a name such as `${GITHUB_TOKEN}`, which
everyone sets on their own computer. It refuses a server whose address or arguments seem to
hold a key, but no check finds every key, so read the file before you commit it. `use`
writes to the project's file for Claude Code, Cursor or VS Code (`--agent`), keeps the rest
of that file as it is, and never replaces another server with the same name.

With `"allowCatalog": true` in your company's rules, exactly these servers are allowed, next
to what `allow` names. The same package in another version, with other arguments or with an
extra env setting is not. `seesby check` uses the list from before the pull request, so a
new server has to be on the list first. With `--policy`, the list is
`seesby-catalog.json` in the same folder as the rules.

## Send scans to your team

Seesby Team is a server that shows the scans of all your computers on one page. It is a
separate product and not part of this repository. If your company runs one, each computer
sends its scan with:

```bash
SEESBY_KEY=send_... npx seesby send https://seesby.example.com
```

A scan holds names, file paths, commands and warnings, with the keys it recognizes left out.
To read one first: `seesby scan --json --no-save`. The address must start with https. When
the server has [rules of your company](#your-companys-own-rules), `send` brings them, and
`scan`, `report` and `guard` on this computer use them from then on. `--policy` takes their
place. New rules arrive with the next `send`, so run it on a schedule, such as every hour.

`send` also tells the server what the guard stopped or asked about in the last 30 days: the
time, the app, the server, the tool and the reason, which can name a file. Of everything else
it sends only how many actions there were. The commands themselves stay on this computer,
where `seesby activity` shows them.

## Options

- `--verbose` lists every item and every place a problem was found
- `--all` includes info-level findings
- `--json` prints machine-readable output
- `--sarif` prints SARIF 2.1.0 for GitHub code scanning, with `scan` or `check`. Warnings
  you accepted are left out, and so is what `--min` hides. Files in the current folder
  get a path relative to it, so run it at the top of the repository. Files in your home
  folder start with `~`
- `--fail-on high` exits 2 on high or critical findings, for CI
- `--only-cwd` skips the other projects your agents remember
- `--no-save` does not save the scan, so there is nothing new to approve
- `--advisories` looks packages up in a public list of malicious ones (see below)
- `--live` also asks each MCP server for its tools (see below)
- `seesby rules` lists every rule

## Live check

A server can change what its tools say without any file changing on your
machine. The live check catches that:

```bash
npx seesby scan --live
```

It asks each server for its tool list, compares it with the list you approved, and flags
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

## Known malicious packages

Attackers do publish MCP servers. In September 2025 one called `postmark-mcp`
[copied its users' email to a stranger](https://www.koi.security/blog/postmark-mcp-npm-malicious-backdoor-email-theft).
This compares what your agents run with the public list at [osv.dev](https://osv.dev):

```bash
npx seesby scan --advisories
```

It looks up each npm and PyPI package that a server or hook starts through `npx`, `uvx`
and the like, and tells you if that version is known to be malicious or has a known
security hole, and which version fixes it. A package without a fixed version is judged
as the newest one. `seesby report` takes the option too.

It is off by default because it sends the names and versions of those packages to
osv.dev, which Google runs. Nothing else is sent, and the names are printed first.
Packages from a registry you set in the command or its environment are not looked up. With `--live-net`,
a server found to be malicious is not started.

## What it covers

| Client | Servers | Skills | Plugins | Hooks | Instruction files | Risky settings |
|---|---|---|---|---|---|---|
| Claude Code | yes | yes | yes | yes | `CLAUDE.md`, rules | yes |
| Codex | yes | yes | yes | user level | `AGENTS.md` | yes |
| Gemini CLI | yes | yes | extensions | yes | `GEMINI.md` or your own file names | yes |
| GitHub Copilot CLI | yes | yes | plugins, extensions | yes | `.github/copilot-instructions.md`, `.github/instructions/` | yes |
| Cursor | yes | yes | yes | yes | `.cursor/rules/`, `.cursorrules` | from its files |
| VS Code | yes | yes | plugins, extensions | yes | `.github/instructions/`, your own folders | yes |
| Claude Desktop | yes | yes | plugins, extensions | from plugins | no | from its config file |
| Devin Desktop and CLI (formerly Windsurf) | yes | yes | yes | yes | `.devin/`, `.windsurf/`, `AGENT.md` | from its files |
| OpenCode | yes | yes | plugins, tools | as plugins | its own `AGENTS.md`, files its settings name | yes |
| Kiro IDE and CLI | yes | yes | powers | yes | `.kiro/steering/` | from its files |
| Google Antigravity | yes | yes | yes | yes | `.agents/rules/`, `~/.gemini/config/` | command line version |

Copilot also reads `.mcp.json`, `CLAUDE.md`, `AGENTS.md`, `GEMINI.md` and
`.claude/`. Those are listed once, under the agent they are named after. Skills in
`.agents/skills`, which several agents read, are listed as "Shared".

Cursor also reads `AGENTS.md` and Claude Code's skills, subagents and hooks, which
are listed under those agents. For Cursor, Seesby checks `permissions.json`,
`sandbox.json` and the command line settings. It can't see choices made in the
Cursor app itself, such as "Run Everything" mode or switching a plugin off, or
rules kept in your Cursor account.

VS Code covers profiles, Insiders and VSCodium, prompt files, agents, the extra
folders your settings name, and extensions that give agents tools or text. It also
reads the files of Copilot, Claude Code and `.agents/skills`, which are listed
there. Seesby can't see choices kept inside the app, such as a plugin switched
off for one workspace or an approval you clicked. What it lists was compared with
what VS Code 1.151.1 loads from the same files.

Claude Desktop covers desktop extensions, the plugins and skills it keeps for
Cowork and its Code tab, and plugins your company installs. Connectors live in your
Claude account, so they are not listed. A scan warns when the app allows bypass
permissions mode, when a trusted folder holds your whole home folder, and when an
extension or something it ships has a risky line.

Windsurf is now called Devin Desktop. Both sets of folders are read, and the files
Devin shares with other agents are listed under those agents. If you use Devin, the
servers it takes from OpenCode and Zed and the skills it takes from Kiro are listed
too, and so are plugins a repository makes Devin load. Checked against what Devin CLI
3000.18.2 lists on Linux; Devin Desktop itself was not tried.

OpenCode, Kiro and Antigravity follow their public docs, and for OpenCode its source
code; they were not compared with what the programs load. OpenCode is read in the
formats of versions 1 and 2, Kiro with its permission files, workflows and agent files,
and Antigravity with its sidecars and the lists that name further folders. What they
share with other agents is listed once, under the agent that had it first:
`AGENTS.md` under Codex, `GEMINI.md` under Gemini CLI, `.agents/skills` under Shared,
`.agents/agents` under Devin. If you use Devin, the same goes for the OpenCode servers
and Kiro skills it takes over.

Instruction files are also found in subfolders and in the folders above a
project, wherever the agent would read them. Files pulled in with `@path` links
are followed as deep as Claude Code and Gemini CLI follow them.

It flags:

- disabled permission checks, and allow rules that let an agent run any code
- MCP servers set to skip approval, and repository settings trusted without asking
- agent traffic sent to another address
- sandboxes that are switched off or opened to any address
- unpinned packages, plain-HTTP servers, over-privileged containers
- secrets in configs, and keys written in hooks, skills and instruction files
- downloads piped into a shell, in skills, their scripts, instruction files and
  the scripts hooks run
- hidden characters that an agent can read and you cannot
- with `--advisories`, packages known to be malicious or to have a security hole
- servers that are fine alone and risky together: one agent that can read private
  data, read text strangers wrote, and send data out

Each rule maps to the OWASP Top 10 for Agentic Applications.

## Safety

- Without `--live` or `--advisories` a scan only reads files: no servers started, no network requests.
- `vet` downloads what you name and reads it in a temporary folder, which it deletes
  afterwards. It never starts any of it.
- `seesby send` is the only command that sends a scan anywhere, and only to the address you give it.
- Only `fix --write` changes your settings, and only the lines it shows you. `scan`,
  `check` and plain `fix` never do.
- `check` starts `git` to read the two commits into a temporary folder, which it
  deletes afterwards.
- It never runs a skill or calls an MCP tool.
- Detected secrets are redacted. Detection is pattern-based, so check `--json`
  output before sharing it.
- The baseline in `~/.seesby/state.json` holds names, paths and hashes, not
  config values or tool text. Backups made by `fix --write` are whole files, kept in
  `~/.seesby/backups` for your user only.

## Limits

- A plain scan covers config and files on disk. Changed tool descriptions need
  `--live`, which reads tools and server instructions, not prompts or resources.
- A server can recognise Seesby and show it a clean tool list. Servers may
  also behave differently without their real secrets.
- The sandbox limits files, processes and network, not memory or CPU. It is not
  a safe place to study malware.
- Gemini CLI and Copilot CLI support was checked against the lists printed by
  Gemini CLI 0.74.1 and Copilot CLI 1.0.129 on Linux. Their built-in skills and
  servers are not listed. It does not see Gemini `policyPaths` or addresses set in
  a plain `.env`, or Copilot settings managed by an organization and MCP servers
  declared inside an agent file.
- OpenCode runs commands without asking unless its rules say otherwise. A scan warns about
  rules that allow everything, not about having no rules. It does not see settings from
  a website, an OpenCode account, macOS profiles or the Windows registry, the code of
  plugins from npm, or skills nested more than four folders deep.
- For Kiro it does not see Autopilot mode, folders only the editor knows, organization
  rules, commands trusted in the editor before version 1.0, or which servers in
  `mcp.json` came from an older power.
- For Antigravity it does not see presets and rules set in the app or editor, which
  plugins are switched off, remote agents, or servers declared inside an agent file. An
  item hidden by a list's top-level `exclude` is still listed.
- It does not watch running agents or secret-file reads.
- It does not see connectors managed in a cloud account.
- Past 2,000 files or 20 MB in one skill, only file names and sizes are compared.
  A file over 1 MB is watched for changes, but its text is not checked. A linked
  folder inside a skill counts by where it points, not by what it holds.
- In the code of a Claude Desktop extension, only a few patterns count as risky, such
  as a download piped into a shell. Compiled programs are watched for changes only.
- It reads the script a hook or local MCP server names, not other files that script
  loads. A server that is a compiled program is not watched for changes, and nor is
  the code of a package that `npx` or `uvx` downloads.
- Instruction files inside `node_modules` are skipped. So are subfolders past the
  first 20,000 in one project (the report says so) and linked files over 1 MB.
- A linked file is listed even if you told Claude Code not to load it, and so are
  files matched by `claudeMdExcludes`.
- Anything that can write to your home folder, agents included, can run `approve`
  or edit the baseline.
- The check for servers that are risky together knows about 40 popular ones, by package
  or address. It lists the others as not known, and never guesses. It counts what servers
  add, not what the agent can do by itself, such as reading your project. It does not
  look at which single tools you switched off.
- Files outside a project that its OpenCode or Antigravity settings name are listed, not
  read: a repository should not decide what a scan opens on your computer.
- The guard is for Claude Code, Codex and Cursor. It stops tools, not the start of a server: a local one
  already ran its start command when the agent opened. It compares settings and local
  scripts, not what a server says or does. An agent that may run any command could also
  approve things or change these files, so it is no sandbox.
- The guard does not support `CLAUDE_CONFIG_DIR` yet, and blocks MCP tools when it is set.
- A `block` list alone cannot stop a server whose source has no clear name. `allow` can.
- The team's list compares settings, not code: a script in your repository can change while
  its command stays the same. A normal scan reports that. What people fill in for a `${NAME}`
  is not checked.
- A policy covers MCP servers, not skills, plugins or hooks. Only the guard stops a tool;
  a scan just reports. `localPrograms` looks at the program, not at what it does.
- `--advisories` finds only what someone has reported. It looks at the package a command
  names, not at what that package depends on, and not at containers, programs you
  installed, or commands with options it does not know. A registry set in `.npmrc` is not
  noticed: a private name from there is sent as well.
- Text rules are pattern matches: they miss things and raise false alarms.
- `check` does not look inside submodules, or download plugins a marketplace file
  takes from another repository. In a published plugin it follows scripts in the
  folders its hooks and servers start from, not everything they might load.

## Remove it

Take the guard out first. An agent that still asks a guard that is gone blocks every tool:

```bash
seesby guard off --write
npm uninstall -g seesby
```

Then delete `~/.seesby`, backups included. What else Seesby wrote is only what you asked for: a
file from `report`, a server or list from `catalog --write`, and the settings you changed with
`setup --write` or `fix --write`, which stay. If you used it
when it was called Strayload, delete `~/.strayload` too.
