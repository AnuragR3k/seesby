// Opens a package from the internet without running anything: .tar.gz from npm, PyPI
// and GitHub, and .whl (zip) from PyPI. The archive is not trusted.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export class UnpackError extends Error {}
const MAX_OPEN = 400 * 1024 * 1024;
const MAX_ENTRIES = 50_000;

const inflate = (how, buf, max) => {
  try {
    return how(buf, { maxOutputLength: max });
  } catch (e) {
    throw new UnpackError(e.code === 'ERR_BUFFER_TOO_LARGE' ? 'It is too large to check.' : 'The archive is damaged.');
  }
};

/** The files of a .tar.gz: [{ name, data, link }], link being where a symbolic link points. */
export function readTar(gz) {
  const tar = inflate(zlib.gunzipSync, gz, MAX_OPEN);
  const text = (from, to) => tar.toString('utf8', from, to).split('\0')[0];
  const out = [];
  let next = {}; // what an extra header says about the entry after it
  for (let at = 0; at + 512 <= tar.length && tar[at];) {
    if (out.length > MAX_ENTRIES) throw new UnpackError('It holds too many files to check.');
    const type = String.fromCharCode(tar[at + 156] || 48);
    const octal = parseInt(text(at + 124, at + 136).trim() || '0', 8);
    const size = 'size' in next && !'xgLK'.includes(type) ? Number(next.size) : octal;
    const from = at + 512;
    if (!Number.isSafeInteger(size) || size < 0 || from + size > tar.length) throw new UnpackError('The archive is damaged.');
    const data = tar.subarray(from, from + size);
    if (type === 'x') Object.assign(next, pax(data));
    else if (type === 'L') next.path = data.toString('utf8').split('\0')[0];
    else if (type === 'K') next.linkpath = data.toString('utf8').split('\0')[0];
    else if (type !== 'g') {
      const prefix = text(at + 257, at + 262) === 'ustar' ? text(at + 345, at + 500) : '';
      const name = next.path ?? (prefix ? `${prefix}/` : '') + text(at, at + 100);
      if (type === '0' || type === '7') out.push({ name, data });
      else if (type === '2') out.push({ name, link: next.linkpath ?? text(at + 157, at + 257) });
      next = {};
    }
    at = from + Math.ceil(size / 512) * 512;
  }
  return out;
}

/** "27 path=some/name\n", where 27 is the length of the line in bytes. */
function pax(data) {
  const out = {};
  for (let at = 0; at < data.length;) {
    const space = data.indexOf(32, at);
    const length = Number(data.toString('latin1', at, space));
    if (space === -1 || !(length > 0)) break;
    const [key, value] = data.toString('utf8', space + 1, at + length - 1).split(/=(.*)/s);
    if (['path', 'linkpath', 'size'].includes(key)) out[key] = value;
    at += length;
  }
  return out;
}

/** The files of a zip, from the list at its end, which is the one that installers use. */
export function readZip(buf) {
  const bad = () => new UnpackError('The archive is damaged.');
  const end = buf.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (end === -1 || end + 22 > buf.length) throw bad();
  const out = [];
  let total = 0;
  try {
    let at = buf.readUInt32LE(end + 16);
    for (let left = buf.readUInt16LE(end + 10); left > 0; left--) {
      if (buf.readUInt32LE(at) !== 0x02014b50) throw bad();
      const [method, packed, size, nameLength, extra, comment, local] = [buf.readUInt16LE(at + 10), buf.readUInt32LE(at + 20), buf.readUInt32LE(at + 24), buf.readUInt16LE(at + 28), buf.readUInt16LE(at + 30), buf.readUInt16LE(at + 32), buf.readUInt32LE(at + 42)];
      const name = buf.toString('utf8', at + 46, at + 46 + nameLength);
      at += 46 + nameLength + extra + comment;
      if (name.endsWith('/')) continue;
      if ((total += size) > MAX_OPEN) throw new UnpackError('It is too large to check.');
      const from = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const raw = buf.subarray(from, from + packed);
      if (raw.length !== packed || ![0, 8].includes(method)) throw bad();
      out.push({ name, data: method ? inflate(zlib.inflateRawSync, raw, Math.max(size, 1)) : raw });
    }
  } catch (e) {
    throw e instanceof RangeError ? bad() : e;
  }
  return out;
}

/**
 * Write files into the new, empty folder dir. strip: leave out the top folder of each name.
 * Files come first and links last, so nothing is ever written through a link, and a link
 * that leads out of dir is taken away. Returns the names left out.
 */
export function writeFiles(entries, dir, { strip = false } = {}) {
  const root = fs.realpathSync.native(dir);
  const left = [];
  const links = [];
  for (const { name, data, link } of entries) {
    const parts = name.split('/').filter((p) => p && p !== '.').slice(strip ? 1 : 0);
    if (!parts.length) continue;
    const full = path.join(root, ...parts);
    if (parts.some((p) => p === '..' || /[\0\\]/.test(p) || (path.sep === '\\' && p.includes(':')))) {
      left.push(name);
      continue;
    }
    try {
      fs.mkdirSync(path.dirname(full), { recursive: true });
      if (link === undefined) fs.writeFileSync(full, data, { mode: 0o600 });
      else links.push({ name, full, link });
    } catch {
      left.push(name); // a name this computer cannot have
    }
  }
  const made = links.filter(({ name, full, link }) => {
    try {
      fs.symlinkSync(link, full);
      return true;
    } catch {
      left.push(name);
      return false;
    }
  });
  for (const { name, full } of made) {
    let real = null;
    try {
      real = fs.realpathSync.native(full);
    } catch { /* leads nowhere */ }
    if (real === root || real?.startsWith(root + path.sep)) continue;
    fs.unlinkSync(full);
    left.push(name);
  }
  return left;
}
