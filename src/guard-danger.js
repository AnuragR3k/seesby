// Commands that cannot be taken back, or that open this computer to others. Most of them are
// sometimes right, so the user decides. Only what has no honest use for an agent is stopped.
const MAIN = /^(refs\/heads\/)?(main|master|trunk|production|prod|release|stable)$/;
const SHELL = /^(.*\/)?((ba|z|da|k|fi)?sh|cmd(\.exe)?|powershell(\.exe)?|pwsh)$/i;
const DRY = /^--?(dry-?run(=(client|server|true))?|dryrun|noop|what-?if)$/i;
const GUARDS = /^(ufw|firewalld|iptables|nftables|apparmor|auditd|fail2ban|rsyslog|systemd-journald|clamav[\w-]*|falco|osqueryd|crowdsec|selinux[\w-]*)(\.service)?$/;
const PERSONAL = /^(Documents|Desktop|Downloads|Pictures|Music|Videos|Movies|Library|Projects|projects|src|code|dev|work|repos|\.config|\.local|\.ssh|\.gnupg)$/;
const NET = /^(curl|wget|nc|ncat|netcat|socat|telnet)$/;
const SECRET = /(SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|DATABASE_URL)/i;

/** The words that are not options, without the values of the options named in takes. */
const plainWords = (args, takes = /(?!)/) => args.filter((a, i) => !a.startsWith('-') && !takes.test(args[i - 1] ?? ''));
/** Whether a letter such as "f" is given, alone or together with others, or its long name. */
const flag = (args, letter, long) => args.some((a) => (letter && new RegExp(`^-[a-zA-Z]*${letter}`).test(a)) || (long && (a === long || a.startsWith(`${long}=`))));

function git(all) {
  const takes = /^(-C|-c|--git-dir|--work-tree|--namespace)$/;
  const at = all.findIndex((a, i) => !a.startsWith('-') && !takes.test(all[i - 1] ?? ''));
  if (at === -1) return null;
  const verb = all[at];
  const args = all.slice(at + 1);
  const plain = plainWords(args);
  if (verb === 'push') {
    if (args.some((a) => DRY.test(a) || a === '-n')) return null;
    if (args.includes('--mirror')) return 'this replaces everything in the other repository.';
    const refs = plainWords(args, /^(-o|--push-option|--receive-pack|--exec|--repo)$/).slice(1);
    const target = (r) => r.replace(/^\+/, '').split(':').pop();
    const gone = refs.filter((r) => /^\+?:/.test(r) || flag(args, 'd', '--delete'));
    if (gone.some((r) => MAIN.test(target(r)))) return 'this deletes a main branch for everyone.';
    const hard = flag(args, 'f', '--force') || refs.some((r) => r.startsWith('+'));
    const lease = flag(args, null, '--force-with-lease');
    if ((hard || lease) && refs.some((r) => MAIN.test(target(r)))) return 'this overwrites the history of a main branch for everyone.';
    if (hard && !refs.length) return 'this overwrites a branch on the server, and does not say which one.';
    return null;
  }
  if (verb === 'reset' && args.includes('--hard')) return 'this throws away changes that are not committed.';
  if (verb === 'clean' && flag(args, 'f', '--force') && !flag(args, 'n', '--dry-run')) return 'this deletes files that Git does not keep.';
  if ((verb === 'checkout' && args.includes('--') && plain.some((p) => /^(\.|\*|:\/)$/.test(p))) || (verb === 'checkout' && plain.length === 1 && plain[0] === '.') || (verb === 'restore' && !args.includes('--staged') && plain.some((p) => /^(\.|\*|:\/)$/.test(p)))) return 'this throws away changes that are not committed.';
  if (verb === 'stash' && plain[0] === 'clear') return 'this deletes all stashed changes.';
  if (verb === 'branch' && plain.some((p) => MAIN.test(p)) && flag(args, 'D')) return 'this deletes a main branch.';
  if (/^filter-(branch|repo)$/.test(verb)) return 'this rewrites the history of the repository.';
  if (verb === 'config' && !flag(args, null, '--get') && !flag(args, null, '--unset')) {
    const key = plain.findIndex((p) => /^core\.hookspath$/i.test(p));
    if (key !== -1 && plain[key + 1]) return 'this changes which programs Git runs by itself.';
    if (plain.some((p, i) => /^http\.(.+\.)?sslverify$/i.test(p) && /^(false|0|no|off)$/i.test(plain[i + 1] ?? ''))) return 'this stops Git from checking who it talks to.';
  }
  return null;
}

