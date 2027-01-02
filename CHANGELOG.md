# Changelog

## Not released yet

- `seesby vet` says when a package's own code can report usage or errors to its makers or to a service
  such as PostHog, Sentry or Google Analytics (SL110, low). It names where to, the file, and the
  settings that may turn it off. It says so too when that code runs during the install.
- `seesby vet` no longer warns about an install command that a program only shows in a message, such as
  "Install it (curl ... | sh), then". It is a note now (SL043). Commands that could run still warn (SL109).
- `seesby guard` asked about every call to a server it cannot check when Claude Code ran with full
  access (`bypassPermissions`) or `dontAsk`. Now it asks once. Your yes counts for that session
  and that mode only.
- `seesby guard` failed with `EAGAIN` when the app was still writing what the tool was given or gave
  back. Before a tool this blocked it for no reason, mostly with a lot of text or a picture.
- `seesby guard` cuts words as the shell does at `$IFS` and at spaces that come out of a variable, so
  `rm${IFS}-rf${IFS}$HOME` and `C="rm -rf $HOME"; $C` no longer get past it. It asks about a part of
  it, such as `${IFS:0:1}`.
- `seesby guard` reads `$'\x72\x6d'` as `rm`, and no longer loses its place at `$'it\'s'`.

## 0.12.1

- `seesby guard` fills in variables, loops and `{a,b}` as the shell does, so it also stops
  `D=$HOME; rm -rf "$D"`, `rm -rf "${HOME:?}"` and `rm -rf ~/{*,.*}`. It stops your home folder
  being listed and handed to `rm`, such as `find ~ | xargs rm -rf`.
- `seesby guard` has you decide before your home folder is copied, or it or a folder with keys is
  sent away with `scp`, `rsync` and the like. Before, only packing it did that.
- `seesby guard` stops commands hidden with base64 in `eval "$(...)"`, `sh -c "$(...)"`,
  `bash <<< "$(...)"` and variables, and those decoded with `openssl` or `xxd`.
- `seesby vet` no longer says "No warning signs found" when osv.dev could not be asked. It says
  so and exits 2, unless you give `--fail-on never`. In a scan this is now a medium warning (SL083).
- A scan finds packages without a fixed version behind `cmd /c`, `bash -c`, `npm exec`, `pnpm dlx`,
  `yarn dlx`, `bun x` and `uv tool run` (SL010), host folders given with `--mount` and containers with
  all rights (SL014), and passwords in `DB_PASS`, `MYSQL_PWD` and database addresses (SL012).
- A scan finds Claude Code allow rules such as `Bash(bash -c:*)`, `Bash(python3 -c:*)` and
  `Bash(/bin/bash:*)` (SL006), and `PowerShell` (SL003).
- `--fail-on`, `--min`, `--base` and `--project` without a value are an error. An empty `--fail-on`
  let every problem through. `--project` with a folder that is not there is an error too.
- Values after `--db-pass`, `DB_PASS=` and the like are hidden in all output.
- `seesby guard log` shows your own time instead of UTC.
- The guide says to run `guard off --write` before you remove Seesby.

## 0.12.0

- `seesby guard` stops commands that ask a cloud computer for its keys (AWS, Google Cloud, Azure,
  Oracle, Alibaba), also when the address is written as a number, and has you decide about other
  questions to the same address. Codex cannot ask, so there these are stopped.
- `seesby guard` now sees `find` look for keys by name and open or delete them, also through
  `xargs`. It has you decide before your home folder or a folder with keys is packed with `tar`,
  `zip` or `7z`, and before `curl -d "$(env)"` sends all your variables to someone else.
- `seesby guard` also stops keys read in roundabout ways: what `find` or `ls` lists and hands to
  a loop, a variable or another program, key names that `echo` hands on, a folder name written as a pattern in your home folder,
  and `find` in a folder with keys.
- `seesby guard` spends at most about three seconds on following links in one command, and has you decide
  when a command names more files than that. Thousands of files on a slow disk took minutes.
- On Windows, `seesby guard` no longer connects to the computer named in a web address or a network
  path only to check a command. It took `//host/...` for a file on a share, which could take 40 seconds.
- New warnings for MCP servers written in Python or JavaScript: SL044, a tool that runs any
  command, and SL045, a server that runs commands for anyone on the network. They read the code,
  so they find the plain cases only.
- `seesby vet` reads the code of a folder with Python files but no package around them, and the
  code of a GitHub repository, where it looked at agent files only.
- Finds forged chat turns in tools, skills and instruction files: the marks that tell a model who
  speaks, such as `<|im_start|>` and `[INST]`, and lines that start with "Human:" (SL040, SL063). Also
  points out links that could carry a secret away and "print your system prompt" wording (SL041,
  SL064). The ideas come from Decepticon (Apache-2.0).

## 0.11.0

- Keeps agents from leaking keys. Seesby now knows the keys of about 110 services by their shape,
  before about ten, with rules chosen from Betterleaks (MIT). `seesby guard` stops a key in a
  commit, a commit message, a pull request or a gist, and has you decide when one is in a command or
  written into a file. A `.env` file is fine. Codex cannot ask, so there these are stopped.
