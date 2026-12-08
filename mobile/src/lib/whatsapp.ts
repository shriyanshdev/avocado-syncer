import { strFromU8, unzipSync } from 'fflate';

import { TranscriptMessage } from '../types';

export interface ParsedChat {
  messages: TranscriptMessage[];
  chatName: string | null;
  skipped: number;
}

interface ParsedLine {
  date: string;
  time: string;
  speaker: string;
  text: string;
}

const IOS_LINE =
  /^\[(\d{1,2}\/\d{1,2}\/\d{2,4}),\s+(\d{1,2}:\d{2}(?::\d{2})?)\]\s*([^:]+?):\s?([\s\S]*)$/;
const ANDROID_LINE =
  /^(\d{1,2}\/\d{1,2}\/\d{2,4}),\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s?[APap]\.?[Mm]\.?)?)\s+-\s+([^:]+?):\s?([\s\S]*)$/;
// WhatsApp system notices carry a date/time stamp but no "Name:" speaker.
const SYSTEM_STAMP =
  /^(?:\[\d{1,2}\/\d{1,2}\/\d{2,4},\s+\d{1,2}:\d{2}(?::\d{2})?\]|\d{1,2}\/\d{1,2}\/\d{2,4},\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s?[APap]\.?[Mm]\.?)?\s+-)/;

function sanitize(text: string): string {
  return text.replace(/[\u200e\u200f\u202a-\u202e]/g, '');
}

function parseClock(time: string): { hour: number; minute: number } | null {
  const cleaned = time.trim().toLowerCase();
  const match = cleaned.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap])?\.?m?\.?$/);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const marker = match[3];
  if (marker === 'p' && hour < 12) hour += 12;
  if (marker === 'a' && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

/** dd/mm/yyyy (WhatsApp export default) → ISO string. */
export function whatsappDateToIso(date: string, time: string): string | null {
  const d = date.split('/').map((part) => Number(part));
  const [dayRaw, monthRaw, yearRaw] = d;
  if (!dayRaw || !monthRaw || !yearRaw) return null;
  const year = yearRaw < 100 ? 2000 + yearRaw : yearRaw;
  let day = dayRaw;
  let month = monthRaw;
  if (day > 12 && month <= 12) {
    // day-first, fine
  } else if (month > 12 && day <= 12) {
    const swap = day;
    day = month;
    month = swap;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const clock = parseClock(time);
  if (!clock) return null;
  const dateObj = new Date(year, month - 1, day, clock.hour, clock.minute, 0, 0);
  if (dateObj.getMonth() !== month - 1 || dateObj.getDate() !== day) return null;
  return dateObj.toISOString();
}

function parseLine(line: string): ParsedLine | null {
  const clean = sanitize(line);
  const ios = clean.match(IOS_LINE);
  if (ios) {
    return { date: ios[1] ?? '', time: ios[2] ?? '', speaker: (ios[3] ?? '').trim(), text: ios[4] ?? '' };
  }
  const android = clean.match(ANDROID_LINE);
  if (android) {
    return { date: android[1] ?? '', time: android[2] ?? '', speaker: (android[3] ?? '').trim(), text: android[4] ?? '' };
  }
  return null;
}

/**
 * Parses both common WhatsApp export formats:
 *   [12/03/2026, 14:05:22] Ana: text
 *   12/03/2026, 14:05 - Ana: text
 * Multi-line messages continue onto following lines. System lines are skipped.
 */
export function parseWhatsAppText(text: string, chatName: string | null = null): ParsedChat {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const messages: TranscriptMessage[] = [];
  let current: { message: TranscriptMessage; parts: string[] } | null = null;
  let skipped = 0;
  let ordinal = 0;

  const flush = (): void => {
    if (!current) return;
    const joined = current.parts.join('\n').trim();
    if (joined) {
      current.message.text = joined;
      messages.push(current.message);
    } else {
      skipped += 1;
    }
    current = null;
  };

  for (const line of lines) {
    const parsed = parseLine(line);
    if (parsed) {
      flush();
      const iso = whatsappDateToIso(parsed.date, parsed.time);
      if (!iso) {
        skipped += 1;
        continue;
      }
      ordinal += 1;
      const message: TranscriptMessage = {
        id: `wa-${ordinal}`,
        speaker: parsed.speaker || 'Unknown',
        text: parsed.text,
        at: iso,
      };
      current = { message, parts: [parsed.text] };
      continue;
    }
    if (SYSTEM_STAMP.test(sanitize(line).trim())) {
      flush();
      skipped += 1;
      continue;
    }
    if (current) {
      if (line.trim() === '') {
        current.parts.push('');
      } else {
        current.parts.push(sanitize(line));
      }
    } else if (line.trim()) {
      skipped += 1;
    }
  }
  flush();

  if (messages.length > 0) {
    messages.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  }

  return { messages, chatName, skipped };
}

/** A WhatsApp export zip usually contains exactly one _chat.txt. */
export function extractChatTextFromZip(bytes: Uint8Array): { text: string; fileName: string | null } {
  const files = unzipSync(bytes);
  const names = Object.keys(files).filter((name) => !name.endsWith('/'));
  const textNames = names.filter((name) => /\.txt$/i.test(name));
  const chosen = textNames.sort((a, b) => {
    const aChat = /chat/i.test(a) ? 0 : 1;
    const bChat = /chat/i.test(b) ? 0 : 1;
    return aChat - bChat || a.length - b.length;
  })[0];
  if (!chosen) throw new Error('That .zip does not contain a WhatsApp chat .txt file.');
  const data = files[chosen];
  if (!data) throw new Error('The chat file inside the .zip is empty.');
  return { text: strFromU8(data), fileName: chosen.split('/').pop() ?? chosen };
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Pure base64 decoder so we do not depend on atob being present in Hermes. */
export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/[^A-Za-z0-9+/=]/g, '');
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const byteLength = Math.floor((clean.length * 3) / 4) - padding;
  const bytes = new Uint8Array(Math.max(0, byteLength));
  let byteIndex = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c1 = B64.indexOf(clean[i] ?? 'A');
    const c2 = B64.indexOf(clean[i + 1] ?? 'A');
    const c3 = B64.indexOf(clean[i + 2] ?? 'A');
    const c4 = B64.indexOf(clean[i + 3] ?? 'A');
    const chunk = (c1 << 18) | (c2 << 12) | ((c3 < 0 ? 0 : c3) << 6) | (c4 < 0 ? 0 : c4);
    if (byteIndex < bytes.length) bytes[byteIndex++] = (chunk >> 16) & 0xff;
    if (byteIndex < bytes.length) bytes[byteIndex++] = (chunk >> 8) & 0xff;
    if (byteIndex < bytes.length) bytes[byteIndex++] = chunk & 0xff;
  }
  return bytes;
}