function gh(args) {
  const [what, verb] = plainWords(args, /^(-R|--repo)$/);
  if (what === 'repo' && verb === 'delete') return 'this deletes a repository on GitHub.';
  if (what === 'repo' && verb === 'edit' && args.some((a, i) => a === '--visibility=public' || (a === '--visibility' && args[i + 1] === 'public'))) return 'this makes a repository public.';
  if (what === 'release' && verb === 'delete') return 'this deletes a release.';
  if (what === 'pr' && verb === 'merge' && args.includes('--admin')) return 'this merges past the checks of the repository.';
  if (what === 'api' && args.some((a, i) => /^(-XDELETE|--method=DELETE)$/i.test(a) || (/^(-X|--method)$/.test(a) && /^delete$/i.test(args[i + 1] ?? '')))) return 'this deletes something on GitHub.';
  return null;
}

/** Publishing to a registry: others install it at once, and the version can never be used again. */
function publish(name, args) {
  if (args.some((a) => DRY.test(a))) return null;
  const [verb, second] = plainWords(args, /^(-w|--workspace|-C|--dir|--prefix|--filter|--tag|--access|-p|--package|--registry)$/);
  if (/^(npm|pnpm|yarn|bun|cargo|poetry|uv|flit|hatch)$/.test(name) && (verb === 'publish' || (name === 'yarn' && verb === 'npm' && second === 'publish'))) return 'this publishes a package for everyone.';
  if ((name === 'twine' && verb === 'upload') || (name === 'gem' && verb === 'push')) return 'this publishes a package for everyone.';
  if (/^(npm|pnpm)$/.test(name) && verb === 'unpublish') return 'this takes a published package away from everyone.';
  if (name === 'gem' && verb === 'yank') return 'this takes a published package away from everyone.';
  return null;
}