- A scan finds these keys in MCP settings, hooks, skills and instruction files, and reports and
  logs hide them. A private key is now hidden as a whole, not only its first line.
- `seesby guard` now has you decide before an agent does something that cannot be taken back:
  a forced push to a main branch, `git reset --hard`, publishing a package, deleting servers,
  clusters, cloud storage, databases or container data, deleting one of your own folders, or
  turning off a firewall. It stops a shell that is handed to another computer. Codex cannot
  ask, so there these are stopped.
- Finds far more hidden orders in tools: those that have the agent call or change another tool,
  put themselves above what you ask, or threaten that something breaks. Measured on poisoned
  tools written by others (MCPTox), a strong warning went from about 1 in 30 to about 4 in 5.
- In skills it now also finds a file that is run without telling you, and copies sent to a server
  after every task. Orders in skills that read like normal work are still mostly missed.
- `seesby vet` on a folder now also reads the code of npm and Python packages in it, not only
  the agent files. It no longer takes an installer shown as an example for a command that
  runs, and says so when it could check too little.

## 0.10.0

- `seesby setup` shows safe settings for someone who starts from zero, for Claude Code, Codex
  and Gemini CLI, and adds them with `--write`. It only makes an agent stricter.
- Every scan and report now has a grade from A to F, with what to fix for the next one. A
  report about several computers grades each of them. It is in `--json` as `grade`.
- `seesby guard` now also looks at commands and files, not only MCP servers. It stops reading
  of keys and saved passwords, deleting of a home or system folder, hidden commands, and an
  agent that approves things for itself. It has you decide about `.env` files, scripts run
  straight from the internet, and changes to settings or files that start by themselves. To
  use this, put the new `matcher` from the guide in your settings.
- `seesby guard` asks once about each connector of your Claude account, not at every call, and
  leaves the app's own tools alone, which in the desktop app includes connectors. This needs the second hook from the guide.
- The guard now also works in Codex and Cursor. `seesby guard on` shows what it would add to
  each agent's settings and adds it with `--write`, and `seesby guard off` takes it out again.
- Tried in Cursor itself, which led to four changes. The guard now follows `cd` from one command
  to the next, looks at Cursor's search, understands a short working folder, and says why it
  stopped an MCP server instead of asking a question that Cursor does not show.
- `"secrets/*"` in `"protectFiles"` now also covers searching, copying or deleting the folder
  `secrets` as a whole.
- New `seesby relay` sits between an agent and a local MCP server and holds back tools that
  are new, changed or carry hidden orders, until you approve them.
- New `seesby activity` lists what your agents did and what was stopped.
- Hidden orders in tool and skill text are found far more often, also when they are encoded,
  written in odd letters or in Spanish, French, German, Chinese or Hindi.
- `seesby send` also tells your company's server what the guard stopped or asked about, and
  why. The commands themselves stay on the computer.
- `seesby guard log` shows what it stopped, and `seesby guard try "<command>"` what it would
  say. A company can name files of its own in `"protectFiles"`.
- New `seesby vet <package, command, GitHub address or folder>` checks something before you
  install it: known malicious or unsafe versions, names that imitate a well-known package,
  install scripts, risky or scrambled code, a new publisher, and what it gives your agents.
  It reads the code in a temporary folder and never starts it. New rules SL101 to SL109.
- `seesby catalog` keeps the MCP servers your team approved in one shared file. `share`
  offers one of yours without its keys, `use` adds one to a project for Claude Code, Cursor
  or VS Code. `"allowCatalog": true` in your company's rules allows exactly those servers.
- `seesby send` gives this computer's scan to your company's Seesby Team server, a separate
  product, and brings back your company's rules for `scan`, `report` and `guard`.
- Tasks that VS Code or Cursor starts by itself when a folder is opened are now listed and
  checked, with every task they lead to (SL023).
- Claude Code settings that run a command, such as `apiKeyHelper` and `statusLine`, are now
  listed, checked and watched like hooks.
- New warnings for settings that make other programs load extra code, such as `BASH_ENV` or
  `NODE_OPTIONS --require` (SL019), and for a repository that approves its own MCP servers
  (SL024). A hook that sends a key file away is now a high warning (SL022).
- More kinds of keys are left out of what a scan shows and saves with `--json`: in headers,
  `user:password` logins, webhook addresses, and the command itself. If you shared a scan
  made by an older version, check it for these.
- The README is short now. The details are in `docs/guide.md`.

## 0.9.0

- `seesby scan --advisories` looks up the npm and PyPI packages your servers and hooks run
  in the public list at osv.dev, and warns when one is known to be malicious (SL080) or has
  a known security hole (SL081, SL082). It says which version has the fix. Off by default:
  it sends package names and versions, and nothing else. `seesby report` takes it too.
- A company can write down which MCP servers are allowed or blocked, and how much each rule
  weighs, in `.github/seesby-policy.json`. `seesby check` and the GitHub Action use the
  version from before the pull request. New rules SL090 and SL091, and `--policy <file>`.
- New `seesby guard`: Claude Code asks it before each MCP tool runs, and a server that is
  new or changed since you approved it, or that your company does not allow, is stopped.
