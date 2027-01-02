// The Solo and Team waitlist form.
const form = document.querySelector('.join');
const note = form.querySelector('[role="status"]');
const button = form.querySelector('button');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (button.disabled) return;
  button.disabled = true;
  note.textContent = 'Adding you…';
  const data = Object.fromEntries(new FormData(form));
  let status = 0;
  try {
    const res = await fetch('/api/waitlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(15000),
    });
    status = res.status;
  } catch { /* offline or too slow: status stays 0 */ }
  button.disabled = false;
  if (status === 200) {
    form.elements.email.value = '';
    note.textContent = `You're on the ${data.plan === 'team' ? 'Team' : 'Solo'} list. We'll email you when it opens.`;
  } else if (status === 400) {
    note.textContent = 'That email does not look right. Check it and try again.';
  } else {
    note.textContent = 'That did not work, and you are not on the list yet. Please try again.';
  }
});
