'use strict';

const byId = (id) => document.getElementById(id);
const initialView = location.pathname.endsWith('/schedule') ? 'schedule' : 'overview';
const desktopGoogle = document.body.hasAttribute('data-desktop-google');
const androidGoogle = document.body.hasAttribute('data-android-google') || desktopGoogle;
const androidChallenge = androidGoogle ? new URLSearchParams(location.search).get('challenge') : null;
const desktopPort = desktopGoogle ? new URLSearchParams(location.search).get('port') : null;
const labels = { task: 'Task', meeting: 'Meeting', reminder: 'Reminder', follow_up: 'Follow-up' };
const viewText = {
  overview: ['Overview', 'See what’s ahead and when your devices last synced.'],
  schedule: ['Your schedule', 'Browse the plans and commitments from your phone and desktop.'],
  recordings: ['Call recordings', 'Read call summaries and transcripts from the latest phone snapshot.']
};
const state = {
  session: null, demo: false, generation: 0, renewal: null, registration: false,
  view: 'overview', items: [], snapshots: [], timezone: null, loaded: false,
  recordings: null, recordingSnapshot: null, loading: false, recordingsRequest: null
};
let formatter;
let formatterZone;
let partsFormatter = { zone: null, day: null, time: null };

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function dateLabel(value) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return '';
  if (!formatter || formatterZone !== state.timezone) {
    formatterZone = state.timezone;
    formatter = new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium', timeStyle: 'short', timeZone: formatterZone || undefined
    });
  }
  return formatter.format(timestamp);
}

function timeParts(value) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return null;
  const zone = state.timezone || undefined;
  if (partsFormatter.zone !== zone) {
    partsFormatter = {
      zone,
      day: new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: zone }),
      time: new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone: zone })
    };
  }
  return { day: partsFormatter.day.format(timestamp), time: partsFormatter.time.format(timestamp) };
}

function setPostmark(dateText, timeText, deviceText) {
  byId('postmark-date').textContent = dateText;
  byId('postmark-time').textContent = timeText;
  byId('postmark-device').textContent = deviceText;
}

function updatePostmark(snapshot) {
  if (!snapshot) return setPostmark('Not synced', 'Awaiting phone', 'Avocado Sync');
  const parts = timeParts(snapshot.created_at);
  setPostmark(parts ? parts.day : 'Synced', parts ? parts.time : dateLabel(snapshot.created_at),
    snapshot.device?.name || 'Avocado phone');
}

function apiError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

async function api(path, options = {}) {
  const generation = state.generation;
  const { body, auth = true } = options;
  const send = () => fetch('./api/v1/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(auth && state.session ? { Authorization: 'Bearer ' + state.session.access_token } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    redirect: 'error'
  });
  const token = state.session?.access_token;
  let response = await send();
  if (auth && response.status === 401 && generation === state.generation && state.session) {
    if (state.session.access_token === token) await renew(generation);
    if (generation !== state.generation) throw apiError('Session changed.', 401);
    response = await send();
  }
  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (!response.ok) throw apiError(typeof data?.detail === 'string' ? data.detail : 'The sync server could not complete this request.', response.status);
  if (data === null) throw apiError('The sync server returned an invalid response.', response.status);
  return data;
}

function renew(generation) {
  if (state.renewal) return state.renewal;
  const work = api('auth/refresh', { auth: false, body: { refresh_token: state.session.refresh_token } })
    .then((session) => { if (generation === state.generation) state.session = session; })
    .finally(() => { if (state.renewal === work) state.renewal = null; });
  state.renewal = work;
  return work;
}

async function scheduleFeed() {
  const feed = await api('schedule?paged=1');
  let cursor = feed.next_cursor;
  while (cursor) {
    const page = await api('schedule?paged=1&cursor=' + encodeURIComponent(cursor));
    if (page.account_id !== feed.account_id || page.next_cursor === cursor) throw new Error('Could not load the complete schedule.');
    feed.items.push(...page.items);
    cursor = page.next_cursor;
  }
  return feed;
}

function list(container, entries, render, empty) {
  if (!entries.length) {
    container.replaceChildren(element('p', empty, 'empty'));
    return;
  }
  const rows = element('ul', undefined, 'rows');
  for (const entry of entries) rows.append(render(entry));
  container.replaceChildren(rows);
}

