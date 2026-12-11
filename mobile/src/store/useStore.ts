import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import {
  ApproveResult,
  AssistantMessage,
  AssistantRole,
  CallExclusion,
  CallFilterMode,
  CommitmentSuggestion,
  Contact,
  Conversation,
  ConversationSource,
  FollowUp,
  Meeting,
  MeetingStatus,
  NewSuggestionInput,
  Profile,
  Reminder,
  ScheduleItem,
  Settings,
  SnapshotMeta,
  SuggestionStatus,
  SyncAccount,
  Task,
  TranscriptMessage,
} from '../types';
import { newId, nowIso } from '../lib/id';
import { LLM_PROVIDERS } from '../lib/llm';
import { cancelReminderNotification, scheduleReminderNotification } from '../lib/notifications';
import { validateDraft } from '../lib/validation';
import { SnapshotPayload, buildSnapshotPayload } from '../lib/snapshot';
import { phoneMatches } from '../lib/exclusions';

function resolvedTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function defaultProfile(): Profile {
  return { name: '', timezone: resolvedTimezone(), email: '' };
}

function defaultSettings(): Settings {
  return {
    stt_provider: 'elevenlabs',
    llm_provider: 'openai',
    llm_model: '',
    recording_enabled: true,
    call_filter_mode: 'off',
    excluded_callers: [],
    notifications_enabled: true,
    sync_server_url: '',
    schedule_sync_link: '',
    call_recording_folder_uri: '',
    call_recording_folder_name: '',
    auto_import_call_recordings: true,
    recursive_call_scan: false,
    diarize_recordings: true,
    stt_key_set: false,
    llm_key_set: false,
  };
}

function welcomeMessage(): AssistantMessage {
  return {
    id: newId('msg'),
    role: 'assistant',
    text: "Hi — I'm Avocado. Record a call or import a conversation, and I'll help you keep the promises hiding inside.",
    created_at: nowIso(),
  };
}

function clampConfidence(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0.5;
  return Math.min(1, Math.max(0, value));
}

function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  const as = new Date(aStart).getTime();
  const ae = new Date(aEnd).getTime();
  const bs = new Date(bStart).getTime();
  const be = new Date(bEnd).getTime();
  if ([as, ae, bs, be].some((n) => Number.isNaN(n))) return false;
  return as < be && bs < ae;
}

function hoursAfter(iso: string, hours: number): string {
  return new Date(new Date(iso).getTime() + hours * 3600000).toISOString();
}

export interface AppState {
  hydrated: boolean;
  profile: Profile;
  settings: Settings;
  conversations: Conversation[];
  suggestions: CommitmentSuggestion[];
  tasks: Task[];
  meetings: Meeting[];
  reminders: Reminder[];
  followUps: FollowUp[];
  contacts: Contact[];
  assistantMessages: AssistantMessage[];
  snapshots: SnapshotMeta[];
  syncAccount: SyncAccount | null;
  callSchedule: { link: string; items: ScheduleItem[]; cursor?: string | null } | null;
}

export interface AppActions {
  setHydrated: (value: boolean) => void;
  updateProfile: (patch: Partial<Profile>) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  addExclusion: (input: { name: string; phone: string }) => void;
  removeExclusion: (id: string) => void;

  addConversation: (
    input: Omit<Conversation, 'id' | 'created_at' | 'updated_at'> & { id?: string },
  ) => Conversation;
  updateConversation: (id: string, patch: Partial<Conversation>) => void;
  deleteConversation: (id: string) => void;

  addSuggestions: (conversationId: string, items: NewSuggestionInput[]) => CommitmentSuggestion[];
  updateSuggestion: (id: string, patch: Partial<CommitmentSuggestion>) => void;
  approveSuggestion: (id: string) => ApproveResult;
  rejectSuggestion: (id: string) => void;
  resetSuggestionsForConversation: (conversationId: string) => void;

  addTask: (input: Partial<Task> & { title: string }) => Task;
  updateTask: (id: string, patch: Partial<Task>) => void;
  toggleTask: (id: string) => void;
  deleteTask: (id: string) => void;

  addMeeting: (input: Partial<Meeting> & { title: string; starts_at: string }) => Meeting;
  updateMeeting: (id: string, patch: Partial<Meeting>) => void;
  setMeetingStatus: (id: string, status: MeetingStatus) => void;
  deleteMeeting: (id: string) => void;

  addReminder: (input: Partial<Reminder> & { title: string; due_at: string }) => Reminder;
  updateReminder: (id: string, patch: Partial<Reminder>) => void;
  toggleReminder: (id: string) => void;
  deleteReminder: (id: string) => void;

  addFollowUp: (input: Partial<FollowUp> & { title: string; due_at: string }) => FollowUp;
  updateFollowUp: (id: string, patch: Partial<FollowUp>) => void;
  toggleFollowUp: (id: string) => void;
  deleteFollowUp: (id: string) => void;

