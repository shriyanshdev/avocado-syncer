import { Contact, Conversation, TranscriptMessage } from '../types';
import { useStore } from '../store/useStore';
import { getLlmKey, getSttKey } from './secure';
import { transcribeAudioDetailed, TranscriptionResult } from './stt';
import { extractCommitments, LLM_PROVIDERS, summarizeConversation } from './llm';
import { listCallRecordings, CallRecordingFile } from './callFolder';
import {
  buildCallerContext,
  CallerDetails,
  parseCallFileName,
  parseCallStartedAt,
} from './callRecordings';
import { checkCallFilter } from './exclusions';
import { newId, nowIso } from './id';
import { STT_LABEL } from './stt';

export interface ProcessedCall {
  conversation: Conversation;
  suggestionCount: number;
  notes: string[];
}

export interface FailedCall {
  fileName: string;
  error: string;
}

export interface BatchResult {
  folderName: string;
  total: number;
  processed: ProcessedCall[];
  skipped: number;
  excluded: number;
  failed: FailedCall[];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function mimeForCallFile(name: string): string {
  switch (name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1]) {
    case 'mp3':
      return 'audio/mpeg';
    case 'wav':
      return 'audio/wav';
    case 'ogg':
    case 'oga':
    case 'opus':
      return 'audio/ogg';
    case 'webm':
      return 'audio/webm';
    case 'flac':
      return 'audio/flac';
    case 'aac':
      return 'audio/aac';
    case 'amr':
      return 'audio/amr';
    case '3gp':
    case '3gpp':
      return 'audio/3gpp';
    case 'mp4':
      return 'audio/mp4';
    case 'm4a':
    case 'm4b':
      return 'audio/m4a';
    case 'caf':
      return 'audio/x-caf';
    default:
      return 'audio/m4a';
  }
}

function splitTranscript(text: string, speaker: string, startedAt: string): TranscriptMessage[] {
  const clean = text.replace(/\r\n?/g, '\n').trim();
  if (!clean) return [];
  const base = new Date(startedAt).getTime();
  return clean
    .split(/\n{2,}/)
    .flatMap((paragraph) => {
      if (paragraph.length <= 600) return [paragraph.trim()];
      const sentences = paragraph.match(/[^.!?]+[.!?]+|\S[^.!?]*$/g) ?? [paragraph];
      const chunks: string[] = [];
      let buffer = '';
      sentences.forEach((sentence) => {
        if ((buffer + sentence).length > 440 && buffer) {
          chunks.push(buffer.trim());
          buffer = sentence;
        } else {
          buffer += sentence;
        }
      });
      if (buffer.trim()) chunks.push(buffer.trim());
      return chunks;
    })
    .filter(Boolean)
    .map((paragraph, index) => ({
      id: newId('msg'),
      speaker,
      text: paragraph,
      at: new Date(base + index * 30000).toISOString(),
    }));
}

function messagesFromTranscription(
  result: TranscriptionResult,
  startedAt: string,
): TranscriptMessage[] {
  if (result.segments.length > 0) {
    const base = new Date(startedAt).getTime();
    return result.segments.map((segment, index) => ({
      id: newId('msg'),
      speaker: segment.speaker,
      text: segment.text,
      at: new Date(base + index * 30000).toISOString(),
    }));
  }
  return splitTranscript(result.text, 'Speaker', startedAt);
}

function findContactForCaller(
  contacts: Contact[],
  name: string,
  phone: string,
): Contact | undefined {
  const digits = phone.replace(/\D+/g, '');
  if (digits.length >= 7) {
    const byPhone = contacts.find((contact) => {
      const other = contact.phone.replace(/\D+/g, '');
      return (
        other.length >= 7 &&
        (other === digits || other.endsWith(digits) || digits.endsWith(other))
      );
    });
    if (byPhone) return byPhone;
  }

  if (!name || name === 'Unknown caller') return undefined;
  const target = name.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!target) return undefined;

  // A name-only recording is best matched by name. When the recording has a
  // different usable number, merge only with a same-name contact that has no
  // phone yet, so two different people who share a name stay separate.
  return contacts.find((contact) => {
    if (contact.name.trim().toLowerCase().replace(/\s+/g, ' ') !== target) return false;
    if (!digits) return true;
    return !contact.phone.replace(/\D+/g, '');
  });
}

/**
 * Transcribes one recorder file, saves the conversation, then sends the current
 * transcript plus earlier calls with the same caller to the configured LLM.
 * The file is never deleted; it belongs to the phone's recorder.
 */