function scheduleRow(item) {
  const row = element('li', undefined, 'row entry');
  const start = timeParts(item.start);
  const time = element('div', undefined, 'entry-time');
  if (start) {
    time.append(element('span', start.day, 'entry-day'));
    const hour = element('time', start.time, 'entry-hour');
    hour.dateTime = item.start;
    time.append(hour);
  } else {
    time.append(element('span', 'No date', 'entry-day'), element('span', '—', 'entry-hour'));
  }
  const body = element('div', undefined, 'entry-body');
  body.append(element('strong', item.title || 'Untitled entry', 'entry-title'));
  if (item.detail) body.append(element('p', item.detail));
  const meta = element('div', undefined, 'entry-meta');
  meta.append(element('span', labels[item.kind] || 'Entry', 'stamp stamp-' + (item.kind || 'entry')));
  if (item.end) meta.append(element('span', 'Ends ' + dateLabel(item.end)));
  meta.append(element('span', item.source === 'call' ? 'Desktop call' : 'Phone plan'));
  if (item.done) meta.append(element('span', 'Completed', 'stamp stamp-done'));
  body.append(meta);
  row.append(time, body);
  return row;
}

function renderSchedule() {
  const search = byId('schedule-search').value.trim().toLowerCase();
  const kind = byId('kind').value;
  const filtered = state.items.filter((item) => (!kind || item.kind === kind) &&
    [item.title, item.detail].join(' ').toLowerCase().includes(search));
  list(byId('schedule-results'), filtered, scheduleRow,
    state.items.length ? 'No entries match these filters.' : 'Enable automatic schedule sync in the Android app to see your plan here.');
}

function renderOverview() {
  const pending = state.items.filter((item) => !item.done);
  const agenda = pending.filter((item) => item.start && Date.parse(item.start) >= Date.now());
  byId('tasks-count').textContent = state.loaded ? pending.filter((item) => item.kind === 'task').length : '—';
  byId('meetings-count').textContent = state.loaded ? agenda.filter((item) => item.kind === 'meeting').length : '—';
  byId('snapshots-count').textContent = state.loaded ? state.snapshots.length : '—';
  list(byId('agenda'), agenda.slice(0, 5), scheduleRow, 'No upcoming items.');
  list(byId('activity'), state.snapshots.slice(0, 5), (snapshot) => {
    const row = element('li', undefined, 'row sync-row');
    row.append(element('strong', snapshot.device?.name || 'Avocado phone'),
      element('time', dateLabel(snapshot.created_at), 'meta'));
    row.lastElementChild.dateTime = snapshot.created_at;
    return row;
  }, 'Upload a snapshot from the Android Sync screen to see it here.');
}

function recordingRow(recording) {
  const row = element('li', undefined, 'row');
  const details = element('details');
  const summary = element('summary');
  summary.append(element('strong', recording.title || 'Untitled recording'),
    element('span', [dateLabel(recording.started_at), recording.caller_name || recording.caller_phone]
      .filter(Boolean).join(' · '), 'meta'));
  details.append(summary);
  details.addEventListener('toggle', () => {
    if (!details.open || details.childElementCount > 1) return;
    if (recording.summary) details.append(element('p', recording.summary));
    const transcript = element('ol', undefined, 'transcript');
    transcript.setAttribute('aria-label', 'Transcript');
    for (const message of Array.isArray(recording.transcript) ? recording.transcript : []) {
      if (typeof message?.text !== 'string') continue;
      const line = element('li');
      line.append(element('strong', message.speaker || 'Speaker'), element('p', message.text));
      transcript.append(line);
    }
    details.append(transcript.childElementCount ? transcript : element('p', 'There is no transcript in this snapshot.', 'meta'));
  });
  row.append(details);
  return row;
}

function renderRecordings() {
  if (state.recordings === null) {
    byId('recordings-results').replaceChildren(element('p', 'Loading recordings…', 'empty'));
    return;
  }
  const search = byId('recordings-search').value.trim().toLowerCase();
  const filtered = state.recordings.filter((item) =>
    [item.title, item.caller_name, item.caller_phone].join(' ').toLowerCase().includes(search));
  list(byId('recordings-results'), filtered, recordingRow, state.recordings.length
    ? 'No recordings match your search.' : 'Sync a snapshot containing a call recording from Android.');
}

