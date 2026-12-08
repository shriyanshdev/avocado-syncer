export const scheduleHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Avocado Schedule</title>
  <style>
    *{box-sizing:border-box} body{margin:0;background:#f7f4ea;color:#203629;font:16px system-ui,sans-serif}
    main{width:min(100% - 2rem, 46rem);margin:clamp(2rem,9vw,7rem) auto}
    h1{font:clamp(2.5rem,8vw,5rem)/1 Georgia,serif;margin:.4rem 0 1.5rem}
    .brand{font-weight:700;color:#426750} form,article{background:#fffdf6;border:1px solid #deded0;border-radius:1rem;padding:1.15rem}
    form{display:grid;gap:.9rem;max-width:24rem} label{display:grid;gap:.35rem}
    input,button{font:inherit;padding:.55rem .8rem;border:1px solid #738c77;border-radius:.5rem}
    button{background:#2f5a3c;color:white;cursor:pointer} section{display:grid;gap:.65rem;margin:1rem 0}
    h2,p{margin:.35rem 0} h2{font-size:1.13rem} article p{white-space:pre-wrap;overflow-wrap:anywhere}
    small,#status{color:#4f6655} [hidden]{display:none!important}
  </style>
  <script src="./schedule.js" defer></script>
</head>
<body><main>
  <div class="brand">Avocado</div><h1>Your schedule</h1>
  <form id="login">
    <label>Email<input id="email" type="email" autocomplete="username" required></label>
    <label>Password<input id="password" type="password" autocomplete="current-password" required></label>
    <button>Sign in</button>
  </form>
  <div id="controls" hidden><button id="refresh">Refresh</button> <button id="logout">Sign out</button></div>
  <p id="status" role="status"></p><section id="entries" aria-label="Schedule entries"></section>
</main></body></html>`;

export const scheduleScript = `
const byId = (id) => document.getElementById(id);
let access = '', refresh = '', generation = 0, loading = false;
const status = byId('status');
function signedOut(message) {
  generation++;
  access = '';
  refresh = '';
  loading = false;
  byId('login').hidden = false;
  byId('controls').hidden = true;
  byId('entries').replaceChildren();
  status.textContent = message;
}
const jsonPost = (path, body) => fetch('./api/v1/auth/' + path, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
});
function session(data) {
  access = data.access_token;
  refresh = data.refresh_token;
}
const getFeed = () => fetch('./api/v1/schedule', { headers: { Authorization: 'Bearer ' + access } });
async function load() {
  if (!access || loading) return;
  const current = generation;
  loading = true;
  try {
    let response = await getFeed();
    if (current !== generation) return;
    if (response.status === 401 && refresh) {
      const renewal = await jsonPost('refresh', { refresh_token: refresh });
      if (current !== generation) return;
      if (renewal.status === 401 || renewal.status === 403) return signedOut('Session expired. Sign in again.');
      if (!renewal.ok) throw Error();
      const data = await renewal.json();
      if (current !== generation) return;
      session(data);
      response = await getFeed();
    }
    if (current !== generation) return;
    if (response.status === 401) return signedOut('Session expired. Sign in again.');
    if (!response.ok) throw Error();
    const feed = await response.json();
    if (current !== generation) return;
    const format = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: feed.timezone || undefined });
    const sorted = feed.items.sort((a, b) => Number(a.done) - Number(b.done) ||
      (a.start ? Date.parse(a.start) : Infinity) - (b.start ? Date.parse(b.start) : Infinity));
    byId('entries').replaceChildren(...sorted.map((item) => {
      const card = document.createElement('article');
      const title = document.createElement('h2');
      title.textContent = item.title;
      const meta = document.createElement('small');
      meta.textContent = [item.kind.replace('_', ' '), item.start && format.format(new Date(item.start)),
        item.end && 'Ends ' + format.format(new Date(item.end)), item.source === 'call' ? 'Phone call' : 'Mobile plan',
        item.done && 'Completed'].filter(Boolean).join(' · ');
      card.append(title, meta);
      if (item.detail) {
        const detail = document.createElement('p');
        detail.textContent = item.detail;
        card.append(detail);
      }
      return card;
    }));
    status.textContent = sorted.length ? 'Updated ' + new Date().toLocaleTimeString() : 'No synced schedule entries yet.';
  } catch {
    if (current === generation) status.textContent = 'Could not refresh your schedule.';
  } finally {
    if (current === generation) loading = false;
  }
}
byId('login').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  try {
    const response = await jsonPost('login', { email: byId('email').value, password: byId('password').value });
    if (!response.ok) throw Error();
    session(await response.json());
    byId('login').hidden = true;
    byId('controls').hidden = false;
    await load();
  } catch {
    status.textContent = 'Could not sign in. Check your credentials and try again.';
  } finally {
    byId('password').value = '';
    button.disabled = false;
  }
});
byId('refresh').addEventListener('click', load);
byId('logout').addEventListener('click', () => {
  const token = refresh;
  const authorization = 'Bearer ' + access;
  signedOut('Signed out.');
  void fetch('./api/v1/auth/logout', { method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: authorization },
    body: JSON.stringify({ refresh_token: token }) }).catch(() => {});
});
setInterval(load, 30000);
`;
