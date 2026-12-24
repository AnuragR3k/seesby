// What npm, PyPI and GitHub say about something, and its code. Only names are sent.
import crypto from 'node:crypto';
import { pypiName } from './advisories.js';
import { readTar, readZip } from './unpack.js';
import { cleanName } from './util.js';

export class VetError extends Error {}
export const HOSTS = { npm: 'https://registry.npmjs.org', downloads: 'https://api.npmjs.org', pypi: 'https://pypi.org', files: 'https://files.pythonhosted.org', github: 'https://codeload.github.com' };
const MAX_DOWNLOAD = 150 * 1024 * 1024;

/** The bytes at an address, or null when there is nothing there. */
async function get(url, { timeout = 60_000, max = MAX_DOWNLOAD } = {}) {
  const host = new URL(url).host;
  for (let left = 1; ; left--) {
    try {
      const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(timeout) });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`it answered ${res.status}`);
      const chunks = [];
      let size = 0;
      for await (const c of res.body) {
        if ((size += c.length) > max) throw new VetError(`What ${host} sent is too large to check.`);
        chunks.push(c);
      }
      return Buffer.concat(chunks);
    } catch (e) {
      if (e instanceof VetError) throw e;
      if (!left) throw new VetError(`Could not reach ${host}: ${cleanName(e.cause?.code ?? e.message, 200)}. Nothing was checked.`);
    }
  }
}

async function getJson(url, opts) {
  const buf = await get(url, opts);
  if (!buf) return null;
  try {
    const d = JSON.parse(buf.toString('utf8'));
    if (d && typeof d === 'object' && !Array.isArray(d)) return d;
  } catch { /* not JSON */ }
  throw new VetError(`${new URL(url).host} gave an answer that could not be read. Nothing was checked.`);
}

const own = (o, k) => (o && typeof o === 'object' && typeof k === 'string' && Object.hasOwn(o, k) ? o[k] : undefined);
const text = (v) => (typeof v === 'string' ? v : null);
const time = (v) => (Number.isNaN(Date.parse(v)) ? null : new Date(v).toISOString());

/** The code of a package, only from the registry's own address and only if its checksum is right. */
async function download(url, host, [algorithm, wanted, encoding]) {
  if (!url?.startsWith(`${host}/`)) throw new VetError('The package is stored at an unusual address, so it was not downloaded.');
  const buf = await get(url, { timeout: 180_000 });
  if (!buf) throw new VetError('Its code is not there any more, so it could not be checked.');
  if (!wanted || crypto.createHash(algorithm).update(buf).digest(encoding) !== wanted) throw new VetError('The download does not match its checksum. Do not install it.');
  return buf;
}

const noVersion = (name, asked) => new VetError(`${name} has no version "${cleanName(asked)}". Give one exact version, such as ${name}@1.2.3, or none for the newest.`);

/** Null when npm has no such package. */
export async function fromNpm(name, asked, hosts = HOSTS) {
  const d = await getJson(`${hosts.npm}/${name.replace('/', '%2f')}`);
  if (!d) return null;
  const version = own(d.versions, asked) ? asked : text(own(d['dist-tags'], asked ?? 'latest'));
  const v = own(d.versions, version);
  if (!v) throw noVersion(name, asked ?? 'latest');
  const sha512 = text(v.dist?.integrity)?.split(/\s+/).find((s) => s.startsWith('sha512-'))?.slice(7);
  const times = Object.entries(d.versions).map(([k, x]) => ({ version: k, at: time(own(d.time, k)), by: text(x?._npmUser?.name), signed: !!x?.dist?.attestations })).filter((x) => x.at).sort((a, b) => a.at.localeCompare(b.at));
  const week = await getJson(`${hosts.downloads}/downloads/point/last-week/${name}`, { timeout: 10_000 }).catch(() => null);
  return {
    ecosystem: 'npm', name, version, versions: times,
    created: time(d.time?.created) ?? times[0]?.at ?? null,
    downloads: Number.isInteger(week?.downloads) ? week.downloads : null,
    deprecated: v.deprecated ? text(v.deprecated) ?? 'yes' : null,
    files: readTar(await download(text(v.dist?.tarball), hosts.npm, sha512 ? ['sha512', sha512, 'base64'] : ['sha1', text(v.dist?.shasum), 'hex'])),
    strip: true,
  };
}

/** Null when PyPI has no such package. */
export async function fromPypi(given, asked, hosts = HOSTS) {
  const name = pypiName(given);
  const d = await getJson(`${hosts.pypi}/pypi/${name}/json`);
  if (!d) return null;
  const version = asked ?? text(d.info?.version);
  const files = own(d.releases, version);
  if (!Array.isArray(files) || !files.length) throw noVersion(name, version ?? 'latest');
  const first = (list) => (Array.isArray(list) ? list : []).map((f) => time(f?.upload_time_iso_8601)).filter(Boolean).sort()[0] ?? null;
  const times = Object.entries(d.releases).map(([k, list]) => ({ version: k, at: first(list), by: null, signed: false })).filter((x) => x.at).sort((a, b) => a.at.localeCompare(b.at));
  // An installer takes a wheel when there is one. Without one it runs the package's own setup.
  const wheel = files.find((f) => f?.packagetype === 'bdist_wheel' && /-none-any\.whl$/.test(f.filename)) ?? files.find((f) => f?.packagetype === 'bdist_wheel');
  const file = wheel ?? files.find((f) => f?.packagetype === 'sdist' && /\.(tar\.gz|tgz)$/.test(f.filename));
  if (!file) throw new VetError(`${name} ${version} comes in a form that Seesby cannot open.`);
  const buf = await download(text(file.url), hosts.files, ['sha256', text(file.digests?.sha256), 'hex']);
  return {
    ecosystem: 'PyPI', name, version, versions: times, created: times[0]?.at ?? null, downloads: null,
    deprecated: files.every((f) => f?.yanked) ? text(files[0].yanked_reason) || 'its makers took this version back' : null,
    files: wheel ? readZip(buf) : readTar(buf), strip: !wheel, builds: !wheel,
  };
}

export async function fromGithub({ owner, repo, ref }, hosts = HOSTS) {
  const buf = await get(`${hosts.github}/${owner}/${repo}/tar.gz/${ref ? encodeURIComponent(ref) : 'HEAD'}`);
  if (!buf) throw new VetError(`GitHub has no public repository ${owner}/${repo}${ref ? ` with "${cleanName(ref)}"` : ''}.`);
  return { files: readTar(buf), strip: true };
}