async function loadRecordings() {
  const snapshot = state.snapshots[0]?.id;
  if (state.demo || !state.loaded) {
    renderRecordings();
    return;
  }
  if (state.recordingSnapshot === snapshot) return;
  if (!snapshot) {
    state.recordings = [];
    state.recordingSnapshot = snapshot;
    renderRecordings();
    return;
  }
  if (state.recordingsRequest === snapshot) return;
  const generation = state.generation;
  state.recordingsRequest = snapshot;
  state.recordings = null;
  renderRecordings();
  try {
    const result = await api('sync/snapshots/' + encodeURIComponent(snapshot));
    if (generation !== state.generation || state.snapshots[0]?.id !== snapshot) return;
    const conversations = result.payload?.conversations;
    state.recordings = (Array.isArray(conversations) ? conversations : [])
      .filter((item) => ['recording', 'audio_upload', 'call'].includes(item?.source))
      .sort((a, b) => (Date.parse(b.started_at) || 0) - (Date.parse(a.started_at) || 0));
    state.recordingSnapshot = snapshot;
    renderRecordings();
  } catch (error) {
    if (generation !== state.generation || state.snapshots[0]?.id !== snapshot) return;
    if (error.status === 401) return showWelcome('Your session expired. Sign in again.');
    byId('recordings-results').replaceChildren(element('p', 'Could not load the recordings. Use Refresh to try again.', 'empty'));
  } finally {
    if (generation === state.generation && state.recordingsRequest === snapshot) state.recordingsRequest = null;
  }
}

