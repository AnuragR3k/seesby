import test from 'node:test';
import assert from 'node:assert/strict';
import { POST } from '../site/api/waitlist.mjs';

const ask = (body, type = 'application/json') => POST(new Request('https://www.seesby.com/api/waitlist', {
  method: 'POST', headers: { 'Content-Type': type }, body: typeof body === 'string' ? body : JSON.stringify(body),
}));

/** Runs fn with a made-up Supabase that answers with `status`, and returns what was sent to it. */
async function withStore(t, status, env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x' }) {
  const sent = [], logged = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    sent.push({ url, ...options });
    if (!status) throw new TypeError('offline');
    return new Response(null, { status });
  });
  t.mock.method(console, 'error', (line) => logged.push(line));
  const old = { ...process.env };
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_PUBLISHABLE_KEY;
  Object.assign(process.env, env);
  t.after(() => { process.env = old; });
  return { sent, logged };
}

test('waitlist saves a tidy email and the plan', async (t) => {
  const { sent } = await withStore(t, 201);
  for (const plan of ['solo', 'team']) assert.equal((await ask({ email: ' Ana@Example.com ', plan, website: '' })).status, 200);
  assert.equal(sent[0].url, 'https://x.supabase.co/rest/v1/waitlist');
  assert.deepEqual(sent.map((s) => JSON.parse(s.body)), [{ email: 'ana@example.com', plan: 'solo' }, { email: 'ana@example.com', plan: 'team' }]);
});

test('waitlist answers the same for someone already on it', async (t) => {
  await withStore(t, 409);
  const res = await ask({ email: 'ana@example.com', plan: 'solo' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
});

test('waitlist turns away bad input without saving it', async (t) => {
  const { sent } = await withStore(t, 201);
  for (const body of [null, {}, 'not json', { email: 'ana', plan: 'solo' }, { email: 'a b@c.de', plan: 'solo' },
    { email: 'a@b.co', plan: 'gold' }, { email: ['a@b.co'], plan: 'solo' }, { email: 'a'.repeat(250) + '@b.co', plan: 'solo' }]) {
    assert.equal((await ask(body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await ask('x'.repeat(1001))).status, 413);
  assert.equal((await ask({ email: 'a@b.co', plan: 'solo' }, 'text/plain')).status, 415);
  assert.equal((await ask({ email: 'a@b.co', plan: 'solo', website: 'spam' })).status, 200);
  assert.equal(sent.length, 0);
});

test('waitlist never says yes when nothing was saved, and never logs the email', async (t) => {
  for (const [status, env, want] of [[500, undefined, 502], [401, undefined, 502], [0, undefined, 502], [201, {}, 503]]) {
    await t.test(`${status} ${want}`, async (t) => {
      const { logged } = await withStore(t, status, env);
      const res = await ask({ email: 'ana@example.com', plan: 'team' });
      assert.equal(res.status, want);
      assert.deepEqual(await res.json(), { ok: false });
      assert.equal(logged.length, 1);
      assert.doesNotMatch(logged[0], /ana/);
    });
  }
});