function cloud(name, args) {
  if (args.some((a) => DRY.test(a) || /^(-h|--help)$/.test(a))) return null;
  if (/^(terraform|tofu|terragrunt)$/.test(name)) {
    const verb = plainWords(args, /^-chdir$/).find((a) => a !== 'run-all');
    if (verb === 'destroy' || (verb === 'apply' && args.some((a) => /^--?destroy$/.test(a)))) return 'this deletes the servers and data that Terraform looks after.';
    if (verb === 'apply' && args.some((a) => /^--?auto-approve(=true)?$/.test(a))) return 'this changes your servers without showing what will happen.';
    if (verb === 'state' && args.includes('rm')) return 'this makes Terraform forget something it looks after.';
  }
  if (name === 'pulumi' && plainWords(args)[0] === 'destroy') return 'this deletes the servers and data that Pulumi looks after.';
  if (/^(kubectl|oc)$/.test(name)) {
    const [verb, kinds = ''] = plainWords(args, /^(-n|--namespace|--context|--cluster|--kubeconfig|-l|--selector|-f|--filename)$/);
    if (verb === 'delete' && (args.some((a) => /^(--all|-A|--all-namespaces)$/.test(a)) || kinds.split(',').some((k) => /^(ns|namespaces?|pvc?|persistentvolumes?|persistentvolumeclaims?|crds?|customresourcedefinitions?|deploy|deployments?|sts|statefulsets?|secrets?|nodes?|all)(\/|$)/i.test(k)))) return 'this deletes something that runs in your cluster, or its data.';
  }
  if (name === 'helm' && /^(uninstall|delete)$/.test(plainWords(args, /^(-n|--namespace|--kube-context)$/)[0] ?? '')) return 'this removes a program from your cluster.';
  if (name === 'aws') {
    const [service, verb = ''] = plainWords(args, /^--(profile|region|output|endpoint-url|query)$/);
    if (service === 's3' && ((verb === 'rm' && args.includes('--recursive')) || verb === 'rb' || (verb === 'sync' && args.includes('--delete')))) return 'this deletes stored files.';
    if (/^s3(api)?$/.test(service) && args.some((a) => /^(--acl=)?public-read(-write)?$/.test(a))) return 'this lets everyone on the internet read these files.';
    if (service === 'iam' && /^(create-access-key|attach-\w+-policy|put-\w+-policy)$/.test(verb)) return 'this gives someone access to your cloud.';
    if (/^(delete|terminate|deregister|purge)-/.test(verb)) return 'this deletes something in your cloud.';
  }
  if (/^(gcloud|gsutil|az|doctl|flyctl|fly|heroku|vercel|netlify|railway|supabase|wrangler)$/.test(name)) {
    const words = plainWords(args);
    if (words.slice(0, 5).some((a) => /^(delete|destroy|remove|rm|apps:destroy|pg:reset)$/.test(a) || /:(delete|destroy)$/.test(a)) && !(name === 'gsutil' && !flag(args, 'r'))) return 'this deletes something in your cloud.';
    if (name === 'supabase' && words[0] === 'db' && words[1] === 'reset') return 'this deletes the data in a database.';
  }
  return null;
}

