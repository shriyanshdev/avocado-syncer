import * as FileSystem from 'expo-file-system/legacy';

import { STTProvider } from '../types';

export interface AudioFile {
  uri: string;
  name: string;
  type: string;
}

export interface SttConfig {
  provider: STTProvider;
  apiKey: string;
  language?: string;
  /** ElevenLabs Scribe can label speakers. Fish Audio does not. */
  diarize?: boolean;
}

export interface TranscriptSegment {
  speaker: string;
  text: string;
}

export interface TranscriptionResult {
  text: string;
  segments: TranscriptSegment[];
}

export const STT_LABEL: Record<STTProvider, string> = {
  elevenlabs: 'ElevenLabs Scribe',
  fishaudio: 'Fish Audio',
};

const ELEVENLABS_URL = 'https://api.elevenlabs.io/v1/speech-to-text';
const FISH_URL = 'https://api.fish.audio/v1/stt';

export class SttError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = 'SttError';
    this.status = status;
  }
}

function friendlyError(provider: STTProvider, status: number, body: string): string {
  let detail = '';
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    const candidate = parsed.detail ?? parsed.message ?? parsed.error;
    if (typeof candidate === 'string') detail = candidate;
    else if (candidate && typeof candidate === 'object') {
      const nested = candidate as Record<string, unknown>;
      if (typeof nested.message === 'string') detail = nested.message;
    }
  } catch {
    detail = body.slice(0, 200);
  }
  if (status === 401 || status === 403) {
    return `${STT_LABEL[provider]} rejected the API key${detail ? ` (${detail})` : ''}. Check it in Settings.`;
  }
  if (status === 422) {
    return `${STT_LABEL[provider]} could not read this audio file. Try a different recording or format.`;
  }
  if (status === 429) {
    return `${STT_LABEL[provider]} is rate limiting. Wait a moment and try again.`;
  }
  if (status >= 500) {
    return `${STT_LABEL[provider]} had a server error (${status}). Try again shortly.`;
  }
  return detail
    ? `${STT_LABEL[provider]}: ${detail}`
    : `${STT_LABEL[provider]} transcription failed (${status}).`;
}

function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && code ? `${error.message} (${code})` : error.message;
}

function extensionOf(name: string): string {
  const match = name.toLowerCase().match(/\.([a-z0-9]+)$/);
  return match?.[1] ?? 'm4a';
}

function mimeFor(name: string): string {
  switch (extensionOf(name)) {
    case 'mp3':
      return 'audio/mpeg';
    case 'wav':
      return 'audio/wav';
    case 'ogg':
    case 'oga':
      return 'audio/ogg';
    case 'webm':
      return 'audio/webm';
    case 'flac':
      return 'audio/flac';
    case 'mp4':
      return 'audio/mp4';
    case 'aac':
      return 'audio/aac';
    default:
      return 'audio/m4a';
  }
}

function ensureFile(file: AudioFile): AudioFile {
  const name = file.name.trim() || `recording-${Date.now()}.m4a`;
  return { uri: file.uri, name, type: file.type || mimeFor(name) };
}

interface UploadResponse {
  status: number;
  body: string;
}

function isScopeError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /isn't readable|doesn't have permission|not readable|Location .* isn't|Directory for|Invalid Uri|unsupported scheme/i.test(
    message,
  );
}

function isContentUri(uri: string): boolean {
  return /^content:\/\//i.test(uri);
}

async function uploadWithXhr(
  url: string,
  file: AudioFile,
  fieldName: string,
  headers: Record<string, string>,
  parameters: Record<string, string>,
): Promise<UploadResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.timeout = 5 * 60 * 1000;
    Object.entries(headers).forEach(([key, value]) => xhr.setRequestHeader(key, value));
    xhr.onload = () => resolve({ status: xhr.status, body: xhr.responseText });
    xhr.onerror = () => reject(new Error('Network request failed.'));
    xhr.ontimeout = () => reject(new Error('The upload timed out.'));

    const body = new FormData();
    Object.entries(parameters).forEach(([key, value]) => body.append(key, value));
    body.append(fieldName, {
      uri: file.uri,
      name: file.name,
      type: file.type,
    } as unknown as Blob);
    xhr.send(body);
  });
}

