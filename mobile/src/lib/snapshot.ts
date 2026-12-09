import {
  AssistantMessage,
  CommitmentSuggestion,
  Contact,
  Conversation,
  DeviceInfo,
  FollowUp,
  Meeting,
  Profile,
  Reminder,
  Settings,
  SnapshotMeta,
  Task,
} from '../types';
import { stripCredentials } from './validation';

export const SNAPSHOT_SCHEMA_VERSION = 1;

export interface SnapshotSettings {
  stt_provider: string;
  llm_provider: string;
  llm_model: string;
  recording_enabled: boolean;
  call_filter_mode: string;
  excluded_callers: Array<{ name: string; phone: string }>;
  notifications_enabled: boolean;
}

export interface SnapshotConversation {
  id: string;
  title: string;
  source: string;
  started_at: string;
  duration_sec: number;
  participants: string[];
  summary: string;
  transcript: Array<{ id: string; speaker: string; text: string; at: string }>;
  caller_name?: string;
  caller_phone?: string;
}

export interface SnapshotPayload {
  schema_version: number;
  exported_at: string;
  user: { name: string; timezone: string };
  settings: SnapshotSettings;
  conversations: SnapshotConversation[];
  suggestions: CommitmentSuggestion[];
  tasks: Task[];
  meetings: Meeting[];
  reminders: Reminder[];
  followups: FollowUp[];
  contacts: Contact[];
  assistant_messages: AssistantMessage[];
  counts: Record<string, number>;
}

export interface SnapshotSource {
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
  device?: DeviceInfo;
}

export function snapshotCounts(source: SnapshotSource): Record<string, number> {
  return {
    conversations: source.conversations.length,
    transcript_messages: source.conversations.reduce((sum, c) => sum + (Array.isArray(c.transcript) ? c.transcript.length : 0), 0),
    suggestions: source.suggestions.length,
    pending_suggestions: source.suggestions.filter((s) => s.status === 'pending').length,
    tasks: source.tasks.length,
    open_tasks: source.tasks.filter((t) => !t.done).length,
    meetings: source.meetings.length,
    reminders: source.reminders.length,
    open_reminders: source.reminders.filter((r) => !r.done).length,
    followups: source.followUps.length,
    open_followups: source.followUps.filter((f) => !f.done).length,
    contacts: source.contacts.length,
    assistant_messages: source.assistantMessages.length,
  };
}

/**
 * Builds the exact upload payload. This is deliberately explicit rather than
 * spreading store state: API keys live in SecureStore and must never ride along
 * by accident. A final stripCredentials pass is belt-and-braces.
 */
export function buildSnapshotPayload(source: SnapshotSource, now: Date = new Date()): SnapshotPayload {
  const conversations: SnapshotConversation[] = source.conversations.map((conversation) => ({
    id: conversation.id,
    title: conversation.title,
    source: conversation.source,
    started_at: conversation.started_at,
    duration_sec: conversation.duration_sec,
    participants: [...conversation.participants],
    summary: conversation.summary,
    transcript: (Array.isArray(conversation.transcript) ? conversation.transcript : []).map((message) => ({
      id: message.id,
      speaker: message.speaker,
      text: message.text,
      at: message.at,
    })),
    ...(conversation.caller_name ? { caller_name: conversation.caller_name } : {}),
    ...(conversation.caller_phone ? { caller_phone: conversation.caller_phone } : {}),
  }));

  const suggestions = source.suggestions.map((suggestion) => ({
    id: suggestion.id,
    conversation_id: suggestion.conversation_id,
    type: suggestion.type,
    title: suggestion.title,
    detail: suggestion.detail,
    due_at: suggestion.due_at,
    starts_at: suggestion.starts_at,
    ends_at: suggestion.ends_at,
    contact_name: suggestion.contact_name,
    phone: suggestion.phone,
    email: suggestion.email,
    company: suggestion.company,
    participants: [...suggestion.participants],
    confidence: suggestion.confidence,
    ambiguities: [...suggestion.ambiguities],
    source_message_ids: [...suggestion.source_message_ids],
    status: suggestion.status,
    created_at: suggestion.created_at,
    decided_at: suggestion.decided_at,
    target_id: suggestion.target_id,
  }));

  const tasks = source.tasks.map((task) => ({ ...task }));
  const meetings = source.meetings.map((meeting) => ({ ...meeting, participants: [...meeting.participants] }));
  const reminders = source.reminders.map((reminder) => ({ ...reminder }));
  const followups = source.followUps.map((followUp) => ({ ...followUp }));
  const contacts = source.contacts.map((contact) => ({ ...contact }));
  const assistant_messages = source.assistantMessages.map((message) => ({ ...message }));

  const payload: SnapshotPayload = {
    schema_version: SNAPSHOT_SCHEMA_VERSION,
    exported_at: now.toISOString(),
    user: {
      name: source.profile.name,
      timezone: source.profile.timezone,
    },
    settings: {
      stt_provider: source.settings.stt_provider,
      llm_provider: source.settings.llm_provider,
      llm_model: source.settings.llm_model,
      recording_enabled: source.settings.recording_enabled,
      call_filter_mode: source.settings.call_filter_mode,
      excluded_callers: source.settings.excluded_callers.map((rule) => ({
        name: rule.name,
        phone: rule.phone,
      })),
      notifications_enabled: source.settings.notifications_enabled,
    },
    conversations,
    suggestions,
    tasks,
    meetings,
    reminders,
    followups,
    contacts,
    assistant_messages,
    counts: snapshotCounts(source),
  };

  return stripCredentials(payload);
}

export function snapshotSummary(snapshots: SnapshotMeta[]): string {
  if (snapshots.length === 0) return 'No snapshots yet';
  return `${snapshots.length} snapshot${snapshots.length === 1 ? '' : 's'} on the server`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
