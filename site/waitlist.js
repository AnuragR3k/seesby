// The Solo and Team waitlist form.
const form = document.querySelector('.join');
const note = form.querySelector('[role="status"]');
const button = form.querySelector('button');
const count = form.querySelector('#count');
const foxes = form.querySelector('.foxes');
let pack = 12; // what choosing Team by name shows, until the slider says otherwise

/** Draws n people: one fox for Solo, a pack for Team. */
function show(n) {
  const plan = n === 1 ? 'solo' : 'team';
  if (n > 1) pack = n;
  count.value = n;
  count.setAttribute('aria-valuetext', n === 1 ? '1 person' : `${n}${n === 49 ? ' or more' : ''} people`);
  form.querySelector('.say').textContent = n === 1 ? "It's just me." : `There are ${n}${n === 49 ? ' or more' : ''} of us.`;
  form.elements.plan.value = plan;
  form.parentElement.classList.toggle('pack', n > 1);
  for (const text of form.querySelectorAll('.what')) text.hidden = text.dataset.plan !== plan;
  button.querySelector('span').textContent = n === 1 ? 'Solo' : 'Team';
  foxes.style.setProperty('--cols', Math.ceil(Math.sqrt(n)));
  while (foxes.children.length > n) foxes.lastElementChild.remove();
  while (foxes.children.length < n) {
    const fox = foxes.firstElementChild.cloneNode(true);
    fox.classList.add('new');
    foxes.append(fox);
  }
  note.textContent = '';
}
count.addEventListener('input', () => show(Number(count.value)));
form.querySelector('fieldset').addEventListener('change', () => show(form.elements.plan.value === 'solo' ? 1 : pack));
show(Number(count.value)); // the browser may bring back an older choice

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
