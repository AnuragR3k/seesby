// Cursor keeps one shell open: after "cd keys", the next command runs in keys, and Cursor does
// not say so. The folders a conversation went into are kept in ~/.seesby/guard-folders, one
// small file for each, so that hooks running side by side lose nothing.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const KEEP = 30 * 86_400_000;
const top = (home) => path.join(home, '.seesby', 'guard-folders');
const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 40);
const dirFor = (home, raw) => (typeof raw?.conversation_id === 'string' && raw.conversation_id ? path.join(top(home), hash(raw.conversation_id)) : null);

/** The folders this conversation went into. */
export function foldersOf(home, raw) {
  const dir = dirFor(home, raw);
  if (!dir || !fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.txt')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).filter((p) => path.isAbsolute(p));
}

/** Throws when it cannot be written down: the next command could then not be judged. */
export function noteFolders(home, raw, folders, now = Date.now()) {
  const dir = dirFor(home, raw);
  if (!dir || !folders.length) return;
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const d of fs.readdirSync(top(home)).filter((x) => x !== path.basename(dir))) {
      const old = path.join(top(home), d);
      try {
        if (now - fs.statSync(old).mtimeMs > KEEP) fs.rmSync(old, { recursive: true, force: true });
      } catch { /* another hook was first */ }
    }
  }
  for (const f of folders) {
    const file = path.join(dir, `${hash(f)}.txt`);
    if (fs.existsSync(file)) continue;
    const next = `${file}.${process.pid}`;
    fs.writeFileSync(next, f, { mode: 0o600 });
    fs.renameSync(next, file);
  }
}