export function parseWhatsAppZipBase64(base64: string): ParsedChat {
  const { text } = extractChatTextFromZip(base64ToBytes(base64));
  return parseWhatsAppText(text);
}

/**
 * Pasted conversations: split on "Name: text" lines, preserving timestamps when
 * a line starts with something date-like. Falls back to alternating speakers.
 */
export function parsePastedConversation(text: string, participants: string[] = []): TranscriptMessage[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const speakerLine = /^\s*(?:\[?[\d/:.,\s-]{4,}\]?\s*)?([A-Za-z][A-Za-z0-9 ._'-]{0,40}?):\s+(.*)$/;
  const messages: TranscriptMessage[] = [];
  let current: { speaker: string; parts: string[]; at: string } | null = null;
  let ordinal = 0;

  const flush = (): void => {
    if (!current) return;
    const body = current.parts.join('\n').trim();
    if (body) {
      ordinal += 1;
      messages.push({ id: `paste-${ordinal}`, speaker: current.speaker, text: body, at: current.at });
    }
    current = null;
  };

  const fallbackSpeakers = participants.length > 0 ? participants : ['Me', 'Them'];
  const hasSpeakerLines = lines.some((line) => speakerLine.test(line));

  // A raw transcript with no "Name:" prefixes: treat each line as a turn.
  if (!hasSpeakerLines) {
    const turns = lines.map((line) => line.trim()).filter(Boolean);
    const base = Date.now() - turns.length * 60000;
    return turns.map((line, index) => ({
      id: `paste-${index + 1}`,
      speaker: fallbackSpeakers[index % fallbackSpeakers.length] ?? 'Speaker',
      text: line,
      at: new Date(base + index * 60000).toISOString(),
    }));
  }

  let fallbackIndex = 0;

  for (const line of lines) {
    const match = line.match(speakerLine);
    if (match) {
      flush();
      const speaker = (match[1] ?? '').trim();
      current = { speaker, parts: [match[2] ?? ''], at: new Date().toISOString() };
    } else if (current) {
      current.parts.push(line);
    } else if (line.trim()) {
      const speaker = fallbackSpeakers[fallbackIndex % fallbackSpeakers.length] ?? 'Speaker';
      current = { speaker, parts: [line], at: new Date().toISOString() };
      fallbackIndex += 1;
    }
  }
  flush();

  // Spread synthetic timestamps a minute apart so ordering is stable.
  const base = Date.now() - messages.length * 60000;
  return messages.map((message, index) => ({
    ...message,
    at: new Date(base + index * 60000).toISOString(),
  }));
}