  addContact: (input: Partial<Contact> & { name: string }) => Contact;
  updateContact: (id: string, patch: Partial<Contact>) => void;
  deleteContact: (id: string) => void;

  addAssistantMessage: (role: AssistantRole, text: string) => AssistantMessage;
  clearAssistantMessages: () => void;

  setSnapshots: (snapshots: SnapshotMeta[]) => void;
  addSnapshot: (snapshot: SnapshotMeta) => void;
  removeSnapshot: (id: string) => void;
  setSyncAccount: (account: SyncAccount | null) => void;

  /** Replaces local data with a decrypted, validated backup. */
  restoreBackup: (data: unknown) => void;

  snapshotPayload: () => SnapshotPayload;
}

export type AppStore = AppState & AppActions;

const initialData = (): AppState => ({
  hydrated: false,
  profile: defaultProfile(),
  settings: defaultSettings(),
  conversations: [],
  suggestions: [],
  tasks: [],
  meetings: [],
  reminders: [],
  followUps: [],
  contacts: [],
  assistantMessages: [welcomeMessage()],
  snapshots: [],
  syncAccount: null,
  callSchedule: null,
});

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function textField(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function nullableTextField(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function numberField(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function transcriptArray(value: unknown): TranscriptMessage[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const record = recordOf(item);
    if (!record) return [];
    return [{
      id: textField(record.id, newId('msg')),
      speaker: textField(record.speaker, 'Speaker'),
      text: textField(record.text),
      at: textField(record.at, nowIso()),
    }];
  });
}

function normalizeConversation(value: unknown): Conversation | null {
  const record = recordOf(value);
  if (!record) return null;
  const source = record.source;
  const now = nowIso();
  return {
    id: textField(record.id, newId('conversation')),
    title: textField(record.title, 'Conversation'),
    source: (['recording', 'audio_upload', 'whatsapp', 'email', 'paste'].includes(String(source))
      ? source
      : 'paste') as Conversation['source'],
    started_at: textField(record.started_at, now),
    duration_sec: Math.max(0, numberField(record.duration_sec)),
    participants: stringArray(record.participants),
    summary: textField(record.summary),
    transcript: transcriptArray(record.transcript),
    caller_name: nullableTextField(record.caller_name) ?? undefined,
    caller_phone: nullableTextField(record.caller_phone) ?? undefined,
    import_key: nullableTextField(record.import_key) ?? undefined,
    created_at: textField(record.created_at, now),
    updated_at: textField(record.updated_at, now),
  };
}

function normalizeSuggestion(value: unknown): CommitmentSuggestion | null {
  const record = recordOf(value);
  if (!record) return null;
  const type = record.type;
  const status = record.status;
  return {
    id: textField(record.id, newId('suggestion')),
    conversation_id: textField(record.conversation_id),
    type: (['task', 'meeting', 'reminder', 'follow_up', 'contact_update'].includes(String(type))
      ? type
      : 'task') as CommitmentSuggestion['type'],
    title: textField(record.title, 'Commitment'),
    detail: textField(record.detail),
    due_at: nullableTextField(record.due_at),
    starts_at: nullableTextField(record.starts_at),
    ends_at: nullableTextField(record.ends_at),
    contact_name: nullableTextField(record.contact_name),
    phone: nullableTextField(record.phone),
    email: nullableTextField(record.email),
    company: nullableTextField(record.company),
    participants: stringArray(record.participants),
    confidence: clampConfidence(numberField(record.confidence, 0.5)),
    ambiguities: stringArray(record.ambiguities),
    source_message_ids: stringArray(record.source_message_ids),
    status: (['pending', 'approved', 'rejected'].includes(String(status))
      ? status
      : 'pending') as CommitmentSuggestion['status'],
    created_at: textField(record.created_at, nowIso()),
    decided_at: nullableTextField(record.decided_at),
    target_id: nullableTextField(record.target_id),
  };
}

function normalizeTask(value: unknown): Task | null {
  const record = recordOf(value);
  if (!record) return null;
  return {
    id: textField(record.id, newId('task')),
    title: textField(record.title, 'Untitled task'),
    detail: textField(record.detail),
    due_at: nullableTextField(record.due_at),
    done: record.done === true || ['done', 'completed', 'complete', 'cancelled', 'canceled'].includes(String(record.status)),
    conversation_id: nullableTextField(record.conversation_id),
    contact_id: nullableTextField(record.contact_id),
    created_at: textField(record.created_at, nowIso()),
    completed_at: nullableTextField(record.completed_at),
  };
}

function normalizeMeeting(value: unknown): Meeting | null {
  const record = recordOf(value);
  if (!record) return null;
  const now = nowIso();
  return {
    id: textField(record.id, newId('meeting')),
    title: textField(record.title, 'Untitled meeting'),
    detail: textField(record.detail),
    starts_at: textField(record.starts_at, now),
    ends_at: textField(record.ends_at, now),
    participants: stringArray(record.participants),
    conversation_id: nullableTextField(record.conversation_id),
    status: record.status === 'done' ? 'done' : 'scheduled',
    created_at: textField(record.created_at, now),
  };
}

function normalizeReminder(value: unknown): Reminder | null {
  const record = recordOf(value);
  if (!record) return null;
  return {
    id: textField(record.id, newId('reminder')),
    title: textField(record.title, 'Untitled reminder'),
    detail: textField(record.detail),
    due_at: textField(record.due_at, nowIso()),
    done: record.done === true || ['done', 'completed', 'complete', 'cancelled', 'canceled'].includes(String(record.status)),
    conversation_id: nullableTextField(record.conversation_id),
    notification_id: nullableTextField(record.notification_id),
    created_at: textField(record.created_at, nowIso()),
  };
}

function normalizeFollowUp(value: unknown): FollowUp | null {
  const record = recordOf(value);
  if (!record) return null;
  return {
    id: textField(record.id, newId('follow_up')),
    title: textField(record.title, 'Untitled follow-up'),
    detail: textField(record.detail),
    due_at: textField(record.due_at, nowIso()),
    done: record.done === true || ['done', 'completed', 'complete', 'cancelled', 'canceled'].includes(String(record.status)),
    contact_id: nullableTextField(record.contact_id),
    conversation_id: nullableTextField(record.conversation_id),
    created_at: textField(record.created_at, nowIso()),
  };
}

function normalizeContact(value: unknown): Contact | null {
  const record = recordOf(value);
  if (!record) return null;
  const now = nowIso();
  return {
    id: textField(record.id, newId('contact')),
    name: textField(record.name, 'Unknown contact'),
    phone: textField(record.phone),
    email: textField(record.email),
    company: textField(record.company),
    notes: textField(record.notes),
    last_contact_at: nullableTextField(record.last_contact_at),
    created_at: textField(record.created_at, now),
    updated_at: textField(record.updated_at, now),
  };
}

function normalizeAssistantMessage(value: unknown): AssistantMessage | null {
  const record = recordOf(value);
  if (!record) return null;
  return {
    id: textField(record.id, newId('msg')),
    role: record.role === 'user' ? 'user' : 'assistant',
    text: textField(record.text),
    created_at: textField(record.created_at, nowIso()),
  };
}

function normalizeList<T>(value: unknown, normalize: (item: unknown) => T | null): T[] {
  return Array.isArray(value)
    ? value.flatMap((item) => {
        const normalized = normalize(item);
        return normalized ? [normalized] : [];
      })
    : [];
}

function normalizeExclusions(value: unknown): CallExclusion[] {
  return normalizeList(value, (item) => {
    const record = recordOf(item);
    if (!record) return null;
    return {
      id: textField(record.id, newId('exclusion')),
      name: textField(record.name),
      phone: textField(record.phone),
    };
  });
}

function normalizeCallFilterMode(value: unknown, hasRules: boolean): CallFilterMode {
  if (value === 'off' || value === 'exclude' || value === 'include') return value;
  // Before modes existed, a non-empty list meant "exclude these callers".
  return hasRules ? 'exclude' : 'off';
}

function migrateLlmModel(provider: Settings['llm_provider'], model: string): string {
  const trimmed = model.trim();
  if (provider !== 'gemini' || !trimmed) return trimmed;
  // These Gemini models were retired and are unavailable to new API keys.
  const retired =
    /^gemini-(1\.5|2\.0)(?:[.-]|$)/i.test(trimmed) ||
    /^gemini-2\.5-(?:flash|pro)(?:-preview)?$/i.test(trimmed);
  return retired ? LLM_PROVIDERS.gemini.defaultModel : trimmed;
}

/** Fill fields added after a user's old AsyncStorage state was written. */
function normalizeCallEntry(value: unknown): ScheduleItem | null {
  const record = recordOf(value);
  if (!record || record.source !== 'call' || typeof record.id !== 'string') return null;
  const kind = record.kind;
  if (kind !== 'task' && kind !== 'meeting' && kind !== 'reminder' && kind !== 'follow_up') return null;
  return {
    id: record.id, source: 'call', kind, done: record.done === true,
    title: textField(record.title), detail: textField(record.detail),
    start: nullableTextField(record.start), end: nullableTextField(record.end),
  };
}

function normalizePersistedState(persisted: unknown, current: AppStore): AppStore {
  const saved = recordOf(persisted) ?? {};
  const callSchedule = recordOf(saved.callSchedule);
  const savedProfile = recordOf(saved.profile) ?? {};
  const savedSettings = recordOf(saved.settings) ?? {};
  const savedExclusions = normalizeExclusions(savedSettings.excluded_callers);
  const assistantMessages = normalizeList(saved.assistantMessages, normalizeAssistantMessage);
  return {
    ...current,
    profile: {
      ...current.profile,
      name: textField(savedProfile.name, current.profile.name),
      timezone: textField(savedProfile.timezone, current.profile.timezone),
      email: textField(savedProfile.email, current.profile.email),
    },
    settings: {
      ...current.settings,
      ...savedSettings,
      call_filter_mode: normalizeCallFilterMode(savedSettings.call_filter_mode, savedExclusions.length > 0),
      excluded_callers: savedExclusions,
      llm_model: migrateLlmModel(
        textField(savedSettings.llm_provider, current.settings.llm_provider) as Settings['llm_provider'],
        textField(savedSettings.llm_model, current.settings.llm_model),
      ),
      sync_server_url: textField(savedSettings.sync_server_url, current.settings.sync_server_url),
      schedule_sync_link: textField(savedSettings.schedule_sync_link, current.settings.schedule_sync_link),
      call_recording_folder_uri: textField(
        savedSettings.call_recording_folder_uri,
        current.settings.call_recording_folder_uri,
      ),
      call_recording_folder_name: textField(
        savedSettings.call_recording_folder_name,
        current.settings.call_recording_folder_name,
      ),
      auto_import_call_recordings:
        typeof savedSettings.auto_import_call_recordings === 'boolean'
          ? savedSettings.auto_import_call_recordings
          : current.settings.auto_import_call_recordings,
      recursive_call_scan:
        typeof savedSettings.recursive_call_scan === 'boolean'
          ? savedSettings.recursive_call_scan
          : current.settings.recursive_call_scan,
      diarize_recordings:
        typeof savedSettings.diarize_recordings === 'boolean'
          ? savedSettings.diarize_recordings
          : current.settings.diarize_recordings,
    },
    conversations: normalizeList(saved.conversations, normalizeConversation),
    suggestions: normalizeList(saved.suggestions, normalizeSuggestion),
    tasks: normalizeList(saved.tasks, normalizeTask),
    meetings: normalizeList(saved.meetings, normalizeMeeting),
    reminders: normalizeList(saved.reminders, normalizeReminder),
    followUps: normalizeList(saved.followUps, normalizeFollowUp),
    contacts: normalizeList(saved.contacts, normalizeContact),
    assistantMessages: assistantMessages.length ? assistantMessages : current.assistantMessages,
    snapshots: Array.isArray(saved.snapshots) ? (saved.snapshots as SnapshotMeta[]) : current.snapshots,
    syncAccount: (recordOf(saved.syncAccount) as SyncAccount | null) ?? current.syncAccount,
    callSchedule: callSchedule && typeof callSchedule.link === 'string'
      ? {
        link: callSchedule.link,
        items: normalizeList(callSchedule.items, normalizeCallEntry),
        cursor: typeof callSchedule.cursor === 'string' && /^[1-9]\d{0,9}:[0-9a-f-]{36}$/i.test(callSchedule.cursor)
          ? callSchedule.cursor : undefined,
      }
      : null,
  };
}


type ContactDraft = {
  name: string;
  phone?: string | null;
  email?: string | null;
  company?: string | null;
  notes?: string | null;
};

function upsertContact(
  contacts: Contact[],
  draft: ContactDraft,
): { contacts: Contact[]; id: string } {
  const name = draft.name.trim();
  const phone = (draft.phone ?? '').trim();
  const now = nowIso();
  const existing = contacts.find(
    (contact) =>
      (phone && phoneMatches(contact.phone, phone)) ||
      (name.length > 1 && contact.name.trim().toLowerCase() === name.toLowerCase()),
  );
  if (existing) {
    const updated: Contact = {
      ...existing,
      name: name || existing.name,
      phone: phone || existing.phone,
      email: (draft.email ?? '').trim() || existing.email,
      company: (draft.company ?? '').trim() || existing.company,
      notes: (draft.notes ?? '').trim() || existing.notes,
      last_contact_at: now,
      updated_at: now,
    };
    return { contacts: contacts.map((c) => (c.id === existing.id ? updated : c)), id: existing.id };
  }
  const created: Contact = {
    id: newId('contact'),
    name: name || 'Unknown contact',
    phone,
    email: (draft.email ?? '').trim(),
    company: (draft.company ?? '').trim(),
    notes: (draft.notes ?? '').trim(),
    last_contact_at: now,
    created_at: now,
    updated_at: now,
  };
  return { contacts: [created, ...contacts], id: created.id };
}

export const useStore = create<AppStore>()(
  persist(
    (set, get) => ({
      ...initialData(),

      setHydrated: (value) => set({ hydrated: value }),

      updateProfile: (patch) => set((state) => ({ profile: { ...state.profile, ...patch } })),

      updateSettings: (patch) => set((state) => ({ settings: { ...state.settings, ...patch } })),

      addExclusion: (input) =>
        set((state) => {
          const exclusion: CallExclusion = {
            id: newId('exclusion'),
            name: input.name.trim(),
            phone: input.phone.trim(),
          };
          return { settings: { ...state.settings, excluded_callers: [...state.settings.excluded_callers, exclusion] } };
        }),

      removeExclusion: (id) =>
        set((state) => ({
          settings: {
            ...state.settings,
            excluded_callers: state.settings.excluded_callers.filter((rule) => rule.id !== id),
          },
        })),

      addConversation: (input) => {
        const now = nowIso();
        const conversation: Conversation = {
          ...input,
          transcript: Array.isArray(input.transcript) ? input.transcript : [],
          id: input.id ?? newId('conv'),
          created_at: now,
          updated_at: now,
        };
        set((state) => ({ conversations: [conversation, ...state.conversations] }));
        return conversation;
      },

      updateConversation: (id, patch) =>
        set((state) => ({
          conversations: state.conversations.map((conversation) => {
            if (conversation.id !== id) return conversation;
            const next = { ...conversation, ...patch, updated_at: nowIso() };
            return Array.isArray(next.transcript)
              ? next
              : { ...next, transcript: [] };
          }),
        })),

      deleteConversation: (id) =>
        set((state) => ({
          conversations: state.conversations.filter((conversation) => conversation.id !== id),
          suggestions: state.suggestions.filter((suggestion) => suggestion.conversation_id !== id),
          tasks: state.tasks.map((task) =>
            task.conversation_id === id ? { ...task, conversation_id: null } : task,
          ),
          meetings: state.meetings.map((meeting) =>
            meeting.conversation_id === id ? { ...meeting, conversation_id: null } : meeting,
          ),
          reminders: state.reminders.map((reminder) =>
            reminder.conversation_id === id ? { ...reminder, conversation_id: null } : reminder,
          ),
          followUps: state.followUps.map((followUp) =>
            followUp.conversation_id === id ? { ...followUp, conversation_id: null } : followUp,
          ),
        })),

      addSuggestions: (conversationId, items) => {
        const now = nowIso();
        const created: CommitmentSuggestion[] = items.map((item) => ({
          id: newId('sug'),
          conversation_id: conversationId,
          type: item.type,
          title: item.title.trim(),
          detail: (item.detail ?? '').trim(),
          due_at: item.due_at ?? null,
          starts_at: item.starts_at ?? null,
          ends_at: item.ends_at ?? null,
          contact_name: item.contact_name ?? null,
          phone: item.phone ?? null,
          email: item.email ?? null,
          company: item.company ?? null,
          participants: item.participants ?? [],
          confidence: clampConfidence(item.confidence),
          ambiguities: item.ambiguities ?? [],
          source_message_ids: item.source_message_ids ?? [],
          status: 'pending',
          created_at: now,
          decided_at: null,
          target_id: null,
        }));
        set((state) => ({ suggestions: [...created, ...state.suggestions] }));
        return created;
      },

      updateSuggestion: (id, patch) =>
        set((state) => ({
          suggestions: state.suggestions.map((suggestion) =>
            suggestion.id === id ? { ...suggestion, ...patch } : suggestion,
          ),
        })),

      approveSuggestion: (id) => {
        const state = get();
        const suggestion = state.suggestions.find((item) => item.id === id);
        if (!suggestion) return { ok: false, message: 'That suggestion no longer exists.' };
        if (suggestion.status !== 'pending') {
          return { ok: false, message: `This suggestion was already ${suggestion.status}.` };
        }
        const blockers = validateDraft({
          type: suggestion.type,
          title: suggestion.title,
          starts_at: suggestion.starts_at,
          due_at: suggestion.due_at,
        });
        if (blockers.length > 0) {
          return { ok: false, message: blockers[0] ?? 'Add the missing date first.' };
        }

        const now = nowIso();
        let contacts = state.contacts;
        let contactId: string | undefined;
        let targetId: string | undefined;
        let conflicts: Meeting[] | undefined;
        const patch: Partial<AppState> = {};

        const hasContact = Boolean(
          suggestion.contact_name || suggestion.phone || suggestion.email || suggestion.company,
        );
        if (hasContact) {
          const result = upsertContact(contacts, {
            name: suggestion.contact_name || suggestion.phone || suggestion.email || '',
            phone: suggestion.phone,
            email: suggestion.email,
            company: suggestion.company,
            notes: suggestion.detail,
          });
          contacts = result.contacts;
          contactId = result.id;
        }

        switch (suggestion.type) {
          case 'task': {
            const task: Task = {
              id: newId('task'),
              title: suggestion.title,
              detail: suggestion.detail,
              due_at: suggestion.due_at,
              done: false,
              conversation_id: suggestion.conversation_id,
              contact_id: contactId ?? null,
              created_at: now,
              completed_at: null,
            };
            targetId = task.id;
            patch.tasks = [task, ...state.tasks];
            break;
          }
          case 'meeting': {
            const starts = suggestion.starts_at ?? now;
            const ends = suggestion.ends_at ?? hoursAfter(starts, 1);
            conflicts = state.meetings.filter(
              (meeting) =>
                meeting.status === 'scheduled' && overlaps(starts, ends, meeting.starts_at, meeting.ends_at),
            );
            const participants = [...suggestion.participants];
            if (suggestion.contact_name && !participants.includes(suggestion.contact_name)) {
              participants.push(suggestion.contact_name);
            }
            const meeting: Meeting = {
              id: newId('meeting'),
              title: suggestion.title,
              detail: suggestion.detail,
              starts_at: starts,
              ends_at: ends,
              participants,
              conversation_id: suggestion.conversation_id,
              status: 'scheduled',
              created_at: now,
            };
            targetId = meeting.id;
            patch.meetings = [...state.meetings, meeting].sort(
              (a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime(),
            );
            break;
          }
          case 'reminder': {
            const reminder: Reminder = {
              id: newId('reminder'),
              title: suggestion.title,
              detail: suggestion.detail,
              due_at: suggestion.due_at ?? now,
              done: false,
              conversation_id: suggestion.conversation_id,
              notification_id: null,
              created_at: now,
            };
            targetId = reminder.id;
            patch.reminders = [reminder, ...state.reminders];
            break;
          }
          case 'follow_up': {
            const followUp: FollowUp = {
              id: newId('followup'),
              title: suggestion.title,
              detail: suggestion.detail,
              due_at: suggestion.due_at ?? now,
              done: false,
              contact_id: contactId ?? null,
              conversation_id: suggestion.conversation_id,
              created_at: now,
            };
            targetId = followUp.id;
            patch.followUps = [followUp, ...state.followUps];
            break;
          }
          case 'contact_update': {
            if (!suggestion.contact_name) {
              return { ok: false, message: 'This contact update needs a name before it can be approved.' };
            }
            targetId = contactId;
            break;
          }
          default:
            break;
        }

        const decidedAt = nowIso();
        patch.suggestions = state.suggestions.map((item) =>
          item.id === id
            ? { ...item, status: 'approved' as SuggestionStatus, decided_at: decidedAt, target_id: targetId ?? null }
            : item,
        );
        patch.conversations = state.conversations.map((conversation) =>
          conversation.id === suggestion.conversation_id
            ? { ...conversation, updated_at: decidedAt }
            : conversation,
        );
        if (contacts !== state.contacts) patch.contacts = contacts;

        set(patch);

        if (suggestion.type === 'reminder' && patch.reminders) {
          const reminder = (patch.reminders as Reminder[]).find((item) => item.id === targetId);
          if (reminder && get().settings.notifications_enabled) {
            void scheduleReminderNotification(reminder).then((notificationId) => {
              if (!notificationId) return;
              set((current) => ({
                reminders: current.reminders.map((item) =>
                  item.id === reminder.id ? { ...item, notification_id: notificationId } : item,
                ),
              }));
            });
          }
        }

        const conflictCount = conflicts?.length ?? 0;
        return {
          ok: true,
          message:
            conflictCount > 0
              ? `Approved, but it overlaps ${conflictCount === 1 ? 'another meeting' : `${conflictCount} meetings`}.`
              : 'Approved and added to your plan.',
          targetId,
          contactId,
          conflicts,
        };
      },

      rejectSuggestion: (id) =>
        set((state) => {
          const suggestion = state.suggestions.find((item) => item.id === id);
          if (!suggestion) return state;
          const now = nowIso();
          return {
            suggestions: state.suggestions.map((item) =>
              item.id === id
                ? { ...item, status: 'rejected' as SuggestionStatus, decided_at: now }
                : item,
            ),
            conversations: state.conversations.map((conversation) =>
              conversation.id === suggestion.conversation_id ? { ...conversation, updated_at: now } : conversation,
            ),
          };
        }),

      resetSuggestionsForConversation: (conversationId) =>
        set((state) => ({
          suggestions: state.suggestions.filter(
            (suggestion) => suggestion.conversation_id !== conversationId || suggestion.status !== 'pending',
          ),
        })),

      addTask: (input) => {
        const task: Task = {
          id: newId('task'),
          title: input.title.trim(),
          detail: input.detail ?? '',
          due_at: input.due_at ?? null,
          done: input.done ?? false,
          conversation_id: input.conversation_id ?? null,
          contact_id: input.contact_id ?? null,
          created_at: nowIso(),
          completed_at: input.completed_at ?? null,
        };
        set((state) => ({ tasks: [task, ...state.tasks] }));
        return task;
      },

      updateTask: (id, patch) =>
        set((state) => ({ tasks: state.tasks.map((task) => (task.id === id ? { ...task, ...patch } : task)) })),

      toggleTask: (id) =>
        set((state) => ({
          tasks: state.tasks.map((task) =>
            task.id === id
              ? { ...task, done: !task.done, completed_at: task.done ? null : nowIso() }
              : task,
          ),
        })),

      deleteTask: (id) => set((state) => ({ tasks: state.tasks.filter((task) => task.id !== id) })),

      addMeeting: (input) => {
        const starts = input.starts_at;
        const meeting: Meeting = {
          id: newId('meeting'),
          title: input.title.trim(),
          detail: input.detail ?? '',
          starts_at: starts,
          ends_at: input.ends_at ?? hoursAfter(starts, 1),
          participants: input.participants ?? [],
          conversation_id: input.conversation_id ?? null,
          status: input.status ?? 'scheduled',
          created_at: nowIso(),
        };
        set((state) => ({ meetings: [...state.meetings, meeting] }));
        return meeting;
      },

      updateMeeting: (id, patch) =>
        set((state) => ({
          meetings: state.meetings.map((meeting) => (meeting.id === id ? { ...meeting, ...patch } : meeting)),
        })),

      setMeetingStatus: (id, status) =>
        set((state) => ({
          meetings: state.meetings.map((meeting) => (meeting.id === id ? { ...meeting, status } : meeting)),
        })),

      deleteMeeting: (id) =>
        set((state) => ({ meetings: state.meetings.filter((meeting) => meeting.id !== id) })),

      addReminder: (input) => {
        const reminder: Reminder = {
          id: newId('reminder'),
          title: input.title.trim(),
          detail: input.detail ?? '',
          due_at: input.due_at,
          done: input.done ?? false,
          conversation_id: input.conversation_id ?? null,
          notification_id: input.notification_id ?? null,
          created_at: nowIso(),
        };
        set((state) => ({ reminders: [reminder, ...state.reminders] }));
        if (!reminder.done && get().settings.notifications_enabled) {
          void scheduleReminderNotification(reminder).then((notificationId) => {
            if (!notificationId) return;
            set((state) => ({
              reminders: state.reminders.map((item) =>
                item.id === reminder.id ? { ...item, notification_id: notificationId } : item,
              ),
            }));
          });
        }
        return reminder;
      },

      updateReminder: (id, patch) =>
        set((state) => ({
          reminders: state.reminders.map((reminder) => (reminder.id === id ? { ...reminder, ...patch } : reminder)),
        })),

      toggleReminder: (id) => {
        const reminder = get().reminders.find((item) => item.id === id);
        if (!reminder) return;
        const done = !reminder.done;
        set((state) => ({
          reminders: state.reminders.map((item) => (item.id === id ? { ...item, done } : item)),
        }));
        if (done) {
          void cancelReminderNotification(reminder.notification_id);
          set((state) => ({
            reminders: state.reminders.map((item) => (item.id === id ? { ...item, notification_id: null } : item)),
          }));
        } else if (get().settings.notifications_enabled) {
          void scheduleReminderNotification({ ...reminder, done: false }).then((notificationId) => {
            if (!notificationId) return;
            set((state) => ({
              reminders: state.reminders.map((item) =>
                item.id === id ? { ...item, notification_id: notificationId } : item,
              ),
            }));
          });
        }
      },

      deleteReminder: (id) => {
        const reminder = get().reminders.find((item) => item.id === id);
        if (reminder) void cancelReminderNotification(reminder.notification_id);
        set((state) => ({ reminders: state.reminders.filter((item) => item.id !== id) }));
      },

      addFollowUp: (input) => {
        const followUp: FollowUp = {
          id: newId('followup'),
          title: input.title.trim(),
          detail: input.detail ?? '',
          due_at: input.due_at,
          done: input.done ?? false,
          contact_id: input.contact_id ?? null,
          conversation_id: input.conversation_id ?? null,
          created_at: nowIso(),
        };
        set((state) => ({ followUps: [followUp, ...state.followUps] }));
        return followUp;
      },

      updateFollowUp: (id, patch) =>
        set((state) => ({
          followUps: state.followUps.map((followUp) => (followUp.id === id ? { ...followUp, ...patch } : followUp)),
        })),

      toggleFollowUp: (id) =>
        set((state) => ({
          followUps: state.followUps.map((followUp) =>
            followUp.id === id ? { ...followUp, done: !followUp.done } : followUp,
          ),
        })),

      deleteFollowUp: (id) =>
        set((state) => ({ followUps: state.followUps.filter((followUp) => followUp.id !== id) })),

      addContact: (input) => {
        const now = nowIso();
        const contact: Contact = {
          id: newId('contact'),
          name: input.name.trim(),
          phone: input.phone ?? '',
          email: input.email ?? '',
          company: input.company ?? '',
          notes: input.notes ?? '',
          last_contact_at: input.last_contact_at ?? null,
          created_at: now,
          updated_at: now,
        };
        set((state) => ({ contacts: [contact, ...state.contacts] }));
        return contact;
      },

      updateContact: (id, patch) =>
        set((state) => ({
          contacts: state.contacts.map((contact) =>
            contact.id === id ? { ...contact, ...patch, updated_at: nowIso() } : contact,
          ),
        })),

      deleteContact: (id) =>
        set((state) => ({
          contacts: state.contacts.filter((contact) => contact.id !== id),
          followUps: state.followUps.map((followUp) =>
            followUp.contact_id === id ? { ...followUp, contact_id: null } : followUp,
          ),
          tasks: state.tasks.map((task) => (task.contact_id === id ? { ...task, contact_id: null } : task)),
        })),

      addAssistantMessage: (role, text) => {
        const message: AssistantMessage = {
          id: newId('msg'),
          role,
          text,
          created_at: nowIso(),
        };
        set((state) => ({ assistantMessages: [...state.assistantMessages, message] }));
        return message;
      },

      clearAssistantMessages: () => set({ assistantMessages: [welcomeMessage()] }),

      setSnapshots: (snapshots) => set({ snapshots }),

      addSnapshot: (snapshot) =>
        set((state) => ({
          snapshots: [snapshot, ...state.snapshots.filter((item) => item.id !== snapshot.id)],
        })),

      removeSnapshot: (id) =>
        set((state) => ({ snapshots: state.snapshots.filter((snapshot) => snapshot.id !== id) })),

      setSyncAccount: (account) => set({ syncAccount: account }),

      restoreBackup: (data) => {
        const current = get();
        const restored = normalizePersistedState(data, current);
        for (const reminder of current.reminders) {
          void cancelReminderNotification(reminder.notification_id);
        }
        set({
          profile: restored.profile,
          settings: {
            ...restored.settings,
            // Backup files never contain provider keys.
            stt_key_set: false,
            llm_key_set: false,
          },
          conversations: restored.conversations,
          suggestions: restored.suggestions,
          tasks: restored.tasks,
          meetings: restored.meetings,
          reminders: restored.reminders.map((reminder) => ({ ...reminder, notification_id: null })),
          followUps: restored.followUps,
          contacts: restored.contacts,
          assistantMessages: restored.assistantMessages,
        });
        if (!restored.settings.notifications_enabled) return;
        for (const reminder of restored.reminders) {
          if (reminder.done) continue;
          void scheduleReminderNotification({ ...reminder, notification_id: null }).then((notificationId) => {
            if (!notificationId) return;
            set((state) => ({
              reminders: state.reminders.map((item) =>
                item.id === reminder.id ? { ...item, notification_id: notificationId } : item,
              ),
            }));
          });
        }
      },

      snapshotPayload: () => {
        const state = get();
        return buildSnapshotPayload(state);
      },
    }),
    {
      name: 'avocado-store-v1',
      version: 1,
      storage: createJSONStorage(() => AsyncStorage),
      merge: normalizePersistedState,
      partialize: (state) => ({
        profile: state.profile,
        settings: state.settings,
        conversations: state.conversations,
        suggestions: state.suggestions,
        tasks: state.tasks,
        meetings: state.meetings,
        reminders: state.reminders,
        followUps: state.followUps,
        contacts: state.contacts,
        assistantMessages: state.assistantMessages,
        snapshots: state.snapshots,
        syncAccount: state.syncAccount,
        callSchedule: state.callSchedule,
      }),
      onRehydrateStorage: () => (state) => {
        state?.setHydrated(true);
      },
    },
  ),
);

/** Convenience selectors used across screens. */
export function pendingSuggestions(state: AppStore): CommitmentSuggestion[] {
  return state.suggestions.filter((suggestion) => suggestion.status === 'pending');
}

export function suggestionsForConversation(state: AppStore, conversationId: string): CommitmentSuggestion[] {
  return state.suggestions.filter((suggestion) => suggestion.conversation_id === conversationId);
}

export function conversationTitle(state: AppStore, conversationId: string | null): string {
  if (!conversationId) return 'No source conversation';
  return state.conversations.find((conversation) => conversation.id === conversationId)?.title ?? 'Deleted conversation';
}

export function contactName(state: AppStore, contactId: string | null): string | null {
  if (!contactId) return null;
  return state.contacts.find((contact) => contact.id === contactId)?.name ?? null;
}

export function transcriptFromText(text: string, source: ConversationSource): TranscriptMessage[] {
  const base = Date.now();
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk, index) => ({
      id: `${source}-${index + 1}`,
      speaker: 'Speaker',
      text: chunk,
      at: new Date(base + index * 60000).toISOString(),
    }));
}