async function uploadFile(
  url: string,
  file: AudioFile,
  fieldName: string,
  headers: Record<string, string>,
  parameters: Record<string, string>,
): Promise<UploadResponse> {
  // SAF document URIs are content:// URIs. Native file-system upload tries to
  // turn them into a file path, so let React Native's networking layer stream
  // them through Android's content resolver instead. DocumentPicker files in
  // Expo Go live in a cache directory outside the experience sandbox; the
  // native uploader rejects them, so send those through XHR directly.
  if (isContentUri(file.uri) || /\/DocumentPicker\//i.test(file.uri)) {
    return uploadWithXhr(url, file, fieldName, headers, parameters);
  }
  try {
    const info = await FileSystem.getInfoAsync(file.uri);
    if (!info.exists) {
      throw new SttError('The audio file is no longer on this phone. Record or choose it again.');
    }
    const response = await FileSystem.uploadAsync(url, file.uri, {
      httpMethod: 'POST',
      uploadType: FileSystem.FileSystemUploadType.MULTIPART,
      fieldName,
      mimeType: file.type,
      headers,
      parameters,
    });
    return { status: response.status, body: response.body };
  } catch (error) {
    if (error instanceof SttError) throw error;
    if (!isScopeError(error)) throw error;
    // Expo Go keeps DocumentPicker files outside the experience sandbox, so
    // native file-system uploads reject them. XMLHttpRequest uses React Native's
    // networking layer, which reads them through Android's content resolver.
    console.warn('[Avocado] native upload cannot read this file; retrying with XMLHttpRequest', error);
    return uploadWithXhr(url, file, fieldName, headers, parameters);
  }
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function speakerLabel(value: unknown, index: number): string {
  const raw = String(value ?? '').trim();
  const digit = raw.match(/\d+/)?.[0];
  if (digit) return `Speaker ${Number(digit) + 1}`;
  if (raw && !/^(?:unknown|none|null)$/i.test(raw)) {
    return /^speaker\b/i.test(raw) ? raw : `Speaker ${raw}`;
  }
  return `Speaker ${index + 1}`;
}

function joinWordPieces(pieces: string[]): string {
  let out = '';
  for (const piece of pieces) {
    const value = piece.trim();
    if (!value) continue;
    if (!out) out = value;
    else if (/^[.,!?;:%)]/.test(value)) out += value;
    else if (/[([{]$/.test(out)) out += value;
    else out += ` ${value}`;
  }
  return out.replace(/\s+/g, ' ').trim();
}

function groupWords(words: unknown[]): TranscriptSegment[] {
  const groups: Array<{ speaker: string; pieces: string[] }> = [];
  for (const item of words) {
    const record = recordOf(item);
    if (!record) continue;
    const text = textOf(record.text);
    if (!text) continue;
    const rawSpeaker = record.speaker_id ?? record.speaker ?? record.speaker_label;
    if (rawSpeaker === undefined || rawSpeaker === null) return [];
    const label = speakerLabel(rawSpeaker, groups.length);
    const last = groups[groups.length - 1];
    if (last && last.speaker === label) last.pieces.push(text);
    else groups.push({ speaker: label, pieces: [text] });
  }
  return groups
    .map((group) => ({ speaker: group.speaker, text: joinWordPieces(group.pieces) }))
    .filter((segment) => segment.text.length > 0);
}

function segmentsFrom(data: Record<string, unknown>): TranscriptSegment[] {
  const direct = data.utterances ?? data.segments;
  if (Array.isArray(direct)) {
    const segments = direct.flatMap((item, index) => {
      const record = recordOf(item);
      if (!record) return [];
      const text = textOf(record.text) || textOf(record.transcript);
      if (!text) return [];
      const rawSpeaker = record.speaker_id ?? record.speaker ?? record.speaker_label ?? record.channel;
      return [{ speaker: speakerLabel(rawSpeaker, index), text }];
    });
    if (segments.length > 0) return segments;
  }
  if (Array.isArray(data.words)) return groupWords(data.words);
  return [];
}

function parseTranscription(body: string, provider: STTProvider, diarize: boolean): TranscriptionResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body) as unknown;
  } catch {
    throw new SttError(`${STT_LABEL[provider]} returned an unreadable response.`);
  }
  const data = recordOf(parsed) ?? {};
  const plain = textOf(data.text) || textOf(data.transcript);
  const segments = diarize && provider === 'elevenlabs' ? segmentsFrom(data) : [];
  if (segments.length > 0) {
    const joined = segments.map((segment) => segment.text).join('\n').trim();
    return { text: joined || plain, segments };
  }
  if (!plain) throw new SttError('The transcript came back empty. Try a clearer recording.');
  return { text: plain, segments: [] };
}

export async function transcribeAudioDetailed(
  file: AudioFile,
  config: SttConfig,
): Promise<TranscriptionResult> {
  const apiKey = config.apiKey.trim();
  if (!apiKey) throw new SttError(`Add your ${STT_LABEL[config.provider]} API key in Settings.`);
  if (!file.uri) throw new SttError('The audio file is missing.');

  const safe = ensureFile(file);
  const label = STT_LABEL[config.provider];

  try {
    if (config.provider === 'elevenlabs') {
      const parameters: Record<string, string> = { model_id: 'scribe_v1' };
      if (config.language) parameters.language_code = config.language;
      if (config.diarize) parameters.diarize = 'true';
      const response = await uploadFile(
        ELEVENLABS_URL,
        safe,
        'file',
        { 'xi-api-key': apiKey, Accept: 'application/json' },
        parameters,
      );
      if (response.status < 200 || response.status >= 300) {
        throw new SttError(
          friendlyError(config.provider, response.status, response.body),
          response.status,
        );
      }
      return parseTranscription(response.body, config.provider, Boolean(config.diarize));
    }

    const parameters: Record<string, string> = { model: 'transcribe-1-pro' };
    if (config.language) parameters.language = config.language;
    const response = await uploadFile(
      FISH_URL,
      safe,
      'audio',
      { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      parameters,
    );
    if (response.status < 200 || response.status >= 300) {
      throw new SttError(
        friendlyError(config.provider, response.status, response.body),
        response.status,
      );
    }
    return parseTranscription(response.body, config.provider, false);
  } catch (error) {
    if (error instanceof SttError) {
      console.warn(`[Avocado] ${label} request failed (${error.status || 'network'}): ${error.message}`);
      throw error;
    }
    const detail = describeError(error);
    console.error(`[Avocado] ${label} upload failed:`, error);
    throw new SttError(
      `Could not reach ${label}${detail ? ` (${detail})` : ''}. Check your internet connection and API key, then try again.`,
    );
  }
}

export async function transcribeAudio(file: AudioFile, config: SttConfig): Promise<string> {
  const result = await transcribeAudioDetailed(file, config);
  return result.text;
}