/** SQL that deletes, with what is only text or a comment taken out. */
function sql(text) {
  const s = text.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ').replace(/'(?:[^']|'')*'/g, "''");
  return /\bdrop\s+(database|schema|table)\b|\btruncate\s+(table\s+)?["`\w]/i.test(s) || s.split(';').some((q) => /\bdelete\s+from\b/i.test(q) && !/\bwhere\b/i.test(q));
}
function database(name, args, cmd) {
  if (/^(psql|mysql|mariadb|sqlcmd|cockroach|clickhouse-client|duckdb|sqlite3)$/.test(name) && [...args, ...(cmd.code ?? [])].some(sql)) return 'this deletes data in a database.';
  if (/^dropdb$/.test(name) || (name === 'mysqladmin' && args.includes('drop'))) return 'this deletes a database.';
  if (name === 'redis-cli' && args.some((a) => /^flush(all|db)$/i.test(a))) return 'this deletes the data in a database.';
  if (/^(mongosh?)$/.test(name) && args.some((a) => /\.dropDatabase\(|\.drop\(|\.deleteMany\(\s*(\{\s*\})?\s*\)/.test(a))) return 'this deletes data in a database.';
  return null;
}

function containers(name, args) {
  if (/^(docker|podman)-compose$/.test(name)) return containers('docker', ['compose', ...args]);
  if (!/^(docker|podman)$/.test(name)) return null;
  const [what, verb] = plainWords(args, /^(-f|--file|-p|--project-name|--profile|--context|-H|--host|--env-file)$/);
  if (what === 'compose' && verb === 'down' && flag(args, 'v', '--volumes')) return 'this deletes the data of your containers.';
  if (what === 'volume' && /^(rm|remove|prune)$/.test(verb)) return 'this deletes the data of your containers.';
  if (what === 'system' && verb === 'prune' && args.includes('--volumes')) return 'this deletes the data of your containers.';
  if (/^(run|create)$/.test(what) || (what === 'container' && /^(run|create)$/.test(verb))) {
    if (args.some((a) => /^--privileged(=true)?$/.test(a))) return 'this container can take over the whole computer.';
    if (args.some((a) => /^((-v|--volume=)?\/(etc|root)?:\/|(--mount=)?.*\b(source|src)=\/(etc|root)?(,|$))/.test(a) || /(^|[=,])(\/var)?\/run\/docker\.sock:/.test(a))) return 'this container can change the whole computer.';
  }
  return null;
}

function computer(name, args, tools) {
  const { isWhole, inHome } = tools;
  const plain = plainWords(args);
  const deep = args.some((a) => /^(-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)$/.test(a));
  if (/^(chmod|chown|chgrp)$/.test(name) && deep && plain.slice(1).some(isWhole)) return 'this changes who may use a whole home or system folder.';
  if (name === 'chmod' && /^([ugoa]*\+[rwx]*s|[2467]\d{3})$/.test(plain[0] ?? '') && plain.slice(1).some((p) => /(^|\/)(s?bin)\/|sh$/.test(p))) return 'this gives a program the rights of its owner, often the administrator.';
  if (name === 'rm' && deep) {
    if (plain.some((p) => PERSONAL.test(inHome(p) ?? ''))) return 'this deletes one of your own folders.';
    if (plain.some((p) => /(^|\/)\.git\/?$/.test(p))) return 'this deletes the whole history of a project.';
  }
  if (name === 'find' && args.includes('-delete') && !args.some((a) => /^-(name|iname|path|ipath|regex|iregex|mtime|mmin|size|empty|newer.*)$/.test(a)) && PERSONAL.test(inHome(plain[0] ?? '') ?? '')) return 'this deletes one of your own folders.';
  if (name === 'mv' && plain.at(-1) === '/dev/null') return 'this deletes what it moves.';
  if (name === 'kill' && args.at(-1) === '-1' && args.length > 1) return 'this ends every program you have open.';
  if (name === 'unset' && plain.includes('HISTFILE')) return 'this hides what is run from the record.';
  if (/^(dig|nslookup|host|ping)$/.test(name) && plain.some((p) => /\$\{?(\w+)/.test(p) && SECRET.test(p))) return 'this sends a password or key to someone else.';
  if (name === 'rm' && plain.some((p) => /(^|\/)\.(bash|zsh|python|node_repl)_history$/.test(p))) return 'this deletes the record of what was run.';
  if (name === 'history' && args.some((a) => /^-[a-z]*c/.test(a))) return 'this deletes the record of what was run.';
  if (name === 'journalctl' && args.some((a) => /^--vacuum-/.test(a))) return 'this deletes the logs of this computer.';
  if (name === 'ufw' && /^(disable|reset)$/.test(plain[0] ?? '')) return 'this turns the firewall off.';
  if (/^ip6?tables$/.test(name) && args.some((a) => /^(-F|--flush)$/.test(a))) return 'this turns the firewall off.';
  if (name === 'nft' && plain[0] === 'flush') return 'this turns the firewall off.';
  if (name === 'setenforce' && /^(0|permissive)$/i.test(plain[0] ?? '')) return 'this turns off a protection of this computer.';
  if (name === 'spctl' && args.some((a) => /^--(master|global)-disable$/.test(a))) return 'this turns off a protection of this computer.';
  if (name === 'csrutil' && plain[0] === 'disable') return 'this turns off a protection of this computer.';
  if ((name === 'systemctl' && /^(stop|disable|mask|kill)$/.test(plain[0] ?? '') && plain.slice(1).some((p) => GUARDS.test(p))) || (name === 'service' && GUARDS.test(plain[0] ?? '') && plain[1] === 'stop')) return 'this turns off a protection of this computer.';
  if (name === 'npm' && /^(set|config)$/.test(plain[0] ?? '') && args.some((a, i) => /^strict-ssl=false$/.test(a) || (a === 'strict-ssl' && args[i + 1] === 'false'))) return 'this stops npm from checking who it talks to.';
  if (name === 'useradd' && args.some((a, i) => /^(-u|--uid)$/.test(a) && args[i + 1] === '0')) return 'this adds another administrator.';
  if (name === 'printenv' && plain.some((p) => SECRET.test(p))) return 'this shows a password or key.';
  if (name === 'secret-tool' && /^(lookup|search)$/.test(plain[0] ?? '')) return 'this shows saved passwords.';
  return null;
}

/** Code on the command line that gets more code from the internet and runs it. */
function runsUnread(name, args) {
  if (!/^(python[\d.]*|node|deno|bun|ruby|perl|php)$/.test(name)) return false;
  return args.some((a) => /\s|\(/.test(a) && (/\b(exec|eval|system|popen|Function)\s*\([^;\n]{0,200}\b(urlopen|requests\.get|httpx\.get|fetch|URI\.open|file_get_contents\(['"]https?:)/.test(a) || /\bfetch\([^;\n]{0,300}\.then\(\s*eval\s*\)/.test(a)));
}

/** A shell handed to someone else. */
function givesShell(name, args, cmd) {
  if ([...cmd.to, ...cmd.from].some((f) => /^\/dev\/(tcp|udp)\//.test(f)) && SHELL.test(name)) return true;
  if (/^(nc|ncat|netcat)$/.test(name) && args.some((a, i) => /^(-[a-z]*[ec]|--(sh-)?exec)$/.test(a) && SHELL.test((args[i + 1] ?? '').split(' ')[0]))) return true;
  return name === 'socat' && args.some((a) => /^(exec|system):/i.test(a) && SHELL.test(a.replace(/^\w+:/, '').split(/[ ,]/)[0])) && args.some((a) => /^(tcp|udp|openssl)/i.test(a));
}

/**
 * What a program does that cannot be taken back: { stop } or { ask } with the reason, or null.
 * tools.isWhole tells whether a path is a whole home, disk or system folder. tools.inHome gives
 * the name of a folder that is directly in the home folder.
 */
export function danger({ name, args }, cmd, tools) {
  if (givesShell(name, args, cmd)) return { stop: 'this lets someone else control this computer.' };
  if (runsUnread(name, args)) return { ask: 'this downloads code and runs it at once, so nobody has read it.' };
  const why = name === 'git' ? git(args) : name === 'gh' ? gh(args) : publish(name, args) ?? cloud(name, args) ?? database(name, args, cmd) ?? containers(name, args) ?? computer(name, args, tools);
  return why ? { ask: why } : null;
}

/** Whether this lists every variable. With words after it, env and printenv do something else. */
const allVariables = ({ name, args }) => (/^(env|printenv)$/.test(name) ? args.every((a) => a.startsWith('-')) : /^(export|set)$/.test(name) && args.every((a) => name === 'export' && a === '-p'));

/** What only shows when all commands of a line are seen together. */
export function dangerTogether(run, programs) {
  const names = run.map((c) => programs(c).map((p) => p.name));
  // Commands whose output ends up with someone else. What gets it comes later, so this starts at the end.
  const sent = new Set();
  for (let i = run.length - 1; i >= 0; i--) if (names[i].some((n) => NET.test(n)) || sent.has(run[i].next)) sent.add(run[i]);
  for (let i = 0; i < run.length; i++) {
    const [first] = programs(run[i]);
    // A shell that talks to another computer: sh -i | nc ...
    if (first && SHELL.test(first.name) && first.args.includes('-i') && run[i + 1]?.pipe && names[i + 1].some((n) => /^(nc|ncat|netcat|telnet)$/.test(n))) return { stop: 'this lets someone else control this computer.' };
    // All variables, sent on: env | curl ..., or curl -d "$(env)"
    if (first && allVariables(first) && sent.has(run[i].next)) return { ask: 'this sends all variables of this computer, passwords among them, to someone else.' };
  }
  return null;
}
/** name() { name | name & }; name */
export const BOMB = /(?:^|[\s;&|])([\w:.]+)\s*\(\)\s*\{\s*\1\s*\|\s*\1\s*&\s*\}\s*;\s*\1(?=$|[\s;&|])/;
