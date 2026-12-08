import { Conversation } from '../types';
import { nameMatches, normalizePhone, phoneMatches } from './exclusions';
import { truncate } from './id';

export interface ParsedCaller {
  name: string;
  phone: string;
  displayPhone: string;
}

export interface CallerDetails {
  name: string;
  phone: string;
  displayPhone: string;
}

const AUDIO_EXTENSIONS = new Set([
  'm4a',
  'mp3',
  'wav',
  'ogg',
  'oga',
  'opus',
  'webm',
  'flac',
  'aac',
  'amr',
  '3gp',
  '3gpp',
  'mp4',
  'm4b',
  'caf',
]);

const DATE_PATTERNS: RegExp[] = [
  /\b20\d{2}[-_.]?(?:0[1-9]|1[0-2])[-_.]?(?:0[1-9]|[12]\d|3[01])[T _-]?(?:[01]?\d|2[0-3])[-_.:]?[0-5]\d[-_.:]?[0-5]\d\b/g,
  /\b\d{8}[_-]\d{6}\b/g,
  /\b20\d{2}[-_.]?(?:0[1-9]|1[0-2])[-_.]?(?:0[1-9]|[12]\d|3[01])\b/g,
  /\b(?:0[1-9]|[12]\d|3[01])[-_.](?:0[1-9]|1[0-2])[-_.](?:20)?\d{2}\b/g,
  /\b(?:[01]?\d|2[0-3])[-_.:][0-5]\d[-_.:]?[0-5]\d\b/g,
];

const MASKED_PHONE = /(?:00|\+)?[\s._-]?(\d{10})[\s._-]?xx\b/i;
const PHONE_CANDIDATE = /(?:\+|00)?\d[\d\s().-]{7,}\d/g;

function extensionOf(name: string): string {
  const match = name.toLowerCase().match(/\.([a-z0-9]+)$/);
  return match?.[1] ?? '';
}

export function isAudioFileName(name: string): boolean {
  return AUDIO_EXTENSIONS.has(extensionOf(name));
}

function looksLikeDate(digits: string): boolean {
  if (/^\d{8}$/.test(digits)) return true;
  if (/^20\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{6}$/.test(digits)) return true;
  return false;
}

function scoreCandidate(candidate: string): number {
  const digits = normalizePhone(candidate);
  let score = 0;
  if (candidate.trim().startsWith('+')) score += 4;
  if (digits.startsWith('00')) score += 3;
  if (digits.length >= 10 && digits.length <= 13) score += 2;
  if (digits.length === 12 && digits.startsWith('00')) score += 2;
  return score;
}

function displayPhoneFor(digits: string): string {
  const local = digits.slice(-10);
  return local ? `00${local}xx` : '';
}

function normalizeCallerPhone(candidate: string): string {
  const digits = normalizePhone(candidate);
  const trimmed = candidate.trim();
  if (trimmed.startsWith('+')) return `+${digits}`;
  if (digits.startsWith('00') && digits.length > 10) return `+${digits.slice(2)}`;
  return digits;
}

function cleanedName(stem: string, matched: string[]): string {
  let name = stem;
  for (const value of matched) {
    if (value) name = name.split(value).join(' ');
  }
  name = name.replace(/_/g, ' ');
  for (const pattern of DATE_PATTERNS) name = name.replace(pattern, ' ');
  name = name
    .replace(/\b(?:call|recording|record|incoming|outgoing|missed|audio|voice|phone|mobile|recorder|unknown|new)\b/gi, ' ')
    .replace(/\b(?:00|\+)?\d{4,}(?:xx)?\b/gi, ' ')
    .replace(/\bxx\b/gi, ' ')
    .replace(/[_.-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;|·-]+|[\s,;|·-]+$/g, '')
    .trim();
  name = name.replace(/^(?:with|from|to)\s+/i, '').trim();
  return name;
}

/**
 * Call recorders do not share one filename convention, so this reads the
 * common ones: names, phone numbers (including 00…xx masked numbers) and
 * date/time stamps. Date and time digit runs are deliberately ignored.
 */
export function parseCallFileName(fileName: string): ParsedCaller {
  const stem = fileName.replace(/\.[^.]+$/, '');
  const matched: string[] = [];

  const masked = stem.match(MASKED_PHONE);
  if (masked) {
    const digits = masked[1];
    if (digits) {
      matched.push(masked[0] ?? '');
      return {
        name: cleanedName(stem, matched) || 'Unknown caller',
        phone: digits,
        displayPhone: `00${digits}xx`,
      };
    }
  }

  const candidates = (stem.match(PHONE_CANDIDATE) ?? [])
    .map((value) => ({ raw: value, digits: normalizePhone(value) }))
    .filter(({ digits }) => digits.length >= 10 && digits.length <= 15 && !looksLikeDate(digits))
    .sort((a, b) => scoreCandidate(b.raw) - scoreCandidate(a.raw));

  if (candidates.length === 0) {
    return {
      name: cleanedName(stem, matched) || 'Unknown caller',
      phone: '',
      displayPhone: '',
    };
  }

  const chosen = candidates[0];
  if (!chosen) {
    return {
      name: cleanedName(stem, matched) || 'Unknown caller',
      phone: '',
      displayPhone: '',
    };
  }
  matched.push(chosen.raw);
  const phone = normalizeCallerPhone(chosen.raw);
  const digits = normalizePhone(phone);
  return {
    name: cleanedName(stem, matched) || 'Unknown caller',
    phone,
    displayPhone: displayPhoneFor(digits),
  };
}

