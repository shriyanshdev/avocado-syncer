import { useEffect } from 'react';
import { AppState } from 'react-native';
import { create } from 'zustand';
import { useStore } from '../store/useStore';
import type { ScheduleItem } from '../types';
import { authed, normalizeBaseUrl, SyncError } from './sync';

interface Feed {
  account_id: string;
  items: ScheduleItem[];
  next_cursor?: string;
}

interface CallChanges {
  account_id: string;
  items: ScheduleItem[];
  cursor: string | null;
  reset: boolean;
  has_more: boolean;
}

async function readLegacyCalls(base: string, accountId: string): Promise<ScheduleItem[]> {
  const items: ScheduleItem[] = [];
  let cursor: string | undefined;
  do {
    const path = '/schedule?paged=1' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
    const page = await authed<Feed>(base, path, { timeoutMs: 12000 });
    if (page.account_id !== accountId || (cursor && page.next_cursor === cursor)) {
      throw new Error('Could not load the complete schedule.');
    }
    items.push(...page.items.filter((item) => item.source === 'call'));
    cursor = page.next_cursor;
  } while (cursor);
  return items;
}

export const useCallScheduleStatus = create<{ status: string }>(() => ({ status: '' }));

export function scheduleLink(base: string, accountId: string | undefined): string {
  try {
    return accountId ? JSON.stringify([normalizeBaseUrl(base), accountId]) : '';
  } catch {
    return '';
  }
}

export function activeScheduleLink(state: ReturnType<typeof useStore.getState>): string {
  const link = scheduleLink(state.settings.sync_server_url, state.syncAccount?.id);
  return state.hydrated && link === state.settings.schedule_sync_link ? link : '';
}

function iso(value: string | null): string | null {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function phonePlan(state: ReturnType<typeof useStore.getState>, accountId: string) {
  const item = (
    source: { id: string; title: string; detail: string },
    kind: ScheduleItem['kind'], done: boolean, start: string | null, end: string | null = null,
  ) => ({
    id: source.id,
    title: source.title.trim().slice(0, 200),
    detail: source.detail.slice(0, 2000),
    kind, done, start: iso(start), end: iso(end),
  });
  const items = [
    ...state.tasks.map((task) => item(task, 'task', task.done, task.due_at)),
    ...state.meetings.map((meeting) => item({
      ...meeting,
      detail: [meeting.detail, meeting.participants.length ? 'Participants: ' + meeting.participants.join(', ') : '']
        .filter(Boolean).join('\n'),
    }, 'meeting', meeting.status === 'done', meeting.starts_at, meeting.ends_at)),
    ...state.reminders.map((reminder) => item(reminder, 'reminder', reminder.done, reminder.due_at)),
    ...state.followUps.map((followUp) => item(followUp, 'follow_up', followUp.done, followUp.due_at)),
  ];
  let timezone = state.profile.timezone || 'UTC';
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
  } catch {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  }
  return { account_id: accountId, timezone, items };
}

export function useScheduleSync() {
  const link = useStore(activeScheduleLink);
  useEffect(() => {
    useCallScheduleStatus.setState({ status: link ? 'Connecting…' : '' });
    if (!link) return;
    const [base, accountId] = JSON.parse(link) as [string, string];
    let active = true;
    let running = false;
    let runAgain = false;
    let legacyServer = false;
    let uploaded = '';
    let refreshes = 0;
    let pending: ReturnType<typeof setTimeout>;
    const isCurrent = () => active && activeScheduleLink(useStore.getState()) === link;
    const saveCalls = (items: ScheduleItem[], cursor?: string | null) => {
      if (!isCurrent()) return;
      items.sort((a, b) => (a.start ? Date.parse(a.start) : Infinity) - (b.start ? Date.parse(b.start) : Infinity));
      const cached = useStore.getState().callSchedule;
      if (cached?.link !== link || cached.cursor !== cursor || JSON.stringify(cached.items) !== JSON.stringify(items)) {
        useStore.setState({ callSchedule: { link, items, cursor } });
      }
    };
    const pullCalls = async () => {
      for (let pageIndex = 0; pageIndex < 10 && isCurrent(); pageIndex++) {
        const cached = useStore.getState().callSchedule;
        const cursor = cached?.link === link ? cached.cursor : null;
        const path = '/schedule/calls' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : '');
        const page = await authed<CallChanges>(base, path, { timeoutMs: 12000 });
        if (page.account_id !== accountId || (page.has_more && (!page.cursor || page.cursor === cursor))) {
          throw new Error('Could not load the complete schedule.');
        }
        if (!page.reset && !page.items.length) return;
        const existing = !page.reset && cached?.link === link ? cached.items : [];
        const items = new Map(existing.map((item) => [item.id, item]));
        for (const item of page.items) items.set(item.id, item);
        saveCalls([...items.values()], page.cursor);
        if (!page.has_more) return;
      }
    };
    const run = async () => {
      if (!isCurrent() || AppState.currentState === 'background') return;
      if (running) {
        runAgain = true;
        return;
      }
      running = true;
      try {
        const plan = phonePlan(useStore.getState(), accountId);
        const contents = JSON.stringify(plan);
        // Re-publish periodically so a restarted or restored server can recover the phone plan.
        const push = contents !== uploaded || refreshes >= 20;
        if (push) {
          await authed(base, '/schedule/mobile?paged=1&ack=1', { method: 'POST', body: plan, timeoutMs: 12000 });
          uploaded = contents;
        }
        refreshes = push ? 0 : refreshes + 1;
        if (!legacyServer) {
          try {
            await pullCalls();
          } catch (error) {
            if (!(error instanceof SyncError) || error.status !== 404) throw error;
            legacyServer = true;
          }
        }
        if (legacyServer && isCurrent()) saveCalls(await readLegacyCalls(base, accountId));
        if (!isCurrent()) return;
        useCallScheduleStatus.setState({ status: 'Last synced at ' + new Date().toLocaleTimeString() });
      } catch (error) {
        if (active) useCallScheduleStatus.setState({
          status: error instanceof Error ? error.message : 'Could not sync the schedule.',
        });
      } finally {
        running = false;
        if (runAgain) {
          runAgain = false;
          void run();
        }
      }
    };
    const unsubscribe = useStore.subscribe((state, prior) => {
      if (state.tasks === prior.tasks && state.meetings === prior.meetings && state.reminders === prior.reminders &&
          state.followUps === prior.followUps && state.profile.timezone === prior.profile.timezone) return;
      clearTimeout(pending);
      pending = setTimeout(() => void run(), 1000);
    });
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') void run();
    });
    const timer = setInterval(() => void run(), 30000);
    void run();
    return () => {
      active = false;
      clearTimeout(pending);
      clearInterval(timer);
      unsubscribe();
      appState.remove();
    };
  }, [link]);
}
