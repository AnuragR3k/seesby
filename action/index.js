// The GitHub Action. It runs the code in this folder: nothing is installed or downloaded.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { check, blocking, CheckError } from '../src/check.js';
import { annotations, checkMarkdown, checkText } from '../src/check-report.js';
import { SEVERITIES } from '../src/rules.js';

const input = (name) => (process.env[`INPUT_${name.toUpperCase()}`] ?? '').trim();
const say = (s) => process.stdout.write(`${s}\n`);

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
  process.exitCode = blocking(r, failOn).length ? 1 : 0;
} catch (e) {
  // A check that could not run must not look like one that passed.
  say(`::error title=Strayload could not check this change::${String(e instanceof CheckError ? e.message : e.stack).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')}`);
  process.exitCode = 1;
}
