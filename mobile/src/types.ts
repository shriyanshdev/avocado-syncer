/** Domain types shared by the store, providers, sync and export. */

export type STTProvider = 'elevenlabs' | 'fishaudio';

export type LLMProvider =
  | 'openai'
  | 'gemini'
  | 'anthropic'
  | 'groq'
  | 'openrouter'
  | 'deepseek'
  | 'mistral'
  | 'xai'
  | 'ollama';

export type ConversationSource = 'recording' | 'audio_upload' | 'whatsapp' | 'email' | 'paste';

export const CONVERSATION_SOURCE_LABEL: Record<ConversationSource, string> = {
  recording: 'Call recording',
  audio_upload: 'Audio upload',
  whatsapp: 'WhatsApp',
  email: 'Email',
  paste: 'Pasted chat',
};

export interface Profile {
  name: string;
  timezone: string;
  email: string;
}

export interface CallExclusion {
  id: string;
  name: string;
  phone: string;
}

/** How the caller list is applied to recordings and manual recording. */
export type CallFilterMode = 'off' | 'exclude' | 'include';

export interface Settings {
  stt_provider: STTProvider;
  llm_provider: LLMProvider;
  /** Empty means the provider's default model is used. */
  llm_model: string;
  recording_enabled: boolean;
  /** No restrictions, skip listed callers, or only allow listed callers. */
  call_filter_mode: CallFilterMode;
  /** Rules used by call_filter_mode. The historical field name is kept for sync/backup compatibility. */
  excluded_callers: CallExclusion[];
  notifications_enabled: boolean;
  sync_server_url: string;
  schedule_sync_link: string;
  /** SAF tree URI of the folder where the phone recorder saves calls. */
  call_recording_folder_uri: string;
  call_recording_folder_name: string;
  /** Scan the folder whenever the app comes to the foreground. */
  auto_import_call_recordings: boolean;
  /** Also try to scan subfolders (best effort; Android SAF may hide them). */
  recursive_call_scan: boolean;
  /** Ask ElevenLabs Scribe to label who spoke. */
  diarize_recordings: boolean;
  /** Whether a key currently exists in SecureStore. Never the key itself. */
  stt_key_set: boolean;
  llm_key_set: boolean;
}

export interface TranscriptMessage {
  id: string;
  speaker: string;
  text: string;
  at: string;
}

export interface Conversation {
  id: string;
  title: string;
  source: ConversationSource;
  started_at: string;
  duration_sec: number;
  participants: string[];
  summary: string;
  transcript: TranscriptMessage[];
  /** Set for recordings imported from a recorder folder. */
  caller_name?: string;
  caller_phone?: string;
  /** Stable key used to avoid importing the same file twice. */
  import_key?: string;
  created_at: string;
  updated_at: string;
}

export type SuggestionType = 'task' | 'meeting' | 'reminder' | 'follow_up' | 'contact_update';

export interface ScheduleItem {
  id: string;
  kind: Exclude<SuggestionType, 'contact_update'>;
  title: string;
  detail: string;
  start: string | null;
  end: string | null;
  done: boolean;
  source: 'mobile' | 'call';
}

export type SuggestionStatus = 'pending' | 'approved' | 'rejected';

export interface CommitmentSuggestion {
  id: string;
  conversation_id: string;
  type: SuggestionType;
  title: string;
  detail: string;
  due_at: string | null;
  starts_at: string | null;
  ends_at: string | null;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  company: string | null;
  participants: string[];
  confidence: number;
  ambiguities: string[];
  source_message_ids: string[];
  status: SuggestionStatus;
  created_at: string;
  decided_at: string | null;
  target_id: string | null;
}

export interface Task {
  id: string;
  title: string;
  detail: string;
  due_at: string | null;
  done: boolean;
  conversation_id: string | null;
  contact_id: string | null;
  created_at: string;
  completed_at: string | null;
}

export type MeetingStatus = 'scheduled' | 'done';

export interface Meeting {
  id: string;
  title: string;
  detail: string;
  starts_at: string;
  ends_at: string;
  participants: string[];
  conversation_id: string | null;
  status: MeetingStatus;
  created_at: string;
}

export interface Reminder {
  id: string;
  title: string;
  detail: string;
  due_at: string;
  done: boolean;
  conversation_id: string | null;
  notification_id: string | null;
  created_at: string;
}

export interface FollowUp {
  id: string;
  title: string;
  detail: string;
  due_at: string;
  done: boolean;
  contact_id: string | null;
  conversation_id: string | null;
  created_at: string;
}

export interface Contact {
  id: string;
  name: string;
  phone: string;
  email: string;
  company: string;
  notes: string;
  last_contact_at: string | null;
  created_at: string;
  updated_at: string;
}

export type AssistantRole = 'user' | 'assistant';

export interface AssistantMessage {
  id: string;
  role: AssistantRole;
  text: string;
  created_at: string;
}

export interface DeviceInfo {
  platform: string;
  app_version: string;
  name: string;
}

export interface SnapshotMeta {
  id: string;
  created_at: string;
  size_bytes: number;
  checksum: string;
  schema_version: number;
  device?: DeviceInfo;
  encrypted?: boolean;
}

export interface SyncAccount {
  id: string;
  email: string;
  display_name: string;
  created_at?: string;
}

export interface AuthUser {
  id: string;
  email: string;
  display_name: string;
  created_at: string;
}

export interface AuthSession {
  access_token: string;
  refresh_token: string;
  token_type: 'bearer';
  expires_in: number;
  user: AuthUser;
}

export interface SyncTokens {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_at: number;
}

/** Input accepted by the store when suggestions are added after extraction. */
export interface NewSuggestionInput {
  type: SuggestionType;
  title: string;
  detail?: string | null;
  due_at?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  contact_name?: string | null;
  phone?: string | null;
  email?: string | null;
  company?: string | null;
  participants?: string[];
  confidence?: number;
  ambiguities?: string[];
  source_message_ids?: string[];
}

export interface ApproveResult {
  ok: boolean;
  message: string;
  targetId?: string;
  contactId?: string;
  conflicts?: Meeting[];
}

/** A validated extraction item, before it becomes a stored suggestion. */
export interface ExtractedSuggestion {
  type: SuggestionType;
  title: string;
  detail: string;
  due_at: string | null;
  starts_at: string | null;
  ends_at: string | null;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  company: string | null;
  participants: string[];
  confidence: number;
  ambiguities: string[];
  source_message_ids: string[];
}
