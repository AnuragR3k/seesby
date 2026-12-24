// The GitHub Action. It runs the code in this folder: nothing is installed or downloaded.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { check, blocking, CheckError } from '../src/check.js';
import { annotations, checkMarkdown, checkText } from '../src/check-report.js';
import { SEVERITIES } from '../src/rules.js';
import { checkSarif } from '../src/sarif.js';

const input = (name) => (process.env[`INPUT_${name.toUpperCase()}`] ?? '').trim();
const say = (s) => process.stdout.write(`${s}\n`);

/** The files here come from the pull request, so a link among them must not decide where this is written. */
function writeSarif(file, text) {
  const top = fs.realpathSync(process.env.GITHUB_WORKSPACE);
  const full = path.resolve(top, file);
  const folder = path.dirname(full);
  if (!fs.existsSync(folder)) throw new CheckError(`sarif: the folder of ${file} does not exist.`);
  if (full.startsWith(top + path.sep) && fs.realpathSync(folder) !== folder) throw new CheckError(`sarif: the folder of ${file} is a link.`);
  if (fs.lstatSync(full, { throwIfNoEntry: false })?.isDirectory()) throw new CheckError(`sarif: ${file} is a folder.`);
  const tmp = `${full}.${randomUUID()}.tmp`;
  fs.writeFileSync(tmp, text, { flag: 'wx' });
  fs.renameSync(tmp, full);
}

try {
  const failOn = input('fail-on') || 'high';
  if (![...SEVERITIES, 'never'].includes(failOn)) throw new CheckError(`fail-on must be one of ${SEVERITIES.join(', ')}, never`);
  const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const r = check({ cwd: process.env.GITHUB_WORKSPACE, base: input('base') || undefined, event });

  // The report quotes the pull request. GitHub must not read commands in it.
  const token = randomUUID();
  say(`::stop-commands::${token}`);
  say(checkText(r, { failOn }));
  say(`::${token}::`);
  for (const a of annotations(r, failOn)) say(a);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, checkMarkdown(r, failOn).slice(0, 900_000));
  if (input('sarif')) writeSarif(input('sarif'), checkSarif(r));
  process.exitCode = blocking(r, failOn).length ? 1 : 0;
} catch (e) {
  // A check that could not run must not look like one that passed.
  say(`::error title=Seesby could not check this change::${String(e instanceof CheckError ? e.message : e.stack).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')}`);
  process.exitCode = 1;
}
