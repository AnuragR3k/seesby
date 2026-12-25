// Makes up a key that fits a pattern of src/key-rules.js, so no test file holds one.
let seed = 7;
const next = (n) => (seed = (seed * 48271) % 2147483647) % n;
const range = (a, b) => Array.from({ length: b.charCodeAt() - a.charCodeAt() + 1 }, (_, i) => String.fromCharCode(a.charCodeAt() + i));
const SETS = { d: range('0', '9'), w: [...range('a', 'z'), ...range('A', 'Z'), ...range('0', '9')], s: [' '] };

export function makeKey(pattern) {
  let i = 0;
  const count = () => {
    if (pattern[i] === '?') return i++, next(2);
    if (pattern[i] === '+') return i++, 11;
    const m = /^\{(\d+)(?:,(\d+))?\}/.exec(pattern.slice(i));
    if (!m) return 1;
    i += m[0].length;
    return +m[1];
  };
  const set = () => {
    const out = [];
    for (i++; pattern[i] !== ']'; i++) {
      if (pattern[i] === '\\') out.push(...(SETS[pattern[++i]] ?? [pattern[i]]));
      else if (pattern[i + 1] === '-' && pattern[i + 2] !== ']') {
        out.push(...range(pattern[i], pattern[i + 2]));
        i += 2;
      } else out.push(pattern[i]);
    }
    i++;
    // Signs at the end of a key would leave its end open.
    const plain = out.filter((c) => /[A-Za-z0-9]/.test(c));
    return () => plain[next(plain.length)];
  };
  const either = () => {
    const all = [''];
    const from = i;
    while (i < pattern.length && pattern[i] !== ')') {
      if (pattern[i] === '|') {
        i++;
        all.push('');
        continue;
      }
      const start = i;
      let one;
      if (pattern.startsWith('(?:', i)) {
        i += 3;
        one = null;
        either();
        i++;
      } else if (pattern[i] === '[') one = set();
      else if (pattern[i] === '\\') {
        const c = pattern[i + 1];
        i += 2;
        one = () => (SETS[c] ? SETS[c][next(SETS[c].length)] : c);
      } else {
        const c = pattern[i++];
        one = () => c;
      }
      const end = i;
      const n = count();
      if (one) all[all.length - 1] += Array.from({ length: n }, one).join('');
      else {
        const after = i;
        for (let k = 0; k < n; k++) {
          i = start + 3;
          all[all.length - 1] += either();
        }
        i = after;
      }
      if (i < end) i = end;
    }
    return from === i ? '' : all[next(all.length)];
  };
  return either();
}

export const privateKey = (kind = 'OPENSSH ') => `-----BEGIN ${kind}PRIVATE KEY-----\n${Array.from({ length: 5 }, () => makeKey('[A-Za-z0-9+/]{64}')).join('\n')}\n-----END ${kind}PRIVATE KEY-----`;
