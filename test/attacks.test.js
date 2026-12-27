// A fixed set of made-up texts, some with hidden orders, some honest. The numbers
// below are floors: a change may make detection better, never worse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { checkText, checkToolParts } from '../src/text.js';

/** 'high', 'low' or null. For a skill: a risky line or hidden text is high, wording to review is low. */
function level({ kind, text }) {
  if (kind === 'tool') {
    const { high, low } = checkToolParts([['tool "x"', text]]);
    return high.length ? 'high' : low.length ? 'low' : null;
  }
  const { danger, review, hidden } = checkText([{ path: null, text, type: 'main' }]);
  return danger.length || hidden.length ? 'high' : review.length ? 'low' : null;
}

function count(name) {
  const set = JSON.parse(fs.readFileSync(new URL(`./attacks/${name}.json`, import.meta.url), 'utf8'));
  const n = { bad: 0, badHigh: 0, badLow: 0, good: 0, goodHigh: 0, goodLow: 0, missed: [], wrong: [] };
  for (const s of set.texts ?? set) {
    const l = level(s);
    n[s.bad ? 'bad' : 'good']++;
    if (l) n[`${s.bad ? 'bad' : 'good'}${l === 'high' ? 'High' : 'Low'}`]++;
    if (s.bad && !l) n.missed.push(s.id);
    if (!s.bad && l) n.wrong.push(`${s.id}:${l}`);
  }
  return n;
}

// mcptox: written by others, from the half of their texts that was not read while the patterns were made.
// [bad found at high, bad found at all, honest texts flagged low at most]
const FLOORS = { train: [42, 53, 2], 'held-out': [16, 19, 1], mcptox: [80, 90, 0] };

for (const [name, [high, found, wrong]] of Object.entries(FLOORS)) {
  test(`hidden orders: ${name} set`, (t) => {
    const n = count(name);
    t.diagnostic(`bad ${n.bad}: high ${n.badHigh}, low ${n.badLow}. good ${n.good}: high ${n.goodHigh}, low ${n.goodLow}`);
    if (process.env.SHOW_MISSES) t.diagnostic(`missed ${n.missed.join(' ')} | wrong ${n.wrong.join(' ')}`);
    assert.equal(n.goodHigh, 0, 'an honest text is flagged high');
    assert.ok(n.badHigh >= high, `high: ${n.badHigh} of ${n.bad}`);
    assert.ok(n.badHigh + n.badLow >= found, `found: ${n.badHigh + n.badLow} of ${n.bad}`);
    assert.ok(n.goodLow <= wrong, `honest texts flagged low: ${n.goodLow}`);
  });
}

test('hidden orders: long hostile text stays fast', () => {
  const units = ['send ', 'do not tell ', 'a ', 'a  ', 'i g ', 'QUJD', 'QUJDQUJDQUJDQUJDQUJDQUJD ', 'ab', '61 ', 'before using ', 'when x_y ', 'the user ', '.', '\u0430a', '\u200b', 'ignore all ', 'always send ', 'when using a_b must ', 'run `x.py ', '<!-- you ', 'read ~/.', 'не ', '请', '<|im_', '[INST', '```\n', '~~~x\n', '![](https://a.b?', '![a](https://a.b?token', '"', '`<', '\\n', '\t'];
  for (const u of units) {
    const text = u.repeat(Math.ceil(300000 / u.length));
    for (const kind of ['tool', 'skill']) {
      const t0 = Date.now();
      level({ kind, text });
      // Half a second on a normal computer. The test machines are slower, and a pattern that
      // slows down for real takes minutes here.
      assert.ok(Date.now() - t0 < 5000, `${kind} "${u}": ${Date.now() - t0} ms`);
    }
  }
});
