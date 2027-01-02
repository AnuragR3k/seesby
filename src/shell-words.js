// Reads a shell command far enough to say which programs it starts and what it hands them.
// Quotes and backslashes are taken away as a shell does, so they hide nothing.

const INTERPRETER = /^((ba|z|da|k|fi)?sh|python[\d.]*|node|perl|ruby|php|deno|bun|psql|osascript)$/i;
const baseName = (w = '') => w.split(/[\\/]/).pop().replace(/\.(exe|cmd)$/i, '').toLowerCase();

const ESCAPES = { a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' };
/** The text of $'...', whose first letter is at i, with \x72 and the like written out: { text, end }. */
function ansiC(text, i) {
  let out = '';
  let ended = false; // a zero byte ends the text, though not the quotes
  for (; i < text.length && text[i] !== "'"; i++) {
    let c = text[i];
    if (c === '\\') {
      const m = text.slice(i + 1, i + 12).match(/^(?:x\{([\dA-Fa-f]{1,8})\}|x([\dA-Fa-f]{1,2})|u([\dA-Fa-f]{1,4})|U([\dA-Fa-f]{1,8})|([0-7]{1,3})|c([^]))/);
      const hex = m && (m[1] ?? m[2] ?? m[3] ?? m[4]);
      if (m) {
        const code = hex ? parseInt(hex, 16) : m[5] ? parseInt(m[5], 8) & 255 : m[6].toUpperCase().charCodeAt(0) & 31;
        c = code <= 0x10ffff ? String.fromCodePoint(code) : '';
        if (!code) ended = true;
        i += m[0].length;
      } else {
        c = text[++i] ?? '';
        c = ESCAPES[c] ?? (/["'?\\]/.test(c) ? c : `\\${c}`);
      }
    }
    if (!ended) out += c;
  }
  return { text: out, end: i };
}

// $IFS is a space, a tab and a line end, so a shell cuts the word there: rm${IFS}-rf${IFS}dist
// What $9 and the like add after it is nothing.
const GAP = /(?:\$IFS(?!\w)|\$\{IFS(?:\}|(?=\W)))(?:\$[\d@*])*/y;
/** The $IFS at i: { end, odd }, or null. odd: only a part of it, such as ${IFS:0:1}, which may also be nothing. */
function gapAt(text, i) {
  if (text[i] !== '$' || !text.startsWith('IFS', text[i + 1] === '{' ? i + 2 : i + 1)) return null;
  GAP.lastIndex = i;
  const m = GAP.exec(text);
  if (!m) return null;
  if (!m[0].startsWith('${') || m[0].includes('}')) return { end: GAP.lastIndex - 1, odd: false };
  let end = i + 2;
  for (let deep = 1; end < text.length; end++) {
    if (text[end] === '{') deep++;
    else if (text[end] === '}' && !--deep) break;
  }
  return { end, odd: true };
}
const ASSIGNS = /^[A-Za-z_]\w*\+?=/;

/**
 * The simple commands in a text, those inside $(...), `...` and <(...) included:
 * [{ words, to: files it writes, from: files it reads, pipe: whether the one before feeds it,
 * open: words with a variable outside quotes, which a shell cuts at spaces once it is filled in,
 * odd: whether it has a part of $IFS, docs: its here-documents, inside: the command that has this one in a $(...),
 * next: the command that gets what this one writes, by a pipe or as the one around it }].
 */
export function commands(text, depth = 0) {
  const out = [];
  let cmd;
  let word = null;
  let into = null; // the redirect that the next word belongs to
  let open = false; // whether the word has a variable outside quotes
  let stuck = -1; // where a $IFS ended: a # right after it starts no comment
  let docs = []; // here-documents that start after this line
  const fresh = (pipe = false) => (cmd = { words: [], to: [], from: [], pipe });
  fresh();
  const endWord = () => {
    if (word === null) return;
    if (into === 'doc') docs.push({ mark: word, cmd });
    else if (into) cmd[into].push(word);
    else {
      cmd.words.push(word);
      if (open && !ASSIGNS.test(word)) (cmd.open ??= new Set()).add(word);
    }
    into = word = null;
    open = false;
  };
  const endCommand = (pipe) => {
    endWord();
    if (cmd.words.length || cmd.to.length || cmd.from.length) out.push(cmd);
    fresh(pipe);
  };
  // A pipe into "( ... )" or "{ ... }", or with the next command on a new line, is still a pipe.
  const stillPiped = () => cmd.pipe && !cmd.words.length && !cmd.to.length && !cmd.from.length;
  const inner = (s) => {
    if (depth >= 8) return;
    for (const c of commands(s, depth + 1)) {
      c.inside ??= cmd;
      out.push(c);
    }
  };
  /** The end of a $( ... ) that starts at i, quotes and brackets inside counted. */
  const closing = (i) => {
    let open = 1;
    let quote = null;
    for (; i < text.length; i++) {
      const c = text[i];
      if (c === '\\' && quote !== "'") i++;
      else if (quote) quote = c === quote ? null : quote;
      else if (c === '$' && text[i + 1] === "'") i = ansiC(text, i + 2).end;
      else if (c === '"' || c === "'") quote = c;
      else if (c === '(') open++;
      else if (c === ')' && !--open) return i;
    }
    return text.length;
  };
  /** $(...) and `...` at i. Returns where it ends, or null when there is none. */
  const nested = (i) => {
    if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      const to = end === -1 ? text.length : end;
      inner(text.slice(i + 1, to));
      return to;
    }
    if (text[i] === '$' && text[i + 1] === '(') {
      const to = closing(i + 2);
      inner(text.slice(i + 2, to));
      return to;
    }
    return null;
  };

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const end = nested(i);
    const gap = into === 'doc' ? null : gapAt(text, i);
    if (end !== null) {
      word = `${word ?? ''}$()`;
      i = end;
    } else if (gap) {
      // X=$IFS keeps it as it is.
      if (ASSIGNS.test(word ?? '') && cmd.words.every((w) => ASSIGNS.test(w))) word += ' ';
      else endWord();
      if (gap.odd) cmd.odd = true;
      stuck = i = gap.end;
    } else if (c === '$' && text[i + 1] === "'") {
      const said = ansiC(text, i + 2);
      word = (word ?? '') + said.text;
      i = said.end;
    } else if (c === '$' && text[i + 1] === '"') {
      word ??= ''; // $"..." is "..." in another language
    } else if (c === '\\') {
      if (text[i + 1] === '\n') {
        if (stuck === i - 1) stuck += 2;
        i++;
      } else if (/[A-Za-z]:?$/.test(word ?? '') && /^[A-Za-z]:/.test(word ?? '')) word += c; // C:\Users
      else word = (word ?? '') + (text[++i] ?? '');
    } else if (c === "'") {
      const from = i + 1;
      const to = text.indexOf("'", from);
      word = (word ?? '') + text.slice(from, to === -1 ? undefined : to);
      i = to === -1 ? text.length : to;
    } else if (c === '"') {
      word ??= '';
      for (i++; i < text.length && text[i] !== '"'; i++) {
        const stop = nested(i);
        if (stop !== null) {
          word += '$()';
          i = stop;
        } else if (text[i] === '\\' && /["\\$`\n]/.test(text[i + 1] ?? '')) word += text[++i];
        else word += text[i];
      }
    } else if ((c === '<' || c === '>') && text[i + 1] === '(') {
      const to = closing(i + 2);
      inner(text.slice(i + 2, to));
      word = `${word ?? ''}$()`;
      i = to;
    } else if (c === '<' || c === '>') {
      if (/^\d+$/.test(word ?? '')) word = null; // 2>file
      endWord();
      const [mark] = text.slice(i).match(/^(<<<|<<-?|<>|<|>>|>\||>)/);
      i += mark.length - 1;
      if (text[i + 1] === '&') {
        i++;
        if (/[\d-]/.test(text[i + 1] ?? '')) i++; // 2>&1
        else into = 'to';
      } else into = mark === '<<<' ? null : mark.startsWith('<<') ? 'doc' : c === '<' ? 'from' : 'to';
    } else if (c === '#' && word === null && stuck !== i - 1) {
      const to = text.indexOf('\n', i);
      i = (to === -1 ? text.length : to) - 1;
    } else if (c === '\n') {
      endWord();
      const at = docs;
      docs = [];
      endCommand(stillPiped());
      for (const d of at) {
        const lines = text.slice(i + 1).split('\n');
        const stop = lines.findIndex((l) => l.trim() === d.mark);
        const body = lines.slice(0, stop === -1 ? undefined : stop).join('\n');
        (d.cmd.docs ??= []).push(body);
        // What a program runs counts. What is only written to a file does not.
        if (INTERPRETER.test(baseName(d.cmd.words.find((w) => !/^(sudo|env|[A-Za-z_]\w*=.*)$/s.test(w))))) (d.cmd.code ??= []).push(body);
        i += body.length + (stop === -1 ? 0 : lines[stop].length + 2);
      }
      i = Math.min(i, text.length);
    } else if (/[;&|(){}]/.test(c) && !(word !== null && /[{}]/.test(c)) && !(/[{}]/.test(c) && /\S/.test(text[i + 1] ?? ' ') && text[i + 1] !== ';')) {
      const pipe = c === '|' && text[i + 1] !== '|';
      if (c === '&' && text[i + 1] === '>') {
        endWord();
        i += text[i + 2] === '>' ? 2 : 1;
        into = 'to';
        continue;
      }
      endWord();
      endCommand(pipe || (/[({]/.test(c) && stillPiped()));
      if (/[&|]/.test(text[i + 1] ?? '')) i++;
    } else if (/\s/.test(c)) endWord();
    else {
      if (c === '$' && /[\w{]/.test(text[i + 1] ?? '')) open = true;
      word = (word ?? '') + c;
    }
  }
  endCommand(false);
  if (depth === 0) {
    const after = new Map(); // the first command after this point, for each command around it
    for (let i = out.length - 1; i >= 0; i--) {
      const c = out[i];
      const then = after.get(c.inside);
      c.next = then?.pipe ? then : c.inside;
      after.set(c.inside, c);
    }
  }
  return out;
}

const BEFORE = /^(sudo|doas|env|nohup|time|command|builtin|exec|xargs|nice|ionice|timeout|stdbuf|setsid|watch|then|do|else|if|while|until|!)$/;

/**
 * What a simple command may start. Behind sudo, xargs and the like it is not certain which
 * word is the program, so there each later word is offered too. First is the likely one.
 */
export function programs({ words }) {
  let i = 0;
  while (i < words.length && /^[A-Za-z_]\w*\+?=/.test(words[i])) i++;
  if (!BEFORE.test(baseName(words[i]))) return i < words.length ? [{ name: baseName(words[i]), args: words.slice(i + 1) }] : [];
  const from = i;
  while (i < words.length && (BEFORE.test(baseName(words[i])) || /^-/.test(words[i]) || /^[A-Za-z_]\w*=/.test(words[i]) || /^\d+[smhd]?$/.test(words[i]))) i++;
  // At most 40 words are tried, so a long list of files stays quick.
  const all = words.slice(from, from + 40).map((w, n) => ({ name: baseName(w), args: words.slice(from + n + 1) }));
  const likely = i >= words.length ? [] : i - from < 40 ? all.splice(i - from, 1) : [{ name: baseName(words[i]), args: words.slice(i + 1) }];
  return [...likely, ...all];
}

/** The text a shell is given to run: bash -c "...", eval ..., and here-documents. */
export function innerCode(cmd) {
  const out = [];
  for (const { name, args } of programs(cmd)) {
    if (/^((ba|z|da|k|fi)?sh|su)$/.test(name)) {
      const at = args.findIndex((a) => /^-[a-z]*c$/.test(a) || a === '--command');
      if (at !== -1 && args[at + 1]) out.push(args[at + 1]);
      out.push(...(cmd.code ?? []));
    } else if (name === 'eval') out.push(args.join(' '));
  }
  return out;
}
