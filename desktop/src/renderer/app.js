'use strict';

(() => {
  const api = window.avocado;

  /* ------------------------------------------------------------------ */
  /* Utilities                                                           */
  /* ------------------------------------------------------------------ */

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  function esc(value) {
    return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, (ch) => {
      switch (ch) {
        case '&': return '&amp;';
        case '<': return '&lt;';
        case '>': return '&gt;';
        case '"': return '&quot;';
        default: return '&#39;';
      }
    });
  }

  function str(value) {
    return value === null || value === undefined ? '' : String(value);
  }

  function nonEmpty(value, fallback = '—') {
    const text = str(value).trim();
    return text || fallback;
  }

  function arr(value) {
    return Array.isArray(value) ? value : [];
  }

  function obj(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  }

  function titleCase(value) {
    return str(value)
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\b\w/g, (ch) => ch.toUpperCase());
  }

  function parseDate(value) {
    if (value === null || value === undefined || value === '') return null;
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
    if (typeof value === 'number' && Number.isFinite(value)) {
      const date = new Date(value < 1e12 ? value * 1000 : value);
      return Number.isNaN(date.getTime()) ? null : date;
    }
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const DATE_FMT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const DATE_SHORT_FMT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  const TIME_FMT = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  const WEEKDAY_FMT = new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const RELATIVE_FMT = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

  function fmtDate(value) {
    const date = parseDate(value);
    return date ? DATE_FMT.format(date) : '—';
  }

  function fmtDateShort(value) {
    const date = parseDate(value);
    return date ? DATE_SHORT_FMT.format(date) : '—';
  }

  function fmtTime(value) {
    const date = parseDate(value);
    return date ? TIME_FMT.format(date) : '';
  }

  function fmtDateTime(value) {
    const date = parseDate(value);
    if (!date) return '—';
    return `${DATE_FMT.format(date)} · ${TIME_FMT.format(date)}`;
  }

  function fmtWeekday(value) {
    const date = parseDate(value);
    return date ? WEEKDAY_FMT.format(date) : '—';
  }

  function fmtRelative(value) {
    const date = parseDate(value);
    if (!date) return '—';
    const diff = date.getTime() - Date.now();
    const abs = Math.abs(diff);
    if (abs < 60000) return 'just now';
    if (abs < 3600000) return RELATIVE_FMT.format(Math.round(diff / 60000), 'minute');
    if (abs < 86400000) return RELATIVE_FMT.format(Math.round(diff / 3600000), 'hour');
    if (abs < 2592000000) return RELATIVE_FMT.format(Math.round(diff / 86400000), 'day');
    return fmtDate(value);
  }

  function fmtRange(start, end) {
    const a = parseDate(start);
    const b = parseDate(end);
    if (!a && !b) return '—';
    if (!b) return fmtTime(start);
    if (!a) return `Until ${fmtTime(end)}`;
    const sameDay = a.toDateString() === b.toDateString();
    return sameDay ? `${TIME_FMT.format(a)} – ${TIME_FMT.format(b)}` : `${fmtDate(a)} – ${fmtDate(b)}`;
  }

  function fmtDuration(seconds) {
    const value = Number(seconds);
    if (!Number.isFinite(value) || value <= 0) return '';
    const total = Math.round(value);
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    if (mins >= 60) {
      const hours = Math.floor(mins / 60);
      return `${hours}h ${mins % 60}m`;
    }
    if (mins > 0) return `${mins}m ${secs}s`;
    return `${secs}s`;
  }

  function fmtBytes(bytes) {
    const value = Number(bytes);
    if (!Number.isFinite(value) || value < 0) return '—';
    if (value < 1024) return `${value} B`;
    const units = ['KB', 'MB', 'GB'];
    let size = value / 1024;
    let index = 0;
    while (size >= 1024 && index < units.length - 1) {
      size /= 1024;
      index += 1;
    }
    return `${size >= 10 ? Math.round(size) : size.toFixed(1)} ${units[index]}`;
  }

  function countLabel(count, singular, plural) {
    return `${count} ${count === 1 ? singular : plural || `${singular}s`}`;
  }

  function initials(name) {
    const parts = str(name).trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '·';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }

  function accentFor(value) {
    let hash = 0;
    const text = str(value);
    for (let i = 0; i < text.length; i += 1) {
      hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
    }
    return hash % 3;
  }

  function isPast(value) {
    const date = parseDate(value);
    return Boolean(date && date.getTime() < Date.now());
  }

  function deviceLabel(value) {
    if (!value) return 'Unknown device';
    if (typeof value === 'string') return value;
    if (typeof value === 'object') {
      const parts = [
        value.name,
        value.device_name,
        value.model,
        value.platform,
        value.os
      ].filter(Boolean);
      if (parts.length) return parts.join(' · ');
    }
    return 'Unknown device';
  }

  function sourceLabel(value) {
    const source = str(value).toLowerCase();
    if (!source) return 'Conversation';
    const map = {
      call: 'Call',
      phone: 'Call',
      recording: 'Call recording',
      audio_upload: 'Audio upload',
      whatsapp: 'WhatsApp',
      email: 'Email',
      paste: 'Pasted',
      pasted: 'Pasted',
      voice: 'Voice note',
      audio: 'Audio'
    };
    return map[source] || titleCase(source);
  }

  function sourceClass(value) {
    const source = str(value).toLowerCase();
    if (source === 'whatsapp') return 'clay';
    if (source === 'email') return 'sage';
    if (source === 'paste' || source === 'pasted') return 'gold';
    return '';
  }

  /* ------------------------------------------------------------------ */
  /* Icons                                                               */
  /* ------------------------------------------------------------------ */

  function icon(body) {
    return `<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  }

  const ICONS = {
    overview: icon('<rect x="3" y="3" width="7" height="7" rx="1.6"></rect><rect x="14" y="3" width="7" height="7" rx="1.6"></rect><rect x="3" y="14" width="7" height="7" rx="1.6"></rect><rect x="14" y="14" width="7" height="7" rx="1.6"></rect>'),
    tasks: icon('<path d="M4 6.5 6 8.5 9.5 5"></path><path d="M4 13.5 6 15.5 9.5 12"></path><path d="M4 20.5 6 22.5 9.5 19"></path><path d="M13 6h8"></path><path d="M13 13h8"></path><path d="M13 20h8"></path>'),
    meetings: icon('<rect x="3" y="5" width="18" height="16" rx="2.5"></rect><path d="M8 3v4"></path><path d="M16 3v4"></path><path d="M3 10h18"></path>'),
    reminders: icon('<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M10.3 21a2 2 0 0 0 3.4 0"></path>'),
    followups: icon('<path d="M3 12a9 9 0 1 0 3-6.7"></path><path d="M3 4v5h5"></path><path d="M12 8v4l3 2"></path>'),
    people: icon('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M22 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path>'),
    snapshots: icon('<path d="M3 12a9 9 0 1 0 9-9 9 9 0 0 0-6.7 3"></path><path d="M3 3v6h6"></path><path d="M12 7v5l3.5 2"></path>'),
    changes: icon('<path d="M8 3v18"></path><path d="m5 6 3-3 3 3"></path><path d="M16 21V3"></path><path d="m13 18 3 3 3-3"></path>'),
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path></svg>',
    calendar: icon('<rect x="3" y="5" width="18" height="16" rx="2"></rect><path d="M8 3v4"></path><path d="M16 3v4"></path><path d="M3 10h18"></path>'),
    clock: icon('<circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3.5 2"></path>'),
    pin: icon('<path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"></path><circle cx="12" cy="10" r="2.6"></circle>'),
    message: icon('<path d="M21 15a2 2 0 0 1-2 2H8l-4 4V5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2Z"></path>'),
    check: icon('<path d="m4 12.5 5 5L20 6.5"></path>'),
    user: icon('<circle cx="12" cy="8" r="4"></circle><path d="M4 21a8 8 0 0 1 16 0"></path>')
  };

  const NAV_ITEMS = [
    { view: 'overview', label: 'Overview', icon: 'overview' },
    { view: 'tasks', label: 'Tasks', icon: 'tasks', count: 'tasks' },
    { view: 'meetings', label: 'Meetings', icon: 'meetings' },
    { view: 'reminders', label: 'Reminders', icon: 'reminders', count: 'reminders' },
    { view: 'followups', label: 'Follow-ups', icon: 'followups', count: 'followups' },
    { view: 'people', label: 'People', icon: 'people' },
    { view: 'recordings', label: 'Call recordings', icon: 'message' },
    { view: 'snapshots', label: 'Snapshots', icon: 'snapshots' },
    { view: 'changes', label: 'Changes', icon: 'changes' },
    { view: 'calling', label: 'Calling', icon: 'message' }
  ];

  const VIEW_TITLES = {
    overview: 'Overview',
    tasks: 'Tasks',
    meetings: 'Meetings',
    reminders: 'Reminders',
    followups: 'Follow-ups',
    people: 'People',
    recordings: 'Call recordings',
    snapshots: 'Snapshot history',
    changes: 'Changes',
    settings: 'Settings',
    calling: 'Calling'
  };

  /* ------------------------------------------------------------------ */
  /* State                                                               */
  /* ------------------------------------------------------------------ */

  const state = {
    view: 'overview',
    me: null,
    config: null,
    version: '',
    snapshots: [],
    viewingId: null,
    current: null,
    loadingInitial: false,
    loadError: '',
    authMode: 'login',
    refreshing: false,
    search: { tasks: '', meetings: '', reminders: '', followups: '', people: '', recordings: '' },
    recordingId: '',
    filters: { tasks: 'all', meetings: 'all', reminders: 'all', followups: 'all' },
    changes: { from: '', to: '', data: null, loading: false, error: '', loadedKey: '' }
  };

  function payload() {
    if (!state.current) return {};
    return obj(state.current.payload);
  }

  function snapshotMeta() {
    return obj(state.current);
  }

  function conversationLookup() {
    const map = new Map();
    for (const conversation of arr(payload().conversations)) {
      if (conversation && conversation.id !== undefined) {
        map.set(String(conversation.id), conversation);
      }
    }
    return map;
  }

  function contactLookup() {
    const map = new Map();
    for (const contact of arr(payload().contacts)) {
      if (contact && contact.id !== undefined) {
        map.set(String(contact.id), contact);
      }
    }
    return map;
  }

  /* ------------------------------------------------------------------ */
  /* Domain helpers                                                      */
  /* ------------------------------------------------------------------ */

  function taskDone(task) {
    const status = str(task.status).toLowerCase();
    return task.done === true || ['done', 'completed', 'complete', 'cancelled', 'canceled'].includes(status);
  }

  function reminderDone(item) {
    return item.done === true || str(item.status).toLowerCase() === 'done';
  }

  function meetingUpcoming(meeting) {
    const start = parseDate(meeting.starts_at);
    const status = str(meeting.status).toLowerCase();
    return Boolean(start && start.getTime() >= Date.now() && status !== 'cancelled' && status !== 'canceled');
  }

  function meetingCancelled(meeting) {
    const status = str(meeting.status).toLowerCase();
    return status === 'cancelled' || status === 'canceled';
  }

  function summaryCounts() {
    const data = payload();
    const tasks = arr(data.tasks);
    const meetings = arr(data.meetings);
    const reminders = arr(data.reminders);
    const followups = arr(data.followups);
    return {
      openTasks: tasks.filter((task) => !taskDone(task)).length,
      totalTasks: tasks.length,
      upcomingMeetings: meetings.filter(meetingUpcoming).length,
      totalMeetings: meetings.length,      openReminders: reminders.filter((item) => !reminderDone(item)).length,
      totalReminders: reminders.length,
      openFollowups: followups.filter((item) => !reminderDone(item)).length,
      totalFollowups: followups.length,
      conversations: arr(data.conversations).length,
      people: arr(data.contacts).length
    };
  }

  function navCounts() {
    if (!state.current) return {};
    const counts = summaryCounts();
    return {
      tasks: counts.openTasks || null,
      reminders: counts.openReminders || null,
      followups: counts.openFollowups || null
    };
  }

  function taskHaystack(task) {
    const conversation = conversationLookup().get(str(task.conversation_id));
    return [
      task.title,
      task.detail,
      task.status,
      task.priority,
      conversation ? conversation.title : ''
    ].join(' ').toLowerCase();
  }

  function matchesSearch(haystack, query) {
    const needle = str(query).trim().toLowerCase();
    if (!needle) return true;
    return haystack.includes(needle);
  }

  function priorityBadge(priority) {
    const value = str(priority).toLowerCase();
    if (!value) return '';
    const cls = value.includes('high') || value.includes('urgent') ? 'badge-high'
      : value.includes('med') ? 'badge-medium'
        : 'badge-low';
    return `<span class="badge ${cls}">${esc(titleCase(value))}</span>`;
  }

  function statusBadge(status, done) {
    const value = str(status);
    if (!value) return '';
    const cancelled = /cancel/i.test(value);
    const cls = done || /done|complete/i.test(value) ? 'badge-done' : cancelled ? 'badge-high' : '';
    return `<span class="badge ${cls}">${esc(titleCase(value))}</span>`;
  }

  function metaItem(iconName, text, extraClass = '') {
    if (!text) return '';
    return `<span class="meta ${extraClass}">${ICONS[iconName] || ''}<span>${esc(text)}</span></span>`;
  }

  function conversationMeta(conversationId) {
    if (conversationId === null || conversationId === undefined) return '';
    const conversation = conversationLookup().get(str(conversationId));
    if (!conversation) return metaItem('message', 'Snapshot conversation');
    return metaItem('message', conversation.title ? `From: ${conversation.title}` : 'From a conversation');
  }

  function contactName(contactId) {
    const contact = contactLookup().get(str(contactId));
    return contact ? nonEmpty(contact.name, 'Contact') : '';
  }

  function personName() {
    const data = payload();
    return nonEmpty(obj(data.user).name, nonEmpty(obj(state.me).display_name, str(obj(state.me).email).split('@')[0] || 'there'));
  }

  function greeting() {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 18) return 'Good afternoon';
    return 'Good evening';
  }

  function buildTimeline() {
    const data = payload();
    const items = [];

    for (const task of arr(data.tasks)) {
      if (!task || taskDone(task) || !parseDate(task.due_at)) continue;
      items.push({ at: task.due_at, kind: 'Task', title: nonEmpty(task.title, 'Untitled task'), tone: 'task' });
    }
    for (const meeting of arr(data.meetings)) {
      if (!meeting || meetingCancelled(meeting) || !parseDate(meeting.starts_at)) continue;
      items.push({ at: meeting.starts_at, kind: 'Meeting', title: nonEmpty(meeting.title, 'Untitled meeting'), tone: 'meeting' });
    }
    for (const reminder of arr(data.reminders)) {
      if (!reminder || reminderDone(reminder) || !parseDate(reminder.due_at)) continue;
      items.push({ at: reminder.due_at, kind: 'Reminder', title: nonEmpty(reminder.title, 'Untitled reminder'), tone: 'reminder' });
    }
    for (const followup of arr(data.followups)) {
      if (!followup || reminderDone(followup) || !parseDate(followup.due_at)) continue;
      items.push({ at: followup.due_at, kind: 'Follow-up', title: nonEmpty(followup.title, 'Untitled follow-up'), tone: 'followup' });
    }

    items.sort((a, b) => parseDate(a.at) - parseDate(b.at));
    const future = items.filter((item) => parseDate(item.at).getTime() >= Date.now()).slice(0, 6);
    if (future.length) return future;
    return items.slice(-4).reverse();
  }

  function recentConversations() {
    return arr(payload().conversations)
      .slice()
      .sort((a, b) => (parseDate(b.started_at)?.getTime() || 0) - (parseDate(a.started_at)?.getTime() || 0))
      .slice(0, 4);
  }

  function sortSnapshots(snapshots) {
    return arr(snapshots).slice().sort((a, b) => {
      const left = parseDate(a && a.created_at)?.getTime() || 0;
      const right = parseDate(b && b.created_at)?.getTime() || 0;
      return right - left;
    });
  }

  /* ------------------------------------------------------------------ */
  /* Rendering — chrome                                                  */
  /* ------------------------------------------------------------------ */

  function renderNav() {
    const counts = navCounts();
    $('#main-nav').innerHTML = NAV_ITEMS.map((item) => {
      const active = state.view === item.view;
      const count = item.count ? counts[item.count] : null;
      return `<button type="button" data-view="${item.view}" class="${active ? 'is-active' : ''}" ${active ? 'aria-current="page"' : ''}>
        ${ICONS[item.icon]}
        <span>${esc(item.label)}</span>
        ${count ? `<span class="nav-count">${esc(count)}</span>` : ''}
      </button>`;
    }).join('');

    const sideSettings = $('.side-settings');
    if (sideSettings) sideSettings.classList.toggle('is-active', state.view === 'settings');
  }

  function renderChrome() {
    document.title = `Avocado · ${VIEW_TITLES[state.view] || 'Overview'}`;
    $('#page-title').textContent = VIEW_TITLES[state.view] || 'Overview';
    const calling = state.view === 'calling';
    $('.topbar-eyebrow').textContent = calling ? 'Schedule' : 'Your snapshot';
    $('.topbar-meta').classList.toggle('hidden', calling);
    $('.topbar-actions').classList.toggle('hidden', calling);
    $('#side-version').textContent = state.version ? `Avocado Desktop ${state.version}` : 'Avocado Desktop';

    const chip = $('#snapshot-chip');
    chip.className = 'chip';
    if (state.current) {
      chip.innerHTML = `<span class="dot"></span>${esc(fmtDateTime(state.current.created_at))}${state.viewingId ? ' · older' : ''}`;
      chip.title = state.current.created_at ? new Date(state.current.created_at).toLocaleString() : '';
    } else {
      chip.textContent = 'No snapshot yet';
      chip.classList.add('chip-quiet');
      chip.title = '';
    }

    const picker = $('#snapshot-picker-wrap');
    if (picker) {
      picker.classList.toggle('hidden', state.view === 'settings' || state.view === 'changes');
    }

    const exportButton = $('#btn-export');
    if (exportButton) exportButton.disabled = !state.current;

    const refreshButton = $('#btn-refresh');
    if (refreshButton) {
      refreshButton.disabled = state.refreshing;
      refreshButton.classList.toggle('is-busy', state.refreshing);
      const label = refreshButton.querySelector('.btn-label');
      if (label) label.textContent = state.refreshing ? 'Refreshing…' : 'Refresh';
    }

    renderNav();
  }

  function populateSnapshotSelect() {
    const select = $('#snapshot-select');
    if (!select) return;
    if (!state.snapshots.length) {
      select.innerHTML = '<option value="latest">No snapshots</option>';
      select.value = 'latest';
      select.disabled = true;
      return;
    }
    const options = ['<option value="latest">Latest snapshot</option>'];
    for (const snapshot of state.snapshots) {
      const label = `${fmtDateTime(snapshot.created_at)}${snapshot.device ? ` · ${deviceLabel(snapshot.device)}` : ''}`;
      options.push(`<option value="${esc(String(snapshot.id))}">${esc(label)}</option>`);
    }
    select.innerHTML = options.join('');
    select.disabled = false;
    select.value = state.viewingId || 'latest';
  }

  function render() {
    if (!state.me) return;
    renderChrome();
    renderBody();
  }

  function renderViewOnly() {
    renderChrome();
    renderBody();
  }

  function renderBody() {
    const root = $('#view-root');
    if (!root) return;
    if (state.view === 'calling') {
      if (!$('#calling-panel')) root.innerHTML = callingPanel();
      void refreshCalling();
      return;
    }

    let inner;
    if (state.loadingInitial && !state.current) {
      inner = `<div class="card empty">
        <div class="empty-mark"><svg class="avocado-mark" viewBox="0 0 64 64" aria-hidden="true"><path d="M32 5.5c11.2 0 20 10.2 20 23.3C52 42.5 43.1 58.5 32 58.5S12 42.5 12 28.8C12 15.7 20.8 5.5 32 5.5Z" fill="#2F5A3C"></path><path d="M32 12.2c7.9 0 14 8.1 14 17.7 0 9.9-6.1 21.5-14 21.5s-14-11.6-14-21.5c0-9.6 6.1-17.7 14-17.7Z" fill="#F7F4EA"></path><ellipse cx="32" cy="35" rx="8" ry="9.2" fill="#B86B4B"></ellipse></svg></div>
        <h3>Gathering your snapshots</h3>
        <p>Looking for the latest sync from your phone…</p>
        <div class="loading-line loading-line-short" aria-hidden="true"></div>
      </div>`;
    } else if (state.loadError && state.view !== 'settings') {
      inner = `<div class="card error-panel">
        <h3>Could not load snapshots</h3>
        <p>${esc(state.loadError)}</p>
        <button type="button" class="btn btn-primary" data-action="retry">Try again</button>
      </div>`;
    } else {
      switch (state.view) {
        case 'tasks': inner = viewTasks(); break;
        case 'meetings': inner = viewMeetings(); break;
        case 'reminders': inner = viewReminders(); break;
        case 'followups': inner = viewFollowups(); break;
        case 'people': inner = viewPeople(); break;
        case 'recordings': inner = viewRecordings(); break;
        case 'snapshots': inner = viewSnapshots(); break;
        case 'changes': inner = viewChanges(); break;
        case 'settings': inner = viewSettings(); break;
        default: inner = viewOverview();
      }
    }

    const showBanner = state.current && state.viewingId && state.view !== 'settings' && state.view !== 'changes';
    const banner = showBanner
      ? `<div class="older-banner">
          <span>You are inspecting an older snapshot from ${esc(fmtDateTime(state.current.created_at))}. This view is frozen; nothing here can be edited.</span>
          <button type="button" class="btn" data-action="back-to-latest">Back to latest</button>
        </div>`
      : '';

    root.innerHTML = `<section class="view">${banner}${inner}</section>`;
  }

  function callingPanel() {
    return [
      '<section class="view voice-panel" id="calling-panel">',
      '<div class="card voice-controls"><div class="voice-heading"><div><h3>Phone assistant</h3>',
      '<p id="voice-state" role="status">Checking listener…</p></div><button type="button" id="voice-toggle" class="btn btn-primary" data-action="voice-toggle" disabled>Start listening</button></div>',
      '<label class="field" for="voice-webhook">Twilio voice webhook <input id="voice-webhook" readonly placeholder="Set the public voice URL and start listening"></label>',
      '<div class="voice-actions"><button type="button" class="btn btn-ghost" data-action="voice-sync">Sync schedule</button>',
      '<button type="button" class="btn btn-ghost" data-action="voice-site">Open schedule website</button></div>',
      '<p class="form-error hidden" id="voice-error" role="alert"></p></div>',
      '<form id="voice-credentials" class="card voice-controls"><h3>Call service settings</h3>',
      '<p class="muted">Saved securely on this PC. Leave a field blank to keep its current value.</p>',
      '<label class="field">Public HTTPS tunnel URL <input name="AVOCADO_VOICE_URL" type="url" placeholder="https://your-tunnel.example" autocomplete="off"></label>',
      '<label class="field">Twilio auth token <input name="TWILIO_AUTH_TOKEN" type="password" autocomplete="new-password"></label>',
      '<label class="field">Gemini API key <input name="GEMINI_API_KEY" type="password" autocomplete="new-password"></label>',
      '<label class="field">ElevenLabs API key <input name="ELEVENLABS_API_KEY" type="password" autocomplete="new-password"></label>',
      '<label class="field">ElevenLabs voice ID <input name="ELEVENLABS_VOICE_ID" autocomplete="off"></label>',
      '<button class="btn btn-primary">Save call settings</button> <span id="voice-credentials-status" role="status"></span></form>',
      '<form id="voice-numbers" class="card voice-controls"><h3>Phone numbers</h3>',
      '<label class="field" for="voice-twilio-number">Twilio number <input id="voice-twilio-number" type="tel" autocomplete="off" placeholder="+12025550100" required></label>',
      '<label class="field" for="voice-caller-numbers">Allowed callers <textarea id="voice-caller-numbers" rows="3" placeholder="One number with country code per line"></textarea></label>',
      '<p class="muted" id="voice-pin-mode"></p>',
      '<button class="btn btn-primary" disabled>Save numbers</button> <span id="voice-numbers-status" role="status"></span></form>',
      '<form id="voice-preview" class="card voice-controls"><h3>Test a reply</h3>',
      '<label class="field" for="voice-question">Schedule question <input id="voice-question" maxlength="1200" required placeholder="What’s on my schedule tomorrow?"></label>',
      '<button class="btn btn-primary">Generate voice reply</button><p id="voice-answer" role="status"></p>',
      '<audio id="voice-audio" controls class="hidden"></audio></form>',
      '<section class="card voice-controls" aria-labelledby="voice-local-title"><h3 id="voice-local-title">Schedule stored on this PC</h3>',
      '<p id="voice-sync-state" class="muted"></p><ul id="voice-items" class="voice-items"></ul>',
      '<p id="voice-empty" class="muted">No synced schedule entries yet.</p></section></section>'
    ].join('');
  }

  async function refreshCalling() {
    const panel = $('#calling-panel');
    if (!panel) return;
    try {
      const status = await api.callStatus();
      if (!panel.isConnected) return;
      const toggle = $('#voice-toggle');
      toggle.dataset.running = String(status.running);
      toggle.textContent = status.running ? 'Stop listening' : 'Start listening';
      toggle.disabled = toggle.dataset.busy === 'true';
      $('#voice-state').textContent = status.running
        ? 'Listening on port ' + status.port
        : 'Listener stopped';
      $('#voice-webhook').value = status.webhook;
      const form = $('#voice-numbers');
      if (!form.dataset.loaded) {
        $('#voice-twilio-number').value = status.numbers.twilio;
        $('#voice-caller-numbers').value = status.numbers.callers.join('\n');
        form.dataset.loaded = 'true';
        form.querySelector('button').disabled = false;
      }
      $('#voice-pin-mode').textContent = status.pinRequired
        ? 'Allowed callers enter a PIN.'
        : 'Allowed callers can access your schedule without a PIN.';
      $('#voice-sync-state').textContent = [
        status.lastSync ? 'Last synced ' + fmtDateTime(status.lastSync) : 'Waiting for sync',
        status.pending ? status.pending + ' pending upload' : '',
        status.lastError
      ].filter(Boolean).join(' · ');
      $('#voice-empty').classList.toggle('hidden', status.items.length > 0);
      const items = status.items.slice().sort((a, b) => Number(a.done) - Number(b.done) ||
        (a.start ? Date.parse(a.start) : Infinity) - (b.start ? Date.parse(b.start) : Infinity));
      $('#voice-items').innerHTML = items.map((item) => '<li><strong>' + esc(item.title) + '</strong><small>' + esc([
        item.kind.replace('_', ' '), item.start && fmtDateTime(item.start), item.end && 'Ends ' + fmtDateTime(item.end),
        item.source === 'call' ? 'Phone call' : 'Mobile plan', item.done && 'Completed'
      ].filter(Boolean).join(' · ')) + '</small>' + (item.detail ? '<p>' + esc(item.detail) + '</p>' : '') + '</li>').join('');
    } catch (error) {
      if (panel.isConnected) setCallingError(error.message);
    }
  }

  function setCallingError(message) {
    const error = $('#voice-error');
    if (!error) return;
    error.textContent = message;
    error.classList.toggle('hidden', !message);
  }

  async function callingAction(action, button) {
    button.disabled = true;
    button.dataset.busy = 'true';
    setCallingError('');
    try {
      if (action === 'voice-toggle') {
        if (button.dataset.running === 'true') await api.stopCalls();
        else await api.startCalls();
      } else if (action === 'voice-sync') await api.syncSchedule();
      else await api.openSchedule();
    } catch (error) {
      if (button.isConnected) setCallingError(error.message);
    } finally {
      button.disabled = false;
      delete button.dataset.busy;
      void refreshCalling();
    }
  }

  async function previewCalling(event) {
    event.preventDefault();
    const form = event.target;
    const question = $('#voice-question').value.trim();
    if (!question) return;
    const button = form.querySelector('button');
    const player = $('#voice-audio');
    player.pause();
    player.classList.add('hidden');
    $('#voice-answer').textContent = 'Generating a reply…';
    button.disabled = true;
    try {
      const result = await api.previewCall(question);
      if (!form.isConnected) return;
      $('#voice-answer').textContent = result.text;
      player.src = 'data:audio/mpeg;base64,' + result.audio;
      player.classList.remove('hidden');
    } catch (error) {
      if (form.isConnected) $('#voice-answer').textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }

  async function saveCallingNumbers(event) {
    event.preventDefault();
    const form = event.target;
    const button = form.querySelector('button');
    const status = $('#voice-numbers-status');
    button.disabled = true;
    status.textContent = '';
    try {
      const numbers = await api.saveCallingNumbers({
        twilio: $('#voice-twilio-number').value,
        callers: $('#voice-caller-numbers').value
      });
      if (!form.isConnected) return;
      $('#voice-twilio-number').value = numbers.twilio;
      $('#voice-caller-numbers').value = numbers.callers.join('\n');
      status.textContent = 'Phone numbers saved.';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Views                                                               */
  /* ------------------------------------------------------------------ */

  function noSnapshotState(title, copy) {
    return `<div class="card empty">
      <div class="empty-mark"><svg class="avocado-mark" viewBox="0 0 64 64" aria-hidden="true"><path d="M32 5.5c11.2 0 20 10.2 20 23.3C52 42.5 43.1 58.5 32 58.5S12 42.5 12 28.8C12 15.7 20.8 5.5 32 5.5Z" fill="#2F5A3C"></path><path d="M32 12.2c7.9 0 14 8.1 14 17.7 0 9.9-6.1 21.5-14 21.5s-14-11.6-14-21.5c0-9.6 6.1-17.7 14-17.7Z" fill="#F7F4EA"></path><ellipse cx="32" cy="35" rx="8" ry="9.2" fill="#B86B4B"></ellipse><path d="M32 8.4c3-4.2 8-5.6 12.3-3.4-2.1 5.2-7.4 7.6-12.3 3.4Z" fill="#9DB89A"></path></svg></div>
      <h3>${esc(title)}</h3>
      <p>${esc(copy)}</p>
      <p class="muted">Open the Avocado app on your phone, then press <strong>Sync</strong> to send a snapshot.</p>
    </div>`;
  }

  function viewOverview() {
    if (!state.current) {
      return noSnapshotState('No snapshots yet', 'Your desktop viewer is ready. It will fill in after the first sync from your phone.');
    }
    const counts = summaryCounts();
    const data = payload();
    const name = personName();
    const timeline = buildTimeline();
    const conversations = recentConversations();
    const meta = snapshotMeta();
    const schema = nonEmpty(data.schema_version || meta.schema_version, '—');
    const timezone = nonEmpty(obj(data.user).timezone, 'Not set');

    const timelineHtml = timeline.length
      ? timeline.map((item) => `<div class="next-item">
          <div class="next-when">
            <strong>${esc(fmtDateShort(item.at))}</strong>
            <span>${esc(fmtTime(item.at))}</span>
          </div>
          <div class="next-main">
            <div class="next-kind">${esc(item.kind)}</div>
            <p>${esc(item.title)}</p>
          </div>
          <span class="chip chip-quiet">${esc(fmtRelative(item.at))}</span>
        </div>`).join('')
      : `<div class="empty compact">
          <h3>Nothing scheduled</h3>
          <p>No dated tasks, meetings, reminders, or follow-ups in this snapshot.</p>
        </div>`;

    const conversationsHtml = conversations.length
      ? conversations.map((conversation) => {
        const source = sourceLabel(conversation.source);
        const duration = fmtDuration(conversation.duration_sec);
        return `<article class="conv-row">
          <div class="conv-icon ${sourceClass(conversation.source)}">${esc(source.slice(0, 2))}</div>
          <div class="conv-body">
            <h4>${esc(nonEmpty(conversation.title, 'Untitled conversation'))}</h4>
            <p>${esc(nonEmpty(conversation.summary, 'No summary saved for this conversation.'))}</p>
            <div class="conv-meta">
              <span>${esc(source)}</span>
              <span>${esc(fmtWeekday(conversation.started_at))}</span>
              ${duration ? `<span>${esc(duration)}</span>` : ''}
              <span>${esc(countLabel(arr(conversation.participants).length, 'participant'))}</span>
            </div>
          </div>
        </article>`;
      }).join('')
      : `<div class="empty compact">
          <h3>No conversations</h3>
          <p>Captured calls and messages will appear here.</p>
        </div>`;

    const statCards = [
      { label: 'Open tasks', value: counts.openTasks, sub: `${counts.totalTasks} in snapshot`, cls: 'green' },
      { label: 'Upcoming meetings', value: counts.upcomingMeetings, sub: `${counts.totalMeetings} in snapshot`, cls: 'gold' },
      { label: 'Open reminders', value: counts.openReminders, sub: `${counts.totalReminders} in snapshot`, cls: 'clay' },
      { label: 'Open follow-ups', value: counts.openFollowups, sub: `${counts.totalFollowups} in snapshot`, cls: '' }
    ];

    return `
      <div class="card hero">
        <div>
          <p class="eyebrow">${state.viewingId ? 'Older snapshot' : 'Latest snapshot'}</p>
          <h1>${esc(greeting())}, ${esc(name)}.</h1>
          <p>${state.viewingId
            ? `A frozen view of your commitments as they stood on ${esc(fmtDateTime(meta.created_at))}.`
            : 'Here is what your phone last gathered. Everything on this desktop is read-only.'}</p>
          <div class="hero-meta">
            <span class="chip">${esc(countLabel(counts.conversations, 'conversation'))}</span>
            <span class="chip chip-quiet">${esc(countLabel(counts.people, 'person', 'people'))}</span>
            <span class="chip chip-quiet">Schema ${esc(schema)}</span>
            <span class="chip chip-quiet">${esc(timezone)}</span>
          </div>
        </div>
        <div class="hero-art" aria-hidden="true">
          <svg class="avocado-mark" viewBox="0 0 64 64">
            <path d="M32 5.5c11.2 0 20 10.2 20 23.3C52 42.5 43.1 58.5 32 58.5S12 42.5 12 28.8C12 15.7 20.8 5.5 32 5.5Z" fill="#2F5A3C"></path>
            <path d="M32 12.2c7.9 0 14 8.1 14 17.7 0 9.9-6.1 21.5-14 21.5s-14-11.6-14-21.5c0-9.6 6.1-17.7 14-17.7Z" fill="#F7F4EA"></path>
            <ellipse cx="32" cy="35" rx="8" ry="9.2" fill="#B86B4B"></ellipse>
            <path d="M32 8.4c3-4.2 8-5.6 12.3-3.4-2.1 5.2-7.4 7.6-12.3 3.4Z" fill="#9DB89A"></path>
          </svg>
        </div>
      </div>

      <div class="stat-grid">
        ${statCards.map((card) => `<div class="stat-card ${card.cls}">
          <span class="stat-label">${esc(card.label)}</span>
          <span class="stat-value">${esc(card.value)}</span>
          <span class="stat-sub">${esc(card.sub)}</span>
        </div>`).join('')}
      </div>

      <div class="split-grid">
        <section class="card panel">
          <div class="panel-head">
            <h3>Next up</h3>
            <span class="panel-note">${timeline.length ? 'from this snapshot' : ''}</span>
          </div>
          <div class="stack">${timelineHtml}</div>
        </section>
        <section class="card panel">
          <div class="panel-head">
            <h3>Recent conversations</h3>
            <span class="panel-note">${esc(counts.conversations)} total</span>
          </div>
          <div class="stack">${conversationsHtml}</div>
        </section>
      </div>

      <section class="card">
        <dl class="snapshot-facts">
          ${fact('Snapshot created', fmtDateTime(meta.created_at))}
          ${fact('Device', deviceLabel(meta.device || data.device))}
          ${fact('Schema version', schema)}
          ${fact('Payload size', fmtBytes(meta.size_bytes))}
          ${fact('Exported at', fmtDateTime(data.exported_at))}
          ${fact('Checksum', nonEmpty(meta.checksum, '—'), true)}
        </dl>
      </section>
    `;
  }

  function fact(label, value, mono = false) {
    return `<div class="fact"><dt>${esc(label)}</dt><dd class="${mono ? 'mono' : ''}" title="${esc(value)}">${esc(value)}</dd></div>`;
  }

  function toolbar(view, placeholder, filterOptions) {
    return `<div class="toolbar">
      <div class="search-box">
        ${ICONS.search}
        <input type="search" data-search="${view}" value="${esc(state.search[view] || '')}" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" spellcheck="false" />
      </div>
      ${filterOptions ? `<select data-filter="${view}" aria-label="Filter ${view}">
        ${filterOptions.map(([value, label]) => `<option value="${value}" ${state.filters[view] === value ? 'selected' : ''}>${esc(label)}</option>`).join('')}
      </select>` : ''}
    </div>`;
  }

  function filteredEmpty(title, copy) {
    return `<div class="card empty">
      <div class="empty-mark">${ICONS.check}</div>
      <h3>${esc(title)}</h3>
      <p>${esc(copy)}</p>
    </div>`;
  }

  function viewRecordings() {
    if (!state.current) {
      return noSnapshotState('No call recordings to show', 'Sync a snapshot from your phone to view call details.');
    }
    const recordings = arr(payload().conversations)
      .filter((item) => ['recording', 'audio_upload', 'call'].includes(item?.source))
      .sort((a, b) => (parseDate(b.started_at)?.getTime() || 0) - (parseDate(a.started_at)?.getTime() || 0));
    if (!recordings.length) return filteredEmpty('No recordings in this snapshot', 'Record or import a call on your phone and sync again.');
    const filtered = recordings.filter((item) => matchesSearch([
      item.title, item.caller_name, item.caller_phone, item.summary, ...arr(item.participants)
    ].join(' ').toLowerCase(), state.search.recordings));
    const search = toolbar('recordings', 'Search titles, callers, or summaries…');
    const selected = filtered.find((item) => str(item.id) === state.recordingId) || filtered[0];
    if (!selected) return search + filteredEmpty('No matching recordings', 'Try another name, number, or phrase.');

    const list = filtered.map((item) => `
      <li><button type="button" class="recording-choice" data-action="recording" data-id="${esc(str(item.id))}"
          aria-pressed="${item === selected}">
        <strong>${esc(nonEmpty(item.title, 'Untitled recording'))}</strong>
        <span>${esc(fmtDateTime(item.started_at))} · ${esc(sourceLabel(item.source))}</span>
      </button></li>`).join('');
    const transcript = arr(selected.transcript).filter((message) => typeof message?.text === 'string');
    const contact = [selected.caller_name, selected.caller_phone].filter(Boolean).join(' · ');
    return `
      ${search}
      <div class="recordings-grid">
        <ul class="card recording-list" aria-label="Synced recordings">${list}</ul>
        <article class="card recording-detail" aria-labelledby="recording-title">
          <h3 id="recording-title">${esc(nonEmpty(selected.title, 'Untitled recording'))}</h3>
          <div class="meta-row">
            ${metaItem('clock', [fmtDateTime(selected.started_at), fmtDuration(selected.duration_sec)].filter(Boolean).join(' · '))}
            ${contact ? metaItem('user', contact) : ''}
          </div>
          ${arr(selected.participants).length ? `<p>${esc(arr(selected.participants).join(' · '))}</p>` : ''}
          ${selected.summary ? `<h4>Summary</h4><p class="recording-copy">${esc(selected.summary)}</p>` : ''}
          <h4>Transcript</h4>
          ${transcript.length ? `<ol class="recording-transcript">${transcript.map((message) => `
            <li><strong>${esc(nonEmpty(message.speaker, 'Speaker'))}</strong><p class="recording-copy">${esc(message.text)}</p></li>`
          ).join('')}</ol>` : '<p class="muted">No transcript in this snapshot.</p>'}
        </article>
      </div>`;
  }

  function viewTasks() {
    if (!state.current) return noSnapshotState('No tasks to show', 'Tasks appear here after your phone syncs a snapshot.');
    const tasks = arr(payload().tasks);
    const query = state.search.tasks;
    const filter = state.filters.tasks;
    const filtered = tasks
      .filter((task) => {
        if (!matchesSearch(taskHaystack(task), query)) return false;
        if (filter === 'open') return !taskDone(task);
        if (filter === 'done') return taskDone(task);
        return true;
      })
      .slice()
      .sort((a, b) => {
        const doneDiff = Number(taskDone(a)) - Number(taskDone(b));
        if (doneDiff !== 0) return doneDiff;
        const left = parseDate(a.due_at)?.getTime() || Number.MAX_SAFE_INTEGER;
        const right = parseDate(b.due_at)?.getTime() || Number.MAX_SAFE_INTEGER;
        return left - right;
      });

    const rows = filtered.map((task) => {
      const done = taskDone(task);
      const conversation = conversationLookup().get(str(task.conversation_id));
      return `<article class="row-card">
        <span class="status-mark ${done ? 'is-done' : ''}" aria-hidden="true"></span>
        <div class="row-main">
          <div class="row-title">
            <h3>${esc(nonEmpty(task.title, 'Untitled task'))}</h3>
            ${priorityBadge(task.priority)}
            ${statusBadge(task.status, done)}
          </div>
          ${task.detail ? `<p class="row-detail">${esc(task.detail)}</p>` : ''}
          <div class="meta-row">
            ${metaItem('calendar', task.due_at ? `Due ${fmtDateTime(task.due_at)}` : 'No due date', !done && task.due_at && isPast(task.due_at) ? 'is-late' : '')}
            ${conversation ? metaItem('message', `From: ${conversation.title || 'Conversation'}`) : ''}
            ${done ? '<span class="badge badge-done">Completed</span>' : ''}
          </div>
        </div>
      </article>`;
    }).join('');

    return `
      <div class="toolbar-row">${toolbar('tasks', 'Search tasks…', [['all', 'All tasks'], ['open', 'Open'], ['done', 'Done']])}</div>
      <div class="toolbar-note">${esc(countLabel(filtered.length, 'task'))} shown · read-only</div>
      ${tasks.length === 0
        ? `<div class="card empty"><div class="empty-mark">${ICONS.tasks}</div><h3>No tasks in this snapshot</h3><p>Approved tasks from your phone will show up here.</p></div>`
        : filtered.length === 0
          ? filteredEmpty('No matching tasks', 'Try a different search or filter.')
          : `<section class="card list-panel">${rows}</section>`}
    `;
  }

  function viewMeetings() {
    if (!state.current) return noSnapshotState('No meetings to show', 'Meetings appear here after your phone syncs a snapshot.');
    const meetings = arr(payload().meetings);
    const query = state.search.meetings;
    const filter = state.filters.meetings;
    const filtered = meetings
      .filter((meeting) => {
        const hay = [meeting.title, meeting.detail, meeting.location, arr(meeting.participants).join(' '), meeting.status].join(' ').toLowerCase();
        if (!matchesSearch(hay, query)) return false;
        if (filter === 'upcoming') return meetingUpcoming(meeting);
        if (filter === 'past') return !meetingUpcoming(meeting);
        return true;
      })
      .slice()
      .sort((a, b) => (parseDate(a.starts_at)?.getTime() || 0) - (parseDate(b.starts_at)?.getTime() || 0));

    const rows = filtered.map((meeting) => {
      const start = parseDate(meeting.starts_at);
      const month = start ? new Intl.DateTimeFormat(undefined, { month: 'short' }).format(start) : '—';
      const day = start ? new Intl.DateTimeFormat(undefined, { day: 'numeric' }).format(start) : '—';
      return `<article class="row-card">
        <div class="date-tile" aria-hidden="true"><span>${esc(month)}</span><strong>${esc(day)}</strong></div>
        <div class="meeting-main">
          <div class="row-title">
            <h3>${esc(nonEmpty(meeting.title, 'Untitled meeting'))}</h3>
            ${statusBadge(meeting.status, false)}
          </div>
          ${meeting.detail ? `<p class="row-detail">${esc(meeting.detail)}</p>` : ''}
          <div class="meta-row">
            ${metaItem('clock', fmtRange(meeting.starts_at, meeting.ends_at))}
            ${meeting.location ? metaItem('pin', meeting.location) : ''}
            ${metaItem('calendar', meetingUpcoming(meeting) ? fmtRelative(meeting.starts_at) : fmtWeekday(meeting.starts_at))}
          </div>
          ${arr(meeting.participants).length ? `<p class="participants">${esc(arr(meeting.participants).join(' · '))}</p>` : ''}
        </div>
      </article>`;
    }).join('');

    return `
      ${toolbar('meetings', 'Search meetings…', [['all', 'All meetings'], ['upcoming', 'Upcoming'], ['past', 'Past']])}
      <div class="toolbar-note">${esc(countLabel(filtered.length, 'meeting'))} shown · read-only</div>
      ${meetings.length === 0
        ? `<div class="card empty"><div class="empty-mark">${ICONS.meetings}</div><h3>No meetings in this snapshot</h3><p>Meetings approved on your phone will appear here.</p></div>`
        : filtered.length === 0
          ? filteredEmpty('No matching meetings', 'Try a different search or filter.')
          : `<section class="card list-panel">${rows}</section>`}
    `;
  }

  function viewReminders() {
    if (!state.current) return noSnapshotState('No reminders to show', 'Reminders appear here after your phone syncs a snapshot.');
    const reminders = arr(payload().reminders);
    const query = state.search.reminders;
    const filter = state.filters.reminders;
    const filtered = reminders
      .filter((reminder) => {
        const hay = [reminder.title, reminder.detail, reminder.status].join(' ').toLowerCase();
        if (!matchesSearch(hay, query)) return false;
        if (filter === 'open') return !reminderDone(reminder);
        if (filter === 'done') return reminderDone(reminder);
        return true;
      })
      .slice()
      .sort((a, b) => {
        const doneDiff = Number(reminderDone(a)) - Number(reminderDone(b));
        if (doneDiff !== 0) return doneDiff;
        return (parseDate(a.due_at)?.getTime() || Number.MAX_SAFE_INTEGER) - (parseDate(b.due_at)?.getTime() || Number.MAX_SAFE_INTEGER);
      });

    const rows = filtered.map((reminder) => {
      const done = reminderDone(reminder);
      return `<article class="row-card">
        <span class="status-mark ${done ? 'is-done' : ''}" aria-hidden="true"></span>
        <div class="row-main">
          <div class="row-title"><h3>${esc(nonEmpty(reminder.title, 'Untitled reminder'))}</h3>${done ? '<span class="badge badge-done">Done</span>' : ''}</div>
          ${reminder.detail ? `<p class="row-detail">${esc(reminder.detail)}</p>` : ''}
          <div class="meta-row">
            ${metaItem('clock', reminder.due_at ? `Due ${fmtDateTime(reminder.due_at)}` : 'No due time', !done && reminder.due_at && isPast(reminder.due_at) ? 'is-late' : '')}
            ${conversationMeta(reminder.conversation_id)}
          </div>
        </div>
      </article>`;
    }).join('');

    return `
      ${toolbar('reminders', 'Search reminders…', [['all', 'All reminders'], ['open', 'Open'], ['done', 'Done']])}
      <div class="toolbar-note">${esc(countLabel(filtered.length, 'reminder'))} shown · read-only</div>
      ${reminders.length === 0
        ? `<div class="card empty"><div class="empty-mark">${ICONS.reminders}</div><h3>No reminders in this snapshot</h3><p>Anything you asked Avocado to remind you about shows up here.</p></div>`
        : filtered.length === 0
          ? filteredEmpty('No matching reminders', 'Try a different search or filter.')
          : `<section class="card list-panel">${rows}</section>`}
    `;
  }

  function viewFollowups() {
    if (!state.current) return noSnapshotState('No follow-ups to show', 'Follow-ups appear here after your phone syncs a snapshot.');
    const followups = arr(payload().followups);
    const query = state.search.followups;
    const filter = state.filters.followups;
    const filtered = followups
      .filter((followup) => {
        const contact = contactName(followup.contact_id);
        const hay = [followup.title, followup.detail, followup.status, contact].join(' ').toLowerCase();
        if (!matchesSearch(hay, query)) return false;
        if (filter === 'open') return !reminderDone(followup);
        if (filter === 'done') return reminderDone(followup);
        return true;
      })
      .slice()
      .sort((a, b) => {
        const doneDiff = Number(reminderDone(a)) - Number(reminderDone(b));
        if (doneDiff !== 0) return doneDiff;
        return (parseDate(a.due_at)?.getTime() || Number.MAX_SAFE_INTEGER) - (parseDate(b.due_at)?.getTime() || Number.MAX_SAFE_INTEGER);
      });

    const rows = filtered.map((followup) => {
      const done = reminderDone(followup);
      const contact = contactName(followup.contact_id);
      return `<article class="row-card">
        <span class="status-mark ${done ? 'is-done' : ''}" aria-hidden="true"></span>
        <div class="row-main">
          <div class="row-title">
            <h3>${esc(nonEmpty(followup.title, 'Untitled follow-up'))}</h3>
            ${contact ? `<span class="chip">${esc(contact)}</span>` : ''}
            ${done ? '<span class="badge badge-done">Done</span>' : ''}
          </div>
          ${followup.detail ? `<p class="row-detail">${esc(followup.detail)}</p>` : ''}
          <div class="meta-row">
            ${metaItem('clock', followup.due_at ? `Due ${fmtDateTime(followup.due_at)}` : 'No due time', !done && followup.due_at && isPast(followup.due_at) ? 'is-late' : '')}
            ${conversationMeta(followup.conversation_id)}
          </div>
        </div>
      </article>`;
    }).join('');

    return `
      ${toolbar('followups', 'Search follow-ups…', [['all', 'All follow-ups'], ['open', 'Open'], ['done', 'Done']])}
      <div class="toolbar-note">${esc(countLabel(filtered.length, 'follow-up'))} shown · read-only</div>
      ${followups.length === 0
        ? `<div class="card empty"><div class="empty-mark">${ICONS.followups}</div><h3>No follow-ups in this snapshot</h3><p>Promises that need a nudge later will appear here.</p></div>`
        : filtered.length === 0
          ? filteredEmpty('No matching follow-ups', 'Try a different search or filter.')
          : `<section class="card list-panel">${rows}</section>`}
    `;
  }

  function viewPeople() {
    if (!state.current) return noSnapshotState('No people to show', 'People appear here after your phone syncs a snapshot.');
    const contacts = arr(payload().contacts);
    const query = state.search.people;
    const filtered = contacts
      .filter((contact) => matchesSearch([contact.name, contact.phone, contact.email, contact.company, contact.notes].join(' ').toLowerCase(), query))
      .slice()
      .sort((a, b) => (parseDate(b.last_contact_at)?.getTime() || 0) - (parseDate(a.last_contact_at)?.getTime() || 0));

    const cards = filtered.map((contact) => {
      const accent = accentFor(contact.id || contact.name);
      return `<article class="card person-card">
        <div class="person-head">
          <div class="avatar accent-${accent}" aria-hidden="true">${esc(initials(contact.name))}</div>
          <div>
            <h3>${esc(nonEmpty(contact.name, 'Unnamed contact'))}</h3>
            <p>${esc(nonEmpty(contact.company, 'No company saved'))}</p>
          </div>
        </div>
        <div class="person-facts">
          ${contact.phone ? `<div>${esc(contact.phone)}</div>` : ''}
          ${contact.email ? `<div>${esc(contact.email)}</div>` : ''}
          ${!contact.phone && !contact.email ? '<div>No contact details saved</div>' : ''}
        </div>
        ${contact.notes ? `<p class="person-note">${esc(contact.notes)}</p>` : ''}
        <div class="person-foot">
          <span>${contact.last_contact_at ? `Last contact ${esc(fmtRelative(contact.last_contact_at))}` : 'No contact recorded'}</span>
          <span class="badge">Read-only</span>
        </div>
      </article>`;
    }).join('');

    return `
      ${toolbar('people', 'Search people…', null)}
      <div class="toolbar-note">${esc(countLabel(filtered.length, 'person', 'people'))} in this snapshot</div>
      ${contacts.length === 0
        ? `<div class="card empty"><div class="empty-mark">${ICONS.people}</div><h3>No people in this snapshot</h3><p>Contacts from your conversations will gather here.</p></div>`
        : filtered.length === 0
          ? filteredEmpty('No matching people', 'Try a different name, company, phone, or email.')
          : `<div class="people-grid">${cards}</div>`}
    `;
  }

  function viewSnapshots() {
    if (!state.snapshots.length) {
      return noSnapshotState('No snapshot history yet', 'Snapshots you push from your phone are kept here, newest first.');
    }

    const rows = state.snapshots.map((snapshot, index) => {
      const id = String(snapshot.id);
      const isCurrent = state.current && String(state.current.id) === id;
      return `<article class="snapshot-row ${isCurrent ? 'is-current' : ''}">
        <div class="snap-when">
          <strong>${esc(fmtDate(snapshot.created_at))}</strong>
          <span>${esc(fmtTime(snapshot.created_at))} · ${esc(fmtRelative(snapshot.created_at))}</span>
        </div>
        <div class="snap-main">
          <div class="snap-device">
            ${esc(deviceLabel(snapshot.device))}
            ${index === 0 ? '<span class="chip chip-gold">Latest</span>' : ''}
            ${isCurrent ? '<span class="chip">Viewing</span>' : ''}
          </div>
          <div class="snap-facts">
            <span>${esc(fmtBytes(snapshot.size_bytes))}</span>
            <span>Schema ${esc(nonEmpty(snapshot.schema_version, '—'))}</span>
            <span class="checksum" title="${esc(nonEmpty(snapshot.checksum, ''))}">${esc(nonEmpty(snapshot.checksum, 'no checksum'))}</span>
          </div>
        </div>
        <div class="snap-actions">
          <button type="button" class="btn btn-compact" data-action="inspect" data-id="${esc(id)}">Inspect</button>
          <button type="button" class="btn btn-compact btn-danger" data-action="delete-snapshot" data-id="${esc(id)}">Delete</button>
        </div>
      </article>`;
    }).join('');

    return `
      <div class="card panel panel-tight">
        <div class="panel-head panel-head-tight">
          <h3>Sync history</h3>
          <span class="panel-note">${esc(countLabel(state.snapshots.length, 'snapshot'))} kept by the server</span>
        </div>
        <p class="muted small-note">Snapshots are immutable. Deleting one removes it from the server only — the phone and its local data are untouched.</p>
      </div>
      <section class="card list-panel">${rows}</section>
    `;
  }

  /* ------------------------------- Changes -------------------------- */

  function ensureChangeDefaults() {
    const ids = state.snapshots.map((snapshot) => String(snapshot.id));
    if (!ids.length) {
      state.changes.to = '';
      state.changes.from = '';
      return;
    }
    if (!ids.includes(String(state.changes.to))) state.changes.to = ids[0];
    if (!ids.includes(String(state.changes.from)) || String(state.changes.from) === String(state.changes.to)) {
      state.changes.from = ids.find((id) => id !== String(state.changes.to)) || '';
    }
  }

  function snapshotLabel(id) {
    const snapshot = state.snapshots.find((item) => String(item.id) === String(id));
    if (!snapshot) return 'Snapshot';
    return `${fmtDateTime(snapshot.created_at)}${snapshot.device ? ` · ${deviceLabel(snapshot.device)}` : ''}`;
  }

  function groupKey(path) {
    let value = str(path).replace(/^\//, '');
    if (value.startsWith('payload.')) value = value.slice('payload.'.length);
    const match = value.split(/[./[]/).filter(Boolean)[0] || 'snapshot';
    return match;
  }

  function groupLabel(key) {
    const map = {
      tasks: 'Tasks',
      meetings: 'Meetings',
      reminders: 'Reminders',
      followups: 'Follow-ups',
      follow_ups: 'Follow-ups',
      contacts: 'People',
      conversations: 'Conversations',
      suggestions: 'Suggestions',
      assistant_messages: 'Assistant messages',
      user: 'Profile',
      settings: 'Settings',
      counts: 'Counts',
      schema_version: 'Snapshot',
      exported_at: 'Snapshot'
    };
    return map[key] || titleCase(key.replace(/_/g, ' '));
  }

  function humanizePath(path) {
    let value = str(path).replace(/^\//, '');
    if (value.startsWith('payload.')) value = value.slice('payload.'.length);
    return value
      .replace(/\[(\d+)\]/g, ' #$1')
      .split(/[./]+/)
      .filter(Boolean)
      .map((segment) => (/^#\d+$/.test(segment) ? segment : titleCase(segment.replace(/_/g, ' '))))
      .join(' › ') || 'Snapshot value';
  }

  function diffValue(value) {
    if (value === undefined) return 'not set';
    if (value === null) return 'null';
    if (typeof value === 'string') return value || '(empty)';
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    if (Array.isArray(value)) return `${value.length} item${value.length === 1 ? '' : 's'}`;
    try {
      const text = JSON.stringify(value);
      return text.length > 140 ? `${text.slice(0, 137)}…` : text;
    } catch {
      return 'object';
    }
  }

  function changeRow(change) {
    const kind = str(change.kind).toLowerCase() || 'changed';
    const kindClass = kind === 'added' ? 'kind-added' : kind === 'removed' ? 'kind-removed' : 'kind-changed';
    const before = diffValue(change.before);
    const after = diffValue(change.after);
    let values = '';
    if (kind === 'added') {
      values = `<code class="val-after">${esc(after)}</code>`;
    } else if (kind === 'removed') {
      values = `<code class="val-before">${esc(before)}</code>`;
    } else {
      values = `<code class="val-before">${esc(before)}</code><span aria-hidden="true">→</span><code class="val-after">${esc(after)}</code>`;
    }
    return `<div class="change-row">
      <span class="kind ${kindClass}">${esc(kind)}</span>
      <div>
        <div class="change-path">${esc(humanizePath(change.path))}</div>
        <div class="change-values">${values}</div>
      </div>
    </div>`;
  }

  function viewChanges() {
    if (state.snapshots.length < 2) {
      return `<div class="card empty">
        <div class="empty-mark">${ICONS.changes}</div>
        <h3>Two snapshots are needed</h3>
        <p>Changes compares a snapshot with an earlier one. Sync from your phone at least twice, then come back.</p>
      </div>`;
    }

    ensureChangeDefaults();
    const toOptions = state.snapshots.map((snapshot) => {
      const id = String(snapshot.id);
      return `<option value="${esc(id)}" ${String(state.changes.to) === id ? 'selected' : ''}>${esc(snapshotLabel(id))}</option>`;
    }).join('');
    const fromOptions = state.snapshots.map((snapshot) => {
      const id = String(snapshot.id);
      return `<option value="${esc(id)}" ${String(state.changes.from) === id ? 'selected' : ''}>${esc(snapshotLabel(id))}</option>`;
    }).join('');

    let content = '';
    if (state.changes.loading) {
      content = `<div class="card"><div class="change-loading"><span class="dot"></span> Comparing snapshots…</div><div class="loading-line"></div></div>`;
    } else if (state.changes.error) {
      content = `<div class="card error-panel">
        <h3>Could not compare</h3>
        <p>${esc(state.changes.error)}</p>
        <button type="button" class="btn btn-primary" data-action="compare">Try again</button>
      </div>`;
    } else if (state.changes.data) {
      const changes = arr(state.changes.data.changes);
      const groups = new Map();
      for (const change of changes) {
        if (!change) continue;
        const key = groupKey(change.path);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(change);
      }
      const counts = {
        added: changes.filter((change) => str(change.kind).toLowerCase() === 'added').length,
        removed: changes.filter((change) => str(change.kind).toLowerCase() === 'removed').length,
        changed: changes.filter((change) => !['added', 'removed'].includes(str(change.kind).toLowerCase())).length
      };

      if (!changes.length) {
        content = `<div class="card empty">
          <div class="empty-mark">${ICONS.check}</div>
          <h3>No differences</h3>
          <p>These two snapshots contain the same data.</p>
        </div>`;
      } else {
        const summary = `<div class="change-summary">
          <span class="chip">${esc(countLabel(changes.length, 'change'))}</span>
          ${counts.added ? `<span class="chip chip-gold">${esc(counts.added)} added</span>` : ''}
          ${counts.removed ? `<span class="chip chip-clay">${esc(counts.removed)} removed</span>` : ''}
          ${counts.changed ? `<span class="chip chip-quiet">${esc(counts.changed)} changed</span>` : ''}
        </div>`;

        const groupCards = Array.from(groups.entries()).map(([key, groupChanges]) => `<section class="card change-group">
          <div class="change-group-head">
            <h3>${esc(groupLabel(key))}</h3>
            <span>${esc(countLabel(groupChanges.length, 'change'))}</span>
          </div>
          ${groupChanges.map(changeRow).join('')}
        </section>`).join('');

        content = `${summary}${groupCards}`;
      }
    } else {
      content = `<div class="card empty">
        <div class="empty-mark">${ICONS.changes}</div>
        <h3>Ready to compare</h3>
        <p>Choose an older snapshot and a newer one, then press Compare.</p>
      </div>`;
    }

    return `
      <section class="card panel changes-picker">
        <div class="panel-head">
          <h3>Compare snapshots</h3>
          <span class="panel-note">Older → newer</span>
        </div>
        <div class="change-controls">
          <div class="change-control">
            <label for="change-from">Compare from</label>
            <select id="change-from" data-change="from">${fromOptions}</select>
          </div>
          <span class="change-arrow" aria-hidden="true">→</span>
          <div class="change-control">
            <label for="change-to">Compare to</label>
            <select id="change-to" data-change="to">${toOptions}</select>
          </div>
          <button type="button" class="btn btn-primary" data-action="compare" ${state.changes.loading ? 'disabled' : ''}>Compare</button>
        </div>
        <p class="muted small-note">Paths are shown in plain language. Added values are green, removed values are struck through.</p>
      </section>
      ${content}
    `;
  }

  /* ------------------------------- Settings ------------------------- */

  function localSyncHint() {
    const bridge = state.config?.localSync;
    if (!bridge || state.config.serverUrl !== bridge.desktopUrl) {
      return 'Use the same sync server on both devices.';
    }
    if (bridge.error) return bridge.error;
    if (!bridge.phoneUrls.length) return 'Connect this PC to the same Wi-Fi as your phone to see its sync address.';
    return 'On your phone, open Sync and enter one of these addresses: ' + bridge.phoneUrls.join(' or ');
  }

  function viewSettings() {
    const me = obj(state.me);
    const name = nonEmpty(me.display_name, str(me.email).split('@')[0] || 'Your account');
    const encryptionAvailable = state.config ? state.config.encryptionAvailable : false;
    const serverUrl = state.config ? state.config.serverUrl : '';

    return `
      <div class="settings-grid">
        <section class="card settings-card">
          <h3>Account</h3>
          <p>Signed in to the same Avocado account as your phone.</p>
          <div class="account-line">
            <div class="avatar accent-${accentFor(me.email || name)}" aria-hidden="true">${esc(initials(name))}</div>
            <div>
              <strong>${esc(name)}</strong>
              <span>${esc(nonEmpty(me.email, 'No email on file'))}</span>
            </div>
          </div>
          <div class="readonly-note">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2"></rect><path d="M8 10V7a4 4 0 0 1 8 0v3"></path></svg>
            <span>This desktop app is a read-only viewer. Change tasks, meetings, and reminders on your phone.</span>
          </div>
        </section>

        <section class="card settings-card">
          <h3>Server</h3>
          <p>The Avocado backend that receives your phone's snapshots. Changing it signs you out.</p>
          <form id="settings-server-form" novalidate>
            <div class="field">
              <label for="settings-server-url">Server URL</label>
              <input id="settings-server-url" type="url" inputmode="url" value="${esc(serverUrl)}" spellcheck="false" required />
              <p class="field-hint">${esc(localSyncHint())}</p>
            </div>
            <p id="settings-server-error" class="form-error hidden" role="alert"></p>
            <button type="button" class="btn btn-ghost" data-action="use-local-sync">Use local sync</button>
            <button type="submit" class="btn btn-primary">Save server URL</button>
          </form>
        </section>

        <section class="card settings-card">
          <h3>Notifications</h3>
          <p>Show a Windows notification when a reminder, follow-up, or meeting from your phone is due. The viewer checks for new snapshots while it is open.</p>
          <label class="settings-check">
            <input id="settings-notifications" type="checkbox" ${state.config && state.config.notificationsEnabled !== false ? 'checked' : ''} />
            <span>Desktop notifications</span>
          </label>
          <p class="field-hint">Turning this off does not change reminders on your phone.</p>
        </section>

        <section class="card settings-card">
          <h3>Change password</h3>
          <p>Changing your password signs out every device, including this one. Sign back in afterwards.</p>
          <form id="password-form" novalidate>
            <div class="field">
              <label for="current-password">Current password</label>
              <input id="current-password" type="password" autocomplete="current-password" required />
            </div>
            <div class="field">
              <label for="new-password">New password</label>
              <input id="new-password" type="password" autocomplete="new-password" minlength="8" required />
            </div>
            <div class="field">
              <label for="confirm-password">Confirm new password</label>
              <input id="confirm-password" type="password" autocomplete="new-password" minlength="8" required />
            </div>
            <p id="password-error" class="form-error hidden" role="alert"></p>
            <button type="submit" class="btn btn-primary">Update password</button>
          </form>
        </section>

        <section class="card settings-card danger-zone">
          <h3>Session</h3>
          <p>Sign out of this desktop app. To revoke access on every device, change your password.</p>
          <button type="button" class="btn btn-danger" data-action="signout-all">Sign out all devices</button>
        </section>

        <section class="card settings-card">
          <h3>About</h3>
          <p>Read-only by design. No editing, no LLM, no speech-to-text.</p>
          <ul class="about-list">
            <li><span>App version</span><strong>${esc(state.version || '1.0.0')}</strong></li>
            <li><span>Server</span><strong class="about-server" title="${esc(serverUrl)}">${esc(serverUrl)}</strong></li>
            <li><span>Token storage</span><strong>${encryptionAvailable ? 'OS keystore' : 'Memory only'}</strong></li>
            <li><span>Renderer access</span><strong>No network · no Node</strong></li>
            <li><span>Snapshot access</span><strong>Read-only</strong></li>
          </ul>
        </section>
      </div>
    `;
  }

  /* ------------------------------------------------------------------ */
  /* Toast / modal                                                       */
  /* ------------------------------------------------------------------ */

  let toastTimer = null;

  function toast(message, type = 'success') {
    const element = $('#toast');
    if (!element) return;
    element.textContent = str(message);
    element.classList.remove('hidden');
    element.classList.toggle('is-error', type === 'error');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => element.classList.add('hidden'), type === 'error' ? 6500 : 4200);
  }

  function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false }) {
    return new Promise((resolve) => {
      const root = $('#modal-root');
      root.innerHTML = `<div class="modal-backdrop" data-role="backdrop">
        <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
          <h3 id="modal-title">${esc(title)}</h3>
          <p>${esc(message)}</p>
          <div class="modal-actions">
            <button type="button" class="btn" data-modal="cancel">Cancel</button>
            <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-modal="confirm">${esc(confirmLabel)}</button>
          </div>
        </div>
      </div>`;

      const backdrop = $('[data-role="backdrop"]', root);
      const finish = (value) => {
        document.removeEventListener('keydown', onKey);
        root.removeEventListener('click', onClick);
        root.innerHTML = '';
        resolve(value);
      };
      const onClick = (event) => {
        if (event.target === backdrop) {
          finish(false);
          return;
        }
        const button = event.target.closest('[data-modal]');
        if (button) finish(button.dataset.modal === 'confirm');
      };
      const onKey = (event) => {
        if (event.key === 'Escape') finish(false);
      };

      root.addEventListener('click', onClick);
      document.addEventListener('keydown', onKey);
      const confirmButton = $('[data-modal="confirm"]', root);
      if (confirmButton) confirmButton.focus();
    });
  }

  /* ------------------------------------------------------------------ */
  /* Auth and data flow                                                  */
  /* ------------------------------------------------------------------ */

  function setAuthMode(mode) {
    state.authMode = mode === 'register' ? 'register' : 'login';
    const register = state.authMode === 'register';
    const loginTab = $('#tab-login');
    const registerTab = $('#tab-register');
    loginTab.classList.toggle('is-active', !register);
    registerTab.classList.toggle('is-active', register);
    loginTab.setAttribute('aria-selected', String(!register));
    registerTab.setAttribute('aria-selected', String(register));
    $('#display-name-field').classList.toggle('hidden', !register);
    $('#auth-title').textContent = register ? 'Create your account' : 'Welcome back';
    $('#auth-subtitle').textContent = register
      ? 'Use the same backend as your phone. You can also create the account on the phone.'
      : 'Sign in to see snapshots from your phone.';
    $('#auth-password').setAttribute('autocomplete', register ? 'new-password' : 'current-password');
    const submitLabel = $('#auth-submit .btn-label');
    if (submitLabel) submitLabel.textContent = register ? 'Create account' : 'Sign in';
    setAuthError('');
  }

  function setAuthError(message) {
    const element = $('#auth-error');
    if (!element) return;
    element.textContent = str(message);
    element.classList.toggle('hidden', !message);
  }

  function setAuthNotice(message) {
    const element = $('#auth-notice');
    if (!element) return;
    element.textContent = str(message);
    element.classList.toggle('hidden', !message);
  }

  function applyConfigToForms() {
    if (!state.config) return;
    const serverUrl = state.config.serverUrl;
    const authServer = $('#auth-server-url');
    if (authServer) authServer.value = serverUrl;
    const settingsServer = $('#settings-server-url');
    if (settingsServer) settingsServer.value = serverUrl;
    const notifications = $('#settings-notifications');
    if (notifications) notifications.checked = state.config.notificationsEnabled !== false;
    const hint = $('#server-hint');
    if (hint) hint.textContent = localSyncHint();
  }

  function showAuth(notice = '') {
    state.me = null;
    state.current = null;
    state.snapshots = [];
    state.viewingId = null;
    state.loadingInitial = false;
    state.loadError = '';
    state.view = 'overview';
    state.changes = { from: '', to: '', data: null, loading: false, error: '', loadedKey: '' };
    $('#boot-screen').classList.add('hidden');
    $('#app-shell').classList.add('hidden');
    $('#auth-screen').classList.remove('hidden');
    const password = $('#auth-password');
    if (password) password.value = '';
    setAuthMode(state.authMode);
    setAuthError('');
    setAuthNotice(notice);
    applyConfigToForms();
    window.setTimeout(() => {
      const email = $('#auth-email');
      if (email && !email.value) email.focus();
    }, 30);
  }

  async function handleNotificationsToggle(enabled) {
    try {
      state.config = await api.setNotificationsEnabled(enabled);
      render();
      toast(enabled ? 'Desktop notifications are on.' : 'Desktop notifications are off.');
    } catch (error) {
      toast(error.message || 'Could not update notifications.', 'error');
      const checkbox = $('#settings-notifications');
      if (checkbox) checkbox.checked = !enabled;
    }
  }

  function sessionExpired(error) {
    const message = str(error && error.message);
    if (/session expired|sign in again|not authenticated|invalid refresh|refresh token/i.test(message)) {
      showAuth('Your session ended. Sign in again to refresh your snapshots.');
      return true;
    }
    return false;
  }

  async function enterApp() {
    $('#boot-screen').classList.add('hidden');
    $('#auth-screen').classList.add('hidden');
    $('#app-shell').classList.remove('hidden');
    state.view = 'overview';
    state.loadingInitial = true;
    render();
    await refreshData({ silent: true, initial: true });
  }

  function setRefreshing(value) {
    state.refreshing = Boolean(value);
    renderChrome();
  }

  async function refreshData({ silent = false, initial = false } = {}) {
    if (!state.me) return;
    if (!silent) setRefreshing(true);
    state.loadError = '';
    try {
      const snapshots = await api.listSnapshots();
      state.snapshots = sortSnapshots(snapshots);
      if (state.viewingId && !state.snapshots.some((snapshot) => String(snapshot.id) === String(state.viewingId))) {
        state.viewingId = null;
      }
      if (state.viewingId) {
        state.current = await api.getSnapshot(state.viewingId);
      } else {
        state.current = await api.getLatest();
      }
      state.loadingInitial = false;
      state.changes.data = null;
      state.changes.error = '';
      state.changes.loadedKey = '';
      if (state.snapshots.length >= 2) {
        ensureChangeDefaults();
      } else {
        state.changes.from = '';
        state.changes.to = '';
      }
      populateSnapshotSelect();
      if (!silent && !initial) toast('Snapshots refreshed.');
    } catch (error) {
      state.loadingInitial = false;
      if (sessionExpired(error)) return;
      if (!state.current) state.loadError = error.message || 'Could not load snapshots.';
      if (!silent) toast(error.message || 'Could not refresh snapshots.', 'error');
    } finally {
      setRefreshing(false);
      render();
      if (state.view === 'changes') maybeLoadChanges();
    }
  }

  async function loadViewingSnapshot() {
    if (!state.me) return;
    try {
      state.current = state.viewingId
        ? await api.getSnapshot(state.viewingId)
        : await api.getLatest();
      state.loadError = '';
    } catch (error) {
      if (sessionExpired(error)) return;
      toast(error.message || 'Could not load that snapshot.', 'error');
      if (error.message && /not found/i.test(error.message)) {
        state.viewingId = null;
        state.current = null;
      }
    }
    populateSnapshotSelect();
    render();
  }

  function maybeLoadChanges() {
    if (state.view !== 'changes') return;
    if (state.snapshots.length < 2) return;
    ensureChangeDefaults();
    if (state.changes.loading || !state.changes.from || !state.changes.to) return;
    const key = `${state.changes.from}:${state.changes.to}`;
    if (state.changes.data && state.changes.loadedKey === key) return;
    if (state.changes.loadedKey === key && state.changes.error) return;
    loadChanges();
  }

  async function loadChanges() {
    ensureChangeDefaults();
    const from = String(state.changes.from);
    const to = String(state.changes.to);
    if (!from || !to) {
      state.changes.error = 'Choose two snapshots to compare.';
      renderBody();
      return;
    }
    if (from === to) {
      state.changes.error = 'Choose two different snapshots.';
      state.changes.data = null;
      renderBody();
      return;
    }
    state.changes.loading = true;
    state.changes.error = '';
    renderBody();
    try {
      const data = await api.getDiff(to, from);
      state.changes.data = data;
      state.changes.loadedKey = `${from}:${to}`;
    } catch (error) {
      if (sessionExpired(error)) return;
      state.changes.data = null;
      state.changes.error = error.message || 'Could not compare these snapshots.';
    } finally {
      state.changes.loading = false;
      renderBody();
    }
  }

  async function switchView(view) {
    if (!VIEW_TITLES[view]) return;
    state.view = view;
    render();
    const root = $('#view-root');
    if (root) root.scrollTop = 0;
    if (view === 'changes') maybeLoadChanges();
  }

  async function signOut({ ask = true, notice = 'Signed out.' } = {}) {
    if (ask) {
      const confirmed = await confirmDialog({
        title: 'Sign out?',
        message: 'You can sign back in with the same account. Your snapshots stay on the server.',
        confirmLabel: 'Sign out'
      });
      if (!confirmed) return;
    }
    try {
      await api.logout();
    } catch {
      // Local session is cleared regardless.
    }
    showAuth(notice);
  }

  async function exportCurrent() {
    if (!state.current) {
      toast('There is no snapshot to export yet.', 'error');
      return;
    }
    try {
      const result = await api.exportSnapshot(state.viewingId);
      if (result && result.canceled) return;
      toast(`Snapshot exported to ${result.filePath}`, 'success');
    } catch (error) {
      if (sessionExpired(error)) return;
      toast(error.message || 'Could not export the snapshot.', 'error');
    }
  }

  async function deleteSnapshot(id) {
    const snapshot = state.snapshots.find((item) => String(item.id) === String(id));
    const confirmed = await confirmDialog({
      title: 'Delete this snapshot?',
      message: `The snapshot from ${snapshot ? fmtDateTime(snapshot.created_at) : 'this date'} will be removed from the server. Your phone and its data are not touched.`,
      confirmLabel: 'Delete snapshot',
      danger: true
    });
    if (!confirmed) return;
    const wasViewing = (state.current && String(state.current.id) === String(id))
      || String(state.viewingId) === String(id);
    try {
      await api.deleteSnapshot(id);
      state.snapshots = state.snapshots.filter((item) => String(item.id) !== String(id));
      if (String(state.viewingId) === String(id)) state.viewingId = null;
      if (wasViewing) {
        state.viewingId = null;
        state.current = await api.getLatest().catch(() => null);
      }
      state.changes.data = null;
      state.changes.loadedKey = '';
      if (state.snapshots.length) ensureChangeDefaults();
      populateSnapshotSelect();
      render();
      toast('Snapshot deleted from the server.');
    } catch (error) {
      if (sessionExpired(error)) return;
      toast(error.message || 'Could not delete that snapshot.', 'error');
    }
  }

  /* ------------------------------------------------------------------ */
  /* Forms and events                                                    */
  /* ------------------------------------------------------------------ */

  async function handleAuthSubmit(event) {
    event.preventDefault();
    setAuthError('');
    setAuthNotice('');
    const email = $('#auth-email').value.trim();
    const password = $('#auth-password').value;
    const displayName = $('#auth-display-name').value.trim();
    const submit = $('#auth-submit');
    const label = submit.querySelector('.btn-label');
    const original = label.textContent;

    if (!email || !password) {
      setAuthError('Enter your email and password.');
      return;
    }
    if (state.authMode === 'register' && password.length < 8) {
      setAuthError('Use at least 8 characters for your password.');
      return;
    }

    const typedServer = $('#auth-server-url').value.trim();
    if (typedServer && state.config && typedServer !== state.config.serverUrl) {
      try {
        state.config = await api.setServerUrl(typedServer);
        $('#auth-server-url').value = state.config.serverUrl;
      } catch (error) {
        setAuthError(error.message || 'Could not use that server URL.');
        return;
      }
    }

    submit.disabled = true;
    label.textContent = state.authMode === 'register' ? 'Creating account…' : 'Signing in…';
    try {
      let result;
      if (state.authMode === 'register') {
        result = await api.register({ email, password, display_name: displayName || undefined });
      } else {
        result = await api.login({ email, password });
      }
      state.me = result && result.user ? result.user : await api.getMe();
      if (!state.me) throw new Error('The server did not return your account.');
      setAuthError('');
      await enterApp();
    } catch (error) {
      setAuthError(error.message || 'Sign in failed.');
    } finally {
      submit.disabled = false;
      label.textContent = original;
    }
  }

  async function handleAuthServerSave() {
    const input = $('#auth-server-url');
    setAuthError('');
    try {
      state.config = await api.setServerUrl(input.value);
      applyConfigToForms();
      setAuthNotice('Server URL saved.');
    } catch (error) {
      setAuthError(error.message || 'Could not save the server URL.');
    }
  }

  function setFormError(id, message) {
    const element = $(`#${id}`);
    if (!element) return;
    element.textContent = str(message);
    element.classList.toggle('hidden', !message);
  }

  async function useLocalSync(button) {
    const url = state.config?.localSync?.desktopUrl;
    if (!url) return;
    const previous = state.config.serverUrl;
    button.disabled = true;
    try {
      state.config = await api.setServerUrl(url);
      if (state.me && previous !== url) showAuth('Local sync is ready. Sign in or create a local sync account.');
      else if (state.me) render();
      else applyConfigToForms();
    } catch (error) {
      if (state.me) setFormError('settings-server-error', error.message);
      else setAuthError(error.message);
    } finally {
      button.disabled = false;
    }
  }

  async function handleSettingsServer(event) {
    event.preventDefault();
    setFormError('settings-server-error', '');
    const input = $('#settings-server-url');
    const next = input.value.trim();
    if (next === (state.config ? state.config.serverUrl : '')) {
      toast('Server URL is unchanged.');
      return;
    }
    try {
      state.config = await api.setServerUrl(next);
      toast('Server URL saved. Sign in again.');
      showAuth('Server updated. Sign in with the account from that server.');
    } catch (error) {
      setFormError('settings-server-error', error.message || 'Could not save the server URL.');
    }
  }

  async function handlePasswordChange(event) {
    event.preventDefault();
    setFormError('password-error', '');
    const current = $('#current-password').value;
    const next = $('#new-password').value;
    const confirm = $('#confirm-password').value;
    const submit = event.target.querySelector('button[type="submit"]');

    if (!current || !next) {
      setFormError('password-error', 'Enter your current and new password.');
      return;
    }
    if (next.length < 8) {
      setFormError('password-error', 'Use at least 8 characters for the new password.');
      return;
    }
    if (next !== confirm) {
      setFormError('password-error', 'The new passwords do not match.');
      return;
    }
    if (next === current) {
      setFormError('password-error', 'Choose a password different from your current one.');
      return;
    }

    submit.disabled = true;
    try {
      await api.changePassword({ current_password: current, new_password: next });
      showAuth('Password changed. Every device was signed out — sign in with your new password.');
    } catch (error) {
      if (sessionExpired(error)) return;
      setFormError('password-error', error.message || 'Could not change the password.');
    } finally {
      submit.disabled = false;
    }
  }

  function bindEvents() {
    setInterval(() => {
      if (state.view === 'calling' && state.me) void refreshCalling();
    }, 3000);
    $$('#auth-screen [data-auth-tab]').forEach((button) => {
      button.addEventListener('click', () => setAuthMode(button.dataset.authTab));
    });

    $('#auth-save-server').addEventListener('click', handleAuthServerSave);
    $('#auth-google').addEventListener('click', async () => {
      const button = $('#auth-google');
      setAuthError('');
      button.disabled = true;
      try {
        const typedServer = $('#auth-server-url').value.trim();
        if (typedServer && typedServer !== state.config?.serverUrl) state.config = await api.setServerUrl(typedServer);
        setAuthNotice('Complete Google sign-in in your browser, then select Return to Avocado.');
        const result = await api.loginWithGoogle();
        state.me = result.user;
        if (!state.me) throw new Error('The server did not return your account.');
        await enterApp();
      } catch (error) {
        setAuthError(error.message || 'Google sign-in failed.');
      } finally {
        button.disabled = false;
      }
    });

    document.addEventListener('submit', (event) => {
      if (event.target.id === 'auth-form') handleAuthSubmit(event);
      else if (event.target.id === 'settings-server-form') handleSettingsServer(event);
      else if (event.target.id === 'password-form') handlePasswordChange(event);
      else if (event.target.id === 'voice-preview') void previewCalling(event);
      else if (event.target.id === 'voice-numbers') void saveCallingNumbers(event);
      else if (event.target.id === 'voice-credentials') {
        event.preventDefault();
        const form = event.target;
        const button = form.querySelector('button');
        const status = $('#voice-credentials-status');
        button.disabled = true;
        status.textContent = '';
        void api.configureCalling(Object.fromEntries(new FormData(form))).then(() => {
          form.reset();
          status.textContent = 'Call settings saved.';
        }).catch((error) => { status.textContent = error.message || 'Could not save settings.'; })
          .finally(() => { button.disabled = false; });
      }
    });

    $('#snapshot-select').addEventListener('change', async (event) => {
      state.viewingId = event.target.value === 'latest' ? null : event.target.value;
      await loadViewingSnapshot();
    });

    $('#btn-refresh').addEventListener('click', () => refreshData());
    $('#btn-export').addEventListener('click', exportCurrent);
    $('#btn-signout').addEventListener('click', () => signOut({ ask: true, notice: 'Signed out.' }));

    document.addEventListener('input', (event) => {
      const input = event.target.closest('[data-search]');
      if (!input) return;
      const view = input.dataset.search;
      const position = input.selectionStart;
      state.search[view] = input.value;
      renderViewOnly();
      const next = $(`[data-search="${view}"]`);
      if (next) {
        next.focus();
        if (typeof position === 'number') {
          try {
            next.setSelectionRange(position, position);
          } catch {
            // Some input types do not support selection ranges.
          }
        }
      }
    });

    document.addEventListener('change', (event) => {
      if (event.target.id === 'settings-notifications') {
        void handleNotificationsToggle(event.target.checked);
        return;
      }
      const filter = event.target.closest('[data-filter]');
      if (filter) {
        state.filters[filter.dataset.filter] = filter.value;
        renderViewOnly();
        return;
      }
      const change = event.target.closest('[data-change]');
      if (change) {
        state.changes[change.dataset.change] = change.value;
        state.changes.data = null;
        state.changes.error = '';
        state.changes.loadedKey = '';
        renderBody();
        loadChanges();
      }
    });

    document.addEventListener('click', async (event) => {
      const nav = event.target.closest('[data-view]');
      if (nav) {
        if (nav.classList.contains('nav-item-placeholder')) return;
        await switchView(nav.dataset.view);
        return;
      }

      const actionButton = event.target.closest('[data-action]');
      if (!actionButton) return;
      const action = actionButton.dataset.action;

      if (action === 'use-local-sync') return useLocalSync(actionButton);
      if (action.startsWith('voice-')) return callingAction(action, actionButton);

      if (action === 'recording') {
        state.recordingId = actionButton.dataset.id;
        renderBody();
        $('[data-action="recording"][aria-pressed="true"]')?.focus();
      } else if (action === 'retry') {
        await refreshData();
      } else if (action === 'back-to-latest') {
        state.viewingId = null;
        await loadViewingSnapshot();
      } else if (action === 'inspect') {
        state.viewingId = actionButton.dataset.id;
        await loadViewingSnapshot();
        await switchView('overview');
      } else if (action === 'delete-snapshot') {
        await deleteSnapshot(actionButton.dataset.id);
      } else if (action === 'compare') {
        state.changes.data = null;
        state.changes.error = '';
        state.changes.loadedKey = '';
        loadChanges();
      } else if (action === 'signout-all') {
        await signOut({ ask: true, notice: 'Signed out on this device. To revoke other devices, change your password.' });
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Boot                                                                */
  /* ------------------------------------------------------------------ */

  async function boot() {
    if (!api) {
      $('#boot-screen').innerHTML = '<div class="boot-inner"><p>The preload bridge is unavailable. Reinstall Avocado Desktop.</p></div>';
      return;
    }

    bindEvents();

    try {
      state.config = await api.getConfig();
      state.version = await api.getVersion();
      applyConfigToForms();
    } catch (error) {
      showAuth(error.message || 'Could not start Avocado Desktop.');
      setAuthError(error.message || 'Could not start Avocado Desktop.');
      return;
    }

    if (state.config.hasSession) {
      try {
        const me = await api.getMe();
        if (me) {
          state.me = me;
          await enterApp();
          return;
        }
      } catch (error) {
        if (sessionExpired(error)) return;
        setAuthError(error.message || 'Could not restore your session.');
      }
    }

    showAuth();
  }

  boot();
})();