/** Prefer the recorder's timestamp; otherwise use the file's arrival time. */
export function parseCallStartedAt(fileName: string, fallback: string): string {
  const stem = fileName.replace(/\.[^.]+$/, '').replace(/_/g, ' ');
  const compact = stem.match(
    /\b(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])[ _-]?([01]\d|2[0-3])([0-5]\d)([0-5]\d)\b/,
  );
  const separated = stem.match(
    /\b(20\d{2})[ _.-](0[1-9]|1[0-2])[ _.-](0[1-9]|[12]\d|3[01])(?:[T _-]+([01]?\d|2[0-3])[ _.:-]?([0-5]\d)(?:[ _.:-]?([0-5]\d))?)?/,
  );
  const dayFirst = stem.match(
    /\b(0[1-9]|[12]\d|3[01])[ _.-](0[1-9]|1[0-2])[ _.-](20\d{2})(?:[T _-]+([01]?\d|2[0-3])[ _.:-]?([0-5]\d)(?:[ _.:-]?([0-5]\d))?)?/,
  );

  const parts = compact
    ? {
        year: Number(compact[1]),
        month: Number(compact[2]),
        day: Number(compact[3]),
        hour: Number(compact[4]),
        minute: Number(compact[5]),
        second: Number(compact[6]),
      }
    : separated
      ? {
          year: Number(separated[1]),
          month: Number(separated[2]),
          day: Number(separated[3]),
          hour: Number(separated[4] ?? 0),
          minute: Number(separated[5] ?? 0),
          second: Number(separated[6] ?? 0),
        }
      : dayFirst
        ? {
            year: Number(dayFirst[3]),
            month: Number(dayFirst[2]),
            day: Number(dayFirst[1]),
            hour: Number(dayFirst[4] ?? 0),
            minute: Number(dayFirst[5] ?? 0),
            second: Number(dayFirst[6] ?? 0),
          }
        : null;

  if (!parts) return fallback;
  const date = new Date(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== parts.year ||
    date.getMonth() !== parts.month - 1 ||
    date.getDate() !== parts.day
  ) {
    return fallback;
  }
  return date.toISOString();
}

function transcriptText(conversation: Conversation, maxChars: number): string {
  const transcript = Array.isArray(conversation.transcript) ? conversation.transcript : [];
  const text = transcript
    .map((message) => `${message.speaker}: ${message.text}`)
    .join('\n');
  return truncate(text, maxChars);
}

/**
 * Builds the background block sent with a new call. Only earlier calls with
 * the same number/name are included, newest first, and the total is bounded so
 * long histories do not crowd out the current transcript.
 */
export function buildCallerContext(
  conversations: Conversation[],
  caller: CallerDetails,
  currentConversationId?: string,
): string {
  const prior = conversations
    .filter((conversation) => conversation.id !== currentConversationId)
    .filter((conversation) => {
      if (phoneMatches(conversation.caller_phone, caller.phone)) return true;
      // Name matching is only safe when at least one side has no number; two
      // different contacts can share a name.
      if (!caller.phone || !conversation.caller_phone) {
        if (caller.name && caller.name !== 'Unknown caller') {
          return nameMatches(conversation.caller_name, caller.name);
        }
      }
      return false;
    })
    .sort((a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime())
    .slice(0, 6);

  const lines = [
    'CALLER DETAILS',
    `Name: ${caller.name || 'Unknown caller'}`,
    `Phone: ${caller.displayPhone || caller.phone || 'unknown'}`,
    '',
    'DIARIZATION NOTE',
    'Speaker labels are anonymous. Use the caller details above to interpret the transcript; calls with more than two voices may add more labels.',
  ];

  if (prior.length === 0) {
    lines.push('', 'No earlier calls with this caller were found.');
    return lines.join('\n');
  }

  lines.push('', 'EARLIER CALLS WITH THIS CALLER (newest first)');
  let budget = 8500;
  for (const conversation of prior) {
    if (budget <= 0) break;
    const summary = conversation.summary.trim() || '(no summary saved)';
    const excerpt = transcriptText(conversation, Math.min(2400, budget));
    const block = [
      `Call on ${conversation.started_at}: ${conversation.title}`,
      `Summary: ${summary}`,
      'Transcript excerpt:',
      excerpt,
    ].join('\n');
    lines.push('', block);
    budget -= block.length;
  }

  lines.push(
    '',
    'Use this earlier context only to resolve references such as "him", "her", "the project", or "the usual".',
    'Do not treat promises from earlier calls as promises made in this call.',
  );
  return lines.join('\n');
}

export function callerFromConversation(conversation: Conversation): CallerDetails {
  const phone = conversation.caller_phone || '';
  return {
    name: conversation.caller_name || 'Unknown caller',
    phone,
    displayPhone: phone
      ? conversation.import_key
        ? displayPhoneFor(normalizePhone(phone))
        : phone
      : '',
  };
}
