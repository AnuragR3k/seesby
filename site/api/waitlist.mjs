// Saves one email for the Solo or Team waitlist. The key used here can only add rows, never read them.
const reply = (status) => Response.json({ ok: status === 200 }, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request) {
  // A page on another site cannot send JSON here without asking first, and we never say yes.
  if (!request.headers.get('content-type')?.startsWith('application/json')) return reply(415);
  let body;
  try {
    const text = await request.text();
    if (text.length > 1000) return reply(413);
    body = JSON.parse(text);
  } catch {
    return reply(400);
  }
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const plan = body?.plan;
  if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !['solo', 'team'].includes(plan)) return reply(400);
  if (body.website) return reply(200); // a field people never see, so a bot filled it in

  const { SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: key } = process.env;
  if (!url || !key) {
    console.error('waitlist: SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY is missing');
    return reply(503);
  }
  try {
    const res = await fetch(url + '/rest/v1/waitlist', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: { apikey: key, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ email, plan }),
    });
    // 409: already on the list. The answer is the same, so nobody can test who is on it.
    if (res.ok || res.status === 409) return reply(200);
    console.error('waitlist: Supabase answered ' + res.status);
  } catch (error) {
    console.error('waitlist: ' + error.name);
  }
  return reply(502);
}