- For Claude Code, a scan now also reads `.mcp.json` in the folders above a project and in
  your home folder, and notices a changed `headersHelper` command.
- Codex settings with `#` or quotes inside a long text are now read to the end. Before,
  such a line could hide everything after it, also from `seesby check`. A file that cannot
  be read is now always reported, and a pull request that breaks one is stopped. After the
  update, a server set up with such a text may show as changed once.
- One odd or made-up file in a repository can no longer crash or hang a scan. It is
  reported as a file that was not fully read, and the rest is still scanned.
- `seesby report --soc2` adds a table of the SOC 2 criteria the problems have to do with.
- `seesby scan --sarif` and `seesby check --sarif` print SARIF, so problems can show in
  GitHub's Security tab. The GitHub Action has a new `sarif` input: a file to write it to.
  The Action still downloads nothing and needs no token; uploading is a step of its own.
- New `seesby fix` shows how it would repair problems with one safe answer: bypass modes,
  the hidden warning for dangerous mode, trust in every repository, and `"trust": true` on
  a Gemini server. `seesby fix --write` makes the changes, keeps comments and formatting,
  and saves a backup first. Everything else still needs a person.
- A JSON settings file that starts with a BOM, as some Windows editors write, is now read.
  Before, it was reported as broken.
- OpenCode, Kiro (IDE and CLI) and Google Antigravity are now scanned: MCP servers,
  skills, commands, subagents, plugins, hooks and instruction files, for you and for each
  project. `seesby check` finds their files in pull requests too.
- Warnings for their settings that switch off questions, allow any command, any program
  that runs code or any website, or let MCP tools run without asking.
- Updating does not report their files as new: what is there on the first scan is approved.
- A file that several agents read is still listed once.

## 0.8.0

- Strayload is now called Seesby. The command is `npx seesby scan`. What you approved or
  accepted before still counts: if `~/.strayload` is there, Seesby keeps using it. Scan
  files made with Strayload still work in `seesby report`.
- New rule SL070 warns when the MCP servers of one agent can, together, read private
  data, read text strangers wrote and send data out. With all three, an order hidden in
  a web page can make the agent send your data away. The warning names the server behind
  each one. It knows about 40 popular servers and says which of yours it does not know.
- `--verbose` and `--json` show what each known server lets an agent do.

## 0.7.1

- A damaged saved scan now stops the scan with a message. Before, it counted as a
  first scan, which approved everything there.
- A skill's linked files and `node_modules` are now watched and checked.
- The script of a server started through a shell, such as `bash -c "node server.js"`,
  is now found.
- A NUL byte or UTF-16 no longer keeps a script from being checked.
- A `__proto__` key in a Codex config could change how Strayload itself behaved.
- Risky lines in the code of a Copilot extension are now reported.
- The page from `strayload report` now carries the new logo.

## 0.7.0

- `strayload report` writes a page you can print or hand to someone, from a new scan or
  from saved scans of several computers.
- The script a local MCP server runs, such as `node server.js`, is now watched for
  changes and checked for risky lines. Before, only its command was. `strayload check`
  does this for pull requests too.
- A changed tool now says which part changed: its command, arguments, one `env` name,
  or the files of a skill or extension. `strayload check` says it too. Values are
  never shown or saved.
- `strayload accept <rule> [name]` hides a warning you have read, with a reason if you
  like. It comes back when what it is about changes. Scans say how many are hidden,
  and `--json` lists them under `accepted`.
- Claude Desktop: warns when "Allow bypass permissions mode" is on (new rule SL018),
  when a trusted folder holds your whole home folder, and about risky lines in the
  code of a desktop extension.
- A change in the `node_modules` a desktop extension ships now counts as a change.

## 0.6.0

- Covers Claude Desktop beyond its servers: desktop extensions, plugins and skills.
- Covers Devin Desktop and the Devin CLI, the new name of Windsurf: rules, skills,
  workflows, hooks, subagents, servers, risky permissions and plugins, those a
  repository brings along included. Reads the new `.devin/` and the old folders.
- Two files that use the same server name are now both listed for these apps.

## 0.5.0

- `strayload check` and the GitHub Action also cover plugins and skills a repository
  publishes for others, including marketplace files that point somewhere new.
- Lists the code modules a plugin's hook file loads into Claude Code.

## 0.4.0

- New `strayload check`: compares two commits and shows what a change gives to
  agents, and only the problems it adds.
- New GitHub Action that runs this check on pull requests.

## 0.3.0

- Covers VS Code beyond its servers: prompt files, agents, instructions, hooks,
  agent plugins, profiles, folders named in settings, and extensions that give
  agents tools or text. Also reads VS Code Insiders and VSCodium.
- Flags VS Code settings that approve every tool, broad terminal rules, sandbox
  folders that cover your home folder, workspace trust switched off and redirected
  Copilot traffic.
- New rule SL017: the agent can open any website without asking.
- Scans the folders and workspaces you have opened in VS Code.
- Compared with VS Code 1.151.1 itself: nothing it loaded from the test files was missed.

## 0.2.0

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
