// A computer in the cloud can ask a fixed address for its own keys, without a password. An agent
// that is tricked into asking hands over the company's cloud, so that is stopped.
const FETCHES = /^(curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|https?|xh|aria2c|lynx|links|w3m|nc|ncat|netcat|telnet|socat)$/;
const CODE = /^(python[\d.]*|node|perl|ruby|php|deno|bun|osascript)$/;
const HOSTS = /^(169\.254\.169\.254|100\.100\.100\.200|metadata(\.google\.internal|\.goog)?|instance-data(\.ec2\.internal)?|\[fd00:ec2::254\]|\[fd20:ce::254\]|\[::ffff:a9fe:a9fe\]|(.+\.)?169[.-]254[.-]169[.-]254\..+)$/;
// The address of containers on AWS, which has nothing but keys.
const ONLY_KEYS = /^(169\.254\.170\.(2|23)|\[fd00:ec2::23\])$/;
const KEYS = /security-credentials|service-accounts\/.*\/(token|identity)|identity\/oauth2\/token|\/opc\/v\d\/identity|recursive=true/i;
const LITERAL = /(?<![\w.])(169\.254\.169\.254|169\.254\.170\.(?:2|23)|100\.100\.100\.200|metadata\.google\.internal|metadata\.goog)(?![\w.])/i;
// The word after these is sent along or names a file, and is not where the request goes. Case matters: -f takes nothing.
// Only options that take nothing may stand before the last letter: in -ofoob, "foob" is the file.
const NOT_WHERE = {
  curl: /^(-[#0-46aBfgGiIjJklLMnNOpqRsSvVZ]*[dHAeFubo]|--(data[\w-]*|json|header|user-agent|referer|form[\w-]*|user|cookie|output))$/,
  wget: /^(-[46bcdEFHkKLmNpqrSvx]*[oO]|--output-(document|file))$/,
};

/** The host and path a word asks for, read as a browser does: 2852039166 and 0xa9fea9fe are addresses too. */
function where(word) {
  try {
    const u = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(word) ? word : `http://${word}`);
    let path = u.pathname + u.search;
    try {
      path = decodeURIComponent(path);
    } catch { /* read as it is */ }
    return { host: u.hostname.toLowerCase().replace(/\.$/, ''), path: path.replace(/\/{2,}/g, '/') };
  } catch {
    return null;
  }
}

/** 'keys' when this asks the cloud for keys, 'other' when it asks the same address for something else. */
function asks(word) {
  const w = where(word);
  if (!w) return null;
  if (ONLY_KEYS.test(w.host)) return 'keys';
  return HOSTS.test(w.host) ? (KEYS.test(w.path) ? 'keys' : 'other') : null;
}

const most = (list) => (list.includes('keys') ? 'keys' : list.find(Boolean) ?? null);

/** The same for code on the command line. Parts of an address may be put together, so all of it counts. */
function inCode(text) {
  const found = most((text.match(/\bhttps?:\/\/[^\s'"`<>)]+/gi) ?? []).map(asks)) ?? (LITERAL.test(text) ? 'other' : null);
  return found && (KEYS.test(text) || /169\.254\.170\.(2|23)\b/.test(text)) ? 'keys' : found;
}

/** vars: what variables were set to earlier in the same command. */
export function cloudKeys({ name, args }, cmd, vars = {}) {
  const fill = (w) => w.replace(/\$(?:\{(\w+)\}|(\w+))/g, (all, a, b) => (Object.hasOwn(vars, a ?? b) ? vars[a ?? b] : all));
  let found = null;
  if (FETCHES.test(name)) {
    found = most(args.map((a, i) => {
      if (NOT_WHERE[name]?.test(args[i - 1] ?? '')) return null;
      const word = fill(a).slice(0, 4096);
      // Another name for the address, or the way there: --resolve x:80:169.254.169.254, --url=...
      if (word.startsWith('-')) return /^--(url|proxy|connect-to|resolve)=/.test(word) ? asks(word.slice(word.indexOf('=') + 1)) ?? (LITERAL.test(word) ? 'other' : null) : null;
      if (/^--(resolve|connect-to)$/.test(args[i - 1] ?? '') || name === 'socat') return LITERAL.test(word) ? 'other' : null;
      return asks(word);
    }));
    // The name of the host was given apart from the path.
    if (found === 'other' && args.some((a) => !a.startsWith('-') && KEYS.test(fill(a)))) found = 'keys';
  } else if (CODE.test(name)) found = most([...args.filter((a) => /[\s('"]/.test(a)), ...(cmd.code ?? [])].map((c) => inCode(fill(c))));
  if (found === 'keys') return { stop: 'this gets the keys of this cloud computer, which open your company\'s cloud.' };
  return found ? { ask: 'this asks the cloud about this computer, and the same address also gives out its keys.' } : null;
}
