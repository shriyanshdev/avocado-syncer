import { gcm } from '@noble/ciphers/aes.js';
import { pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import * as Clipboard from 'expo-clipboard';
import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';

import {
  AssistantMessage,
  CommitmentSuggestion,
  Contact,
  Conversation,
  FollowUp,
  Meeting,
  Profile,
  Reminder,
  Settings,
  Task,
} from '../types';
import { nowIso } from './id';
import { base64ToBytes } from './whatsapp';
import { decodeBytes } from './email';

const BACKUP_FORMAT = 'avocado-backup';
const BACKUP_VERSION = 1;
const ITERATIONS = 150000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const AAD = new Uint8Array([0x61, 0x76, 0x6f, 0x63, 0x61, 0x64, 0x6f, 0x2d, 0x62, 0x61, 0x6b]);

export interface BackupData {
  app: 'avocado';
  data_version: number;
  created_at: string;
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
}

export interface BackupSource {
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
}

export interface EncryptedBackup {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
  created_at: string;
  hint: string;
}

export interface BackupExportResult {
  mode: 'shared' | 'saved' | 'clipboard';
  fileName: string;
  uri?: string;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: Uint8Array): string {
  let result = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index] ?? 0;
    const second = bytes[index + 1] ?? 0;
    const third = bytes[index + 2] ?? 0;
    const chunk = (first << 16) | (second << 8) | third;
    result += B64[(chunk >> 18) & 63];
    result += B64[(chunk >> 12) & 63];
    result += index + 1 < bytes.length ? B64[(chunk >> 6) & 63] : '=';
    result += index + 2 < bytes.length ? B64[chunk & 63] : '=';
  }
  return result;
}

function utf8Bytes(text: string): Uint8Array {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function arrayField(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** Keeps secrets out: keys live in SecureStore and sync tokens are never included. */
export function buildBackupData(source: BackupSource): BackupData {
  return {
    app: 'avocado',
    data_version: 1,
    created_at: nowIso(),
    profile: source.profile,
    settings: source.settings,
    conversations: source.conversations,
    suggestions: source.suggestions,
    tasks: source.tasks,
    meetings: source.meetings,
    reminders: source.reminders,
    followUps: source.followUps,
    contacts: source.contacts,
    assistantMessages: source.assistantMessages,
  };
}

function validateBackup(value: unknown): BackupData {
  const record = recordOf(value);
  if (!record || record.app !== 'avocado' || record.data_version !== 1) {
    throw new Error('That file is not an Avocado backup.');
  }
  if (!recordOf(record.profile) || !recordOf(record.settings)) {
    throw new Error('The backup is missing its profile or settings.');
  }
  return {
    ...(record as unknown as BackupData),
    conversations: arrayField(record.conversations) as Conversation[],
    suggestions: arrayField(record.suggestions) as CommitmentSuggestion[],
    tasks: arrayField(record.tasks) as Task[],
    meetings: arrayField(record.meetings) as Meeting[],
    reminders: arrayField(record.reminders) as Reminder[],
    followUps: arrayField(record.followUps) as FollowUp[],
    contacts: arrayField(record.contacts) as Contact[],
    assistantMessages: arrayField(record.assistantMessages) as AssistantMessage[],
  };
}

export async function encryptBackup(data: BackupData, password: string): Promise<string> {
  if (password.length < 8) throw new Error('Use a backup password with at least 8 characters.');
  const salt = Crypto.getRandomBytes(SALT_BYTES);
  const iv = Crypto.getRandomBytes(IV_BYTES);
  const key = await pbkdf2Async(sha256, utf8Bytes(password), salt, {
    c: ITERATIONS,
    dkLen: 32,
  });
  const cipher = gcm(key, iv, AAD);
  const ciphertext = cipher.encrypt(utf8Bytes(JSON.stringify(data)));
  const envelope: EncryptedBackup = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    kdf: 'PBKDF2-SHA256',
    iterations: ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(ciphertext),
    created_at: nowIso(),
    hint: 'Avocado encrypted local backup',
  };
  return JSON.stringify(envelope, null, 2);
}

export async function decryptBackup(fileText: string, password: string): Promise<BackupData> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fileText);
  } catch {
    throw new Error('That backup file is not readable JSON.');
  }
  const envelope = recordOf(parsed);
  if (!envelope || envelope.format !== BACKUP_FORMAT || envelope.version !== BACKUP_VERSION) {
    throw new Error('That file is not an Avocado encrypted backup.');
  }
  const iterations = typeof envelope.iterations === 'number' ? envelope.iterations : ITERATIONS;
  const salt = base64ToBytes(String(envelope.salt ?? ''));
  const iv = base64ToBytes(String(envelope.iv ?? ''));
  const ciphertext = base64ToBytes(String(envelope.ciphertext ?? ''));
  if (salt.length < 8 || iv.length !== IV_BYTES || ciphertext.length < 16) {
    throw new Error('The backup payload is incomplete.');
  }
  if (password.length < 1) throw new Error('Enter the backup password.');
  try {
    const key = await pbkdf2Async(sha256, utf8Bytes(password), salt, {
      c: Math.min(1_000_000, Math.max(10_000, Math.floor(iterations))),
      dkLen: 32,
    });
    const plaintext = gcm(key, iv, AAD).decrypt(ciphertext);
    return validateBackup(JSON.parse(decodeBytes(plaintext)));
  } catch {
    throw new Error('Wrong password or damaged backup. Nothing was changed.');
  }
}

export async function exportEncryptedBackup(
  source: BackupSource,
  password: string,
): Promise<BackupExportResult> {
  const fileName = `avocado-backup-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.avocado`;
  const json = await encryptBackup(buildBackupData(source), password);
  const directory = FileSystem.documentDirectory;
  if (!directory) {
    await Clipboard.setStringAsync(json);
    return { mode: 'clipboard', fileName };
  }
  const uri = `${directory}${fileName}`;
  await FileSystem.writeAsStringAsync(uri, json, { encoding: FileSystem.EncodingType.UTF8 });
  try {
    const available = await Sharing.isAvailableAsync();
    if (available) {
      await Sharing.shareAsync(uri, {
        mimeType: 'application/octet-stream',
        dialogTitle: 'Save Avocado backup',
        UTI: 'public.data',
      });
      return { mode: 'shared', fileName, uri };
    }
  } catch {
    return { mode: 'saved', fileName, uri };
  }
  await Clipboard.setStringAsync(json);
  return { mode: 'clipboard', fileName, uri };
}