export async function importCallRecording(file: CallRecordingFile): Promise<ProcessedCall> {
  const state = useStore.getState();
  const { settings, profile, contacts } = state;

  const parsed = parseCallFileName(file.name);
  const name = parsed.name;
  const phone = parsed.phone;
  const matchedContact = findContactForCaller(contacts, name, phone);
  const callerName = name !== 'Unknown caller' ? name : matchedContact?.name || 'Unknown caller';
  const callerPhone = phone || matchedContact?.phone || '';
  const displayPhone = parsed.displayPhone || (callerPhone
    ? `00${callerPhone.replace(/\D+/g, '').slice(-10)}xx`
    : '');
  const caller: CallerDetails = {
    name: callerName,
    phone: callerPhone,
    displayPhone,
  };

  const sttKey = await getSttKey(settings.stt_provider);
  if (!sttKey) {
    throw new Error(`Add your ${STT_LABEL[settings.stt_provider]} API key in Settings first.`);
  }

  const startedAt = parseCallStartedAt(file.name, nowIso());
  const transcription = await transcribeAudioDetailed(
    { uri: file.uri, name: file.name, type: mimeForCallFile(file.name) },
    {
      provider: settings.stt_provider,
      apiKey: sttKey,
      diarize: settings.diarize_recordings,
    },
  );

  const transcript = messagesFromTranscription(transcription, startedAt);
  if (transcript.length === 0) {
    throw new Error('The transcript came back empty. The recorder file may be silent or corrupted.');
  }

  const titleName = callerName !== 'Unknown caller'
    ? callerName
    : displayPhone || 'unknown number';
  const participants = Array.from(
    new Set([profile.name.trim() || 'Me', callerName !== 'Unknown caller' ? callerName : 'Caller']),
  );

  const conversation = useStore.getState().addConversation({
    title: `Call with ${titleName}`,
    source: 'recording',
    started_at: startedAt,
    duration_sec: 0,
    participants,
    summary: '',
    transcript,
    caller_name: callerName,
    caller_phone: callerPhone,
    import_key: file.importKey,
  });

  if (callerName !== 'Unknown caller' && !matchedContact) {
    const created = useStore.getState().addContact({
      name: callerName,
      phone: callerPhone,
      last_contact_at: startedAt,
    });
    useStore.getState().updateContact(created.id, { last_contact_at: startedAt });
  } else if (matchedContact) {
    useStore.getState().updateContact(matchedContact.id, {
      last_contact_at: startedAt,
      ...(callerPhone && !matchedContact.phone.trim() ? { phone: callerPhone } : {}),
    });
  }

  const notes: string[] = [];
  const llmKey = await getLlmKey(settings.llm_provider);
  const requiresKey = LLM_PROVIDERS[settings.llm_provider].requiresKey;
  if (requiresKey && !llmKey) {
    notes.push('Transcript saved. Add an LLM key in Settings to summarize and extract commitments.');
    return { conversation, suggestionCount: 0, notes };
  }

  const earlierContext = buildCallerContext(
    useStore.getState().conversations,
    caller,
    conversation.id,
  );
  const llmConfig = {
    provider: settings.llm_provider,
    apiKey: llmKey ?? '',
    model: settings.llm_model,
  };

  try {
    const summary = await summarizeConversation(conversation, llmConfig, earlierContext);
    useStore.getState().updateConversation(conversation.id, { summary });
  } catch (error) {
    console.warn('[Avocado] summary skipped:', error);
    notes.push(`Summary skipped: ${errorMessage(error)}`);
  }

  let suggestionCount = 0;
  try {
    const outcome = await extractCommitments(conversation, llmConfig, {
      timezone: profile.timezone,
      earlierContext,
    });
    if (outcome.result.suggestions.length > 0) {
      useStore.getState().addSuggestions(conversation.id, outcome.result.suggestions);
      suggestionCount = outcome.result.suggestions.length;
    } else {
      notes.push(outcome.result.errors[0] ?? 'No commitments were found. The transcript is saved.');
    }
  } catch (error) {
    console.warn('[Avocado] extraction skipped:', error);
    notes.push(`Extraction skipped: ${errorMessage(error)}`);
  }

  return { conversation, suggestionCount, notes };
}

async function runScan(folderUri: string, maxFiles: number, recursive: boolean): Promise<BatchResult> {
  const state = useStore.getState();
  const files = await listCallRecordings(folderUri, { recursive });
  const imported = new Set(
    state.conversations
      .map((conversation) => conversation.import_key)
      .filter((key): key is string => Boolean(key)),
  );
  const seen = new Set<string>();
  const fresh = files.filter((file) => {
    if (imported.has(file.importKey) || seen.has(file.importKey)) return false;
    seen.add(file.importKey);
    return true;
  });
  const batch = fresh.slice(0, Math.max(1, maxFiles));

  const result: BatchResult = {
    folderName: state.settings.call_recording_folder_name || 'call recordings',
    total: fresh.length,
    processed: [],
    skipped: files.length - fresh.length,
    excluded: 0,
    failed: [],
  };

  if (batch.length === 0) return result;

  const sttKey = await getSttKey(state.settings.stt_provider);
  if (!sttKey) {
    throw new Error(`Add your ${STT_LABEL[state.settings.stt_provider]} API key in Settings first.`);
  }

  for (const file of batch) {
    const parsed = parseCallFileName(file.name);
    const live = useStore.getState();
    const matched = findContactForCaller(live.contacts, parsed.name, parsed.phone);
    const exclusionName = parsed.name !== 'Unknown caller' ? parsed.name : matched?.name || parsed.name;
    const exclusionPhone = parsed.phone || matched?.phone || '';
    if (
      !checkCallFilter(
        { name: exclusionName, phone: exclusionPhone },
        live.settings.call_filter_mode,
        live.settings.excluded_callers,
      ).allowed
    ) {
      result.excluded += 1;
      continue;
    }
    try {
      result.processed.push(await importCallRecording(file));
    } catch (error) {
      result.failed.push({ fileName: file.name, error: errorMessage(error) });
    }
  }
  return result;
}

let activeScan: Promise<BatchResult> | null = null;

/**
 * Scans the chosen folder and imports every new call. Concurrent callers share
 * one scan so a foreground event cannot transcribe the same file twice.
 */
export function scanCallRecordings(
  folderUri?: string,
  options: { maxFiles?: number; recursive?: boolean } = {},
): Promise<BatchResult> {
  if (activeScan) return activeScan;
  const state = useStore.getState();
  const uri = folderUri || state.settings.call_recording_folder_uri;
  if (!uri) {
    return Promise.reject(
      new Error('Choose the folder where your phone recorder saves calls in Settings first.'),
    );
  }
  const recursive = options.recursive ?? state.settings.recursive_call_scan;
  activeScan = runScan(uri, options.maxFiles ?? 25, recursive).finally(() => {
    activeScan = null;
  });
  return activeScan;
}