function selectView(view, focus = true) {
  if (!Object.hasOwn(viewText, view)) return;
  state.view = view;
  for (const name of Object.keys(viewText)) {
    byId(name).hidden = name !== view;
    const button = document.querySelector('nav [data-view="' + name + '"]');
    if (name === view) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  const [title, description] = viewText[view];
  byId('page-title').textContent = title;
  byId('page-description').textContent = description;
  byId('breadcrumb').textContent = 'Avocado Sync / ' + title;
  if (focus) byId('page-title').focus();
  if (view === 'recordings') void loadRecordings();
}

function showWorkspace() {
  byId('welcome').hidden = true;
  for (const id of ['workspace', 'navigation', 'session-panel', 'session-actions']) byId(id).hidden = false;
  const name = state.demo ? 'Demo account' : state.session.user.display_name || state.session.user.email;
  byId('avatar').textContent = name.slice(0, 1).toUpperCase();
  byId('account-name').textContent = name;
  byId('account-mode').textContent = state.demo ? 'Sample data' : 'Avocado account';
  byId('sign-out').textContent = state.demo ? 'Exit demo' : 'Sign out';
  byId('refresh').hidden = state.demo;
  byId('google-link').hidden = state.demo || !window.google?.accounts?.id;
  byId('device-password').hidden = !state.session?.needs_password;
  byId('device-password-form').hidden = false;
  byId('device-password-status').textContent = '';
  selectView(state.demo ? 'overview' : initialView);
  renderOverview();
  renderSchedule();
}

function showWelcome(message = '') {
  Object.assign(state, {
    session: null, demo: false, generation: state.generation + 1, renewal: null, loaded: false, loading: false,
    items: [], snapshots: [], timezone: null, recordings: null, recordingSnapshot: null, recordingsRequest: null
  });
  for (const id of ['workspace', 'navigation', 'session-panel', 'session-actions']) byId(id).hidden = true;
  for (const id of ['agenda', 'activity', 'schedule-results', 'recordings-results']) byId(id).replaceChildren();
  byId('schedule-search').value = '';
  byId('recordings-search').value = '';
  byId('kind').value = '';
  byId('sync-status').textContent = '';
  byId('google-link-status').hidden = true;
  byId('device-password-form').reset();
  byId('refresh').disabled = false;
  byId('breadcrumb').textContent = 'Avocado Sync';
  byId('welcome').hidden = false;
  setPostmark('Not synced', 'Sign in to view', 'Avocado Sync');
  setRegistration(false);
  authError(message);
  byId('email').focus();
}

async function reload(quiet = false) {
  if (!state.session || state.loading) return;
  const generation = state.generation;
  state.loading = true;
  byId('refresh').disabled = true;
  if (!quiet) byId('sync-status').textContent = 'Loading the latest sync…';
  try {
    const [plan, history] = await Promise.all([scheduleFeed(), api('sync/snapshots')]);
    if (generation !== state.generation) return;
    state.items = (Array.isArray(plan.items) ? plan.items : [])
      .sort((a, b) => Number(a.done) - Number(b.done) ||
        (Date.parse(a.start) || Infinity) - (Date.parse(b.start) || Infinity));
    state.timezone = plan.timezone;
    state.snapshots = Array.isArray(history.snapshots) ? history.snapshots : [];
    state.loaded = true;
    updatePostmark(state.snapshots[0]);
    renderOverview();
    renderSchedule();
    if (state.view === 'recordings') void loadRecordings();
    const status = byId('sync-status');
    const message = state.snapshots[0] ? 'Latest phone snapshot · ' + dateLabel(state.snapshots[0].created_at)
      : 'Connected · waiting for the first phone snapshot.';
    if (status.textContent !== message) status.textContent = message;
  } catch (error) {
    if (generation !== state.generation) return;
    if (error.status === 401) return showWelcome('Your session expired. Sign in again.');
    byId('sync-status').textContent = 'Could not refresh your data. Check the connection and try again.';
  } finally {
    if (generation === state.generation) {
      state.loading = false;
      byId('refresh').disabled = false;
    }
  }
}

function authError(message) {
  const error = byId('auth-error');
  error.textContent = message;
  error.hidden = !message;
}

byId('device-password-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!state.session?.needs_password) return;
  const generation = state.generation;
  const button = byId('save-device-password');
  const status = byId('device-password-status');
  button.disabled = true;
  try {
    await api('auth/set-password', { body: { new_password: byId('new-device-password').value } });
    if (generation !== state.generation) return;
    state.session.needs_password = false;
    byId('device-password-form').reset();
    byId('device-password-form').hidden = true;
    status.textContent = 'Password set. Use your email and this password on your phone and PC.';
  } catch (error) {
    if (generation === state.generation) status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

async function handleGoogleCredential({ credential, state: action }) {
  if (androidGoogle) {
    if (!/^[a-f0-9]{64}$/.test(androidChallenge ?? '') || action !== 'sign-in') return;
    const message = byId('android-google-error');
    message.hidden = true;
    try {
      const { code } = await api('auth/google', { auth: false, body: { credential, android_challenge: androidChallenge } });
      if (!/^[\w-]{43}$/.test(code)) throw new Error('Avocado returned an invalid sign-in code.');
      const returnLink = byId('android-google-return');
      returnLink.href = desktopGoogle ? 'http://127.0.0.1:' + desktopPort + '/callback?code=' + code : 'avocado://sync/google?code=' + code;
      returnLink.hidden = false;
      byId('android-google-status').textContent = 'Google sign-in is complete. Select Return to Avocado to finish connecting sync.';
      byId('google-sign-in').hidden = true;
      returnLink.focus();
    } catch (error) {
      message.textContent = error.message;
      message.hidden = false;
    }
    return;
  }
  const linking = action === 'link';
  if (state.demo || (linking ? !state.session : action !== 'sign-in' || state.session)) return;
  const generation = state.generation;
  const status = byId('google-link-status');
  try {
    const result = await api('auth/google', { auth: linking, body: { credential } });
    if (generation !== state.generation) return;
    if (linking) {
      status.textContent = 'Google linked. You can now sign in with Google on the web.';
      status.hidden = false;
    } else {
      state.session = result;
      showWorkspace();
      await reload();
    }
  } catch (error) {
    if (generation !== state.generation) return;
    if (linking) {
      status.textContent = error.message;
      status.hidden = false;
    } else {
      authError(error.message);
    }
  }
}

async function setupGoogleSignIn() {
  if (androidGoogle) {
    byId('auth-title').textContent = desktopGoogle ? 'Sign in to Avocado Desktop' : 'Sign in to Avocado on Android';
    byId('auth-copy').textContent = 'Choose your Google account to connect Avocado Cloud sync.';
    byId('android-google-actions').hidden = false;
    if (!/^[a-f0-9]{64}$/.test(androidChallenge ?? '')) throw new Error('Start Google sign-in from the Avocado app’s Sync screen.');
    if (desktopGoogle && (!/^\d{1,5}$/.test(desktopPort ?? '') || Number(desktopPort) < 1024 || Number(desktopPort) > 65535)) throw new Error('Start Google sign-in from Avocado Desktop.');
  }
  const settings = await api('auth/google', { auth: false });
  if (!settings) return;
  await new Promise((resolve, reject) => {
    const script = element('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.onload = resolve;
    script.onerror = reject;
    document.head.append(script);
  });
  const google = window.google.accounts.id;
  google.initialize({ client_id: settings.client_id, nonce: settings.nonce, callback: handleGoogleCredential, use_fedcm_for_button: true });
  google.renderButton(byId('google-sign-in'), { type: 'standard', text: 'signin_with', state: 'sign-in' });
  if (!androidGoogle) google.renderButton(byId('google-link-button'), { type: 'standard', text: 'continue_with', state: 'link' });
  byId('google-sign-in').hidden = false;
  byId('google-link').hidden = !state.session;
}

if (document.body.hasAttribute('data-google-sign-in')) {
  void setupGoogleSignIn().catch((error) => {
    if (!androidGoogle) return;
    const message = byId('android-google-error');
    message.textContent = error?.message || 'Google sign-in could not load. Try again from Avocado.';
    message.hidden = false;
  });
}

function setRegistration(registration) {
  state.registration = registration;
  const title = registration ? 'Create an account' : 'Sign in';
  byId('auth-title').textContent = title;
  byId('auth-submit').textContent = title;
  byId('auth-toggle').textContent = registration ? 'Use an existing account' : 'Create a sync account';
  byId('password').autocomplete = registration ? 'new-password' : 'current-password';
  byId('password').minLength = registration ? 8 : 0;
  authError('');
}

byId('auth-toggle').addEventListener('click', () => {
  setRegistration(!state.registration);
  byId('email').focus();
});

byId('auth-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const generation = state.generation;
  const registration = state.registration;
  for (const id of ['auth-submit', 'auth-toggle', 'demo']) byId(id).disabled = true;
  authError('');
  try {
    const session = await api('auth/' + (registration ? 'register' : 'login'), {
      auth: false, body: { email: byId('email').value.trim(), password: byId('password').value }
    });
    if (generation !== state.generation) return;
    state.session = session;
    showWorkspace();
    await reload();
  } catch (error) {
    if (generation === state.generation) authError(error.status === 401 ? 'Check your email and password.' : error.message);
  } finally {
    byId('password').value = '';
    for (const id of ['auth-submit', 'auth-toggle', 'demo']) byId(id).disabled = false;
  }
});

byId('demo').addEventListener('click', () => {
  state.demo = true;
  state.loaded = true;
  const startAt = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();
  state.items = [
    { title: 'Send the launch notes', kind: 'task', start: startAt(2), source: 'mobile', done: false },
    { title: 'Review the launch plan', kind: 'meeting', start: startAt(5), end: startAt(5.5), source: 'call', done: false },
    { title: 'Check in with Maya', kind: 'reminder', start: startAt(26), source: 'mobile', done: false },
    { title: 'Prepare partner questions', kind: 'task', start: startAt(28), source: 'mobile', done: false }
  ];
  state.snapshots = [{ id: 'demo', device: { name: 'Android phone' }, created_at: startAt(-1) }];
  state.timezone = null;
  state.recordings = [{
    title: 'Launch planning call', caller_name: 'Maya', started_at: startAt(-2),
    summary: 'Maya requested a review of the launch plan before the partner meeting.',
    transcript: [{ speaker: 'Maya', text: 'Let’s review the launch plan together this afternoon.' },
      { speaker: 'You', text: 'I’ll send the notes first so we can focus on decisions.' }]
  }];
  showWorkspace();
  updatePostmark(state.snapshots[0]);
  byId('sync-status').textContent = 'Sample data for previewing the dashboard.';
});

document.querySelectorAll('[data-view]').forEach((button) =>
  button.addEventListener('click', () => selectView(button.dataset.view)));
byId('schedule-search').addEventListener('input', renderSchedule);
byId('kind').addEventListener('change', renderSchedule);
byId('recordings-search').addEventListener('input', renderRecordings);
byId('refresh').addEventListener('click', () => void reload());
byId('sign-out').addEventListener('click', () => {
  const session = state.session;
  showWelcome(session ? 'Signed out.' : '');
  if (session) {
    void fetch('./api/v1/auth/logout', {
      method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token },
      body: JSON.stringify({ refresh_token: session.refresh_token })
    }).catch(() => {});
  }
});
setInterval(() => { if (!document.hidden) void reload(true); }, 30_000);
