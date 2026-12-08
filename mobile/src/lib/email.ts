import { TranscriptMessage } from '../types';
import { base64ToBytes } from './whatsapp';

export interface ParsedEmail {
  messages: TranscriptMessage[];
  subject: string | null;
  from: string | null;
  participants: string[];
  receivedAt: string;
}

interface HeaderMap {
  [key: string]: string;
}

interface MimePart {
  headers: HeaderMap;
  body: string;
}

interface ContentType {
  value: string;
  params: Record<string, string>;
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

function decodeUtf8(bytes: Uint8Array): string {
  let result = '';
  for (let index = 0; index < bytes.length; index += 1) {
    const first = bytes[index] ?? 0;
    if (first < 0x80) {
      result += String.fromCharCode(first);
      continue;
    }
    if (first >= 0xc2 && first <= 0xdf && index + 1 < bytes.length) {
      const second = bytes[index + 1] ?? 0;
      result += String.fromCharCode(((first & 0x1f) << 6) | (second & 0x3f));
      index += 1;
      continue;
    }
    if (first >= 0xe0 && first <= 0xef && index + 2 < bytes.length) {
      const second = bytes[index + 1] ?? 0;
      const third = bytes[index + 2] ?? 0;
      result += String.fromCharCode(
        ((first & 0x0f) << 12) | ((second & 0x3f) << 6) | (third & 0x3f),
      );
      index += 2;
      continue;
    }
    if (first >= 0xf0 && first <= 0xf4 && index + 3 < bytes.length) {
      const second = bytes[index + 1] ?? 0;
      const third = bytes[index + 2] ?? 0;
      const fourth = bytes[index + 3] ?? 0;
      const codePoint =
        ((first & 0x07) << 18) |
        ((second & 0x3f) << 12) |
        ((third & 0x3f) << 6) |
        (fourth & 0x3f);
      const adjusted = codePoint - 0x10000;
      result += String.fromCharCode(0xd800 + (adjusted >> 10), 0xdc00 + (adjusted & 0x3ff));
      index += 3;
      continue;
    }
    result += String.fromCharCode(first);
  }
  return result;
}

function decodeLatin1(bytes: Uint8Array): string {
  let result = '';
  for (const byte of bytes) result += String.fromCharCode(byte);
  return result;
}

function encodeUtf8(text: string): Uint8Array {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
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

export function decodeBytes(bytes: Uint8Array, charset = 'utf-8'): string {
  const label = charset.toLowerCase().replace(/["']/g, '').trim();
  if (label === 'utf-8' || label === 'utf8' || label === 'us-ascii' || label === 'ascii') {
    return decodeUtf8(bytes);
  }
  if (label === 'iso-8859-1' || label === 'latin1' || label === 'windows-1252') {
    return decodeLatin1(bytes);
  }
  return decodeUtf8(bytes);
}

export function decodeQuotedPrintable(text: string): string {
  // Soft line breaks join the surrounding text.
  const joined = normalizeNewlines(text).replace(/=\n/g, '');
  const bytes: number[] = [];
  for (let index = 0; index < joined.length; index += 1) {
    const char = joined[index] ?? '';
    if (char === '=' && /^[0-9A-Fa-f]{2}$/.test(joined.slice(index + 1, index + 3))) {
      bytes.push(parseInt(joined.slice(index + 1, index + 3), 16));
      index += 2;
      continue;
    }
    const code = char.charCodeAt(0);
    if (code <= 0xff) bytes.push(code);
    else bytes.push(...encodeUtf8(char));
  }
  return decodeUtf8(new Uint8Array(bytes));
}

export function decodeEncodedWords(value: string): string {
  return value.replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (match, charset, encoding, payload) => {
    try {
      const bytes =
        String(encoding).toUpperCase() === 'B'
          ? base64ToBytes(String(payload))
          : encodedWordToBytes(String(payload));
      return decodeBytes(bytes, String(charset));
    } catch {
      return match;
    }
  });
}

function encodedWordToBytes(payload: string): Uint8Array {
  const text = payload.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (_, hex) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.charCodeAt(0);
    if (code <= 0xff) bytes.push(code);
    else bytes.push(...encodeUtf8(char));
  }
  return new Uint8Array(bytes);
}

function unfoldHeaders(raw: string): HeaderMap {
  const headers: HeaderMap = {};
  const lines = normalizeNewlines(raw).split('\n');
  let currentKey = '';
  let currentValue = '';

  const flush = (): void => {
    if (!currentKey) return;
    const key = currentKey.toLowerCase();
    headers[key] = headers[key] ? `${headers[key]}, ${currentValue}` : currentValue;
  };

  for (const line of lines) {
    if (/^\s/.test(line) && currentKey) {
      currentValue += ` ${line.trim()}`;
      continue;
    }
    flush();
    const separator = line.indexOf(':');
    if (separator <= 0) {
      currentKey = '';
      currentValue = '';
      continue;
    }
    currentKey = line.slice(0, separator).trim();
    currentValue = line.slice(separator + 1).trim();
  }
  flush();
  return headers;
}

function splitMessage(raw: string): { headers: HeaderMap; body: string } {
  const text = normalizeNewlines(raw);
  const boundary = text.search(/\n\s*\n/);
  if (boundary < 0) return { headers: unfoldHeaders(text), body: '' };
  const headerText = text.slice(0, boundary);
  const bodyStart = text.indexOf('\n\n', boundary) >= 0 ? text.indexOf('\n\n', boundary) + 2 : boundary + 2;
  return { headers: unfoldHeaders(headerText), body: text.slice(bodyStart) };
}

function parseContentType(value: string | undefined): ContentType {
  if (!value) return { value: 'text/plain', params: {} };
  const parts = value.split(';');
  const type = (parts.shift() ?? 'text/plain').trim().toLowerCase() || 'text/plain';
  const params: Record<string, string> = {};
  for (const part of parts) {
    const separator = part.indexOf('=');
    if (separator <= 0) continue;
    const key = part.slice(0, separator).trim().toLowerCase();
    let param = part.slice(separator + 1).trim();
    if (param.startsWith('"') && param.endsWith('"')) param = param.slice(1, -1);
    params[key] = param;
  }
  return { value: type, params };
}

function decodePartBody(part: MimePart): string {
  const encoding = (part.headers['content-transfer-encoding'] ?? '').toLowerCase().trim();
  if (encoding === 'base64') {
    const clean = part.body.replace(/\s+/g, '');
    return decodeBytes(base64ToBytes(clean), parseContentType(part.headers['content-type']).params.charset);
  }
  if (encoding === 'quoted-printable') {
    return decodeQuotedPrintable(part.body);
  }
  return part.body;
}

function htmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractText(raw: string): string {
  const { headers, body } = splitMessage(raw);
  const contentType = parseContentType(headers['content-type']);
  if (contentType.value.startsWith('multipart/')) {
    const boundary = contentType.params.boundary;
    if (!boundary) return '';
    const marker = `--${boundary}`;
    const chunks = body.split(marker);
    const texts: string[] = [];
    const html: string[] = [];
    for (const chunk of chunks) {
      const trimmed = chunk.replace(/^\n/, '');
      if (!trimmed || trimmed.startsWith('--')) continue;
      const nested = extractText(trimmed);
      if (!nested) continue;
      const nestedType = parseContentType(splitMessage(trimmed).headers['content-type']).value;
      if (nestedType === 'text/html') html.push(nested);
      else texts.push(nested);
    }
    if (texts.length > 0) return texts.join('\n\n').trim();
    return html.length > 0 ? htmlToText(html.join('\n\n')) : '';
  }
  if (contentType.value === 'text/html') return htmlToText(decodePartBody({ headers, body }));
  if (contentType.value.startsWith('text/')) return decodePartBody({ headers, body }).trim();
  return '';
}

function cleanAddress(value: string): { name: string; email: string } {
  const decoded = decodeEncodedWords(value).trim();
  const angle = decoded.match(/^(.*?)<([^>]+)>/);
  if (angle) {
    const name = (angle[1] ?? '').trim().replace(/^"|"$/g, '').trim();
    const email = (angle[2] ?? '').trim();
    return { name: name || email, email };
  }
  return { name: decoded.replace(/^"|"$/g, '').trim(), email: decoded };
}

function addressList(value: string | undefined): Array<{ name: string; email: string }> {
  if (!value) return [];
  return value
    .split(/,(?![^"]*")/)
    .map((part) => cleanAddress(part))
    .filter((item) => item.name || item.email);
}

function parseDate(value: string | undefined): string {
  if (!value) return new Date().toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

/**
 * Parses an RFC 822 .eml message on-device. Multipart mail is reduced to its
 * first text/plain part (falling back to HTML with tags stripped). No network
 * access and no attachments are decoded.
 */
export function parseEmail(text: string): ParsedEmail {
  const { headers } = splitMessage(text);
  const subject = decodeEncodedWords(headers.subject ?? '').trim() || null;
  const from = addressList(headers.from)[0] ?? null;
  const recipients = [
    ...addressList(headers.to),
    ...addressList(headers.cc),
  ] as Array<{ name: string; email: string }>;
  let body = extractText(text)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!body && !subject) {
    // A plain .txt message may have no RFC 822 headers at all.
    const raw = normalizeNewlines(text).trim();
    const looksLikeHeaders = /^(from|to|cc|bcc|subject|date|mime-version|content-type|content-transfer-encoding):/im.test(raw);
    if (raw && !looksLikeHeaders) body = raw;
  }
  if (!body && !subject) {
    throw new Error('That email has no readable subject or body.');
  }

  const receivedAt = parseDate(headers.date);
  const sender = from?.name || from?.email || 'Sender';
  const participants = Array.from(
    new Set([sender, ...recipients.map((item) => item.name || item.email), 'Me']),
  ).filter(Boolean);
  const messageText = [subject ? `Subject: ${subject}` : '', body].filter(Boolean).join('\n\n');

  return {
    messages: [
      {
        id: `email-${Date.now()}`,
        speaker: sender,
        text: messageText,
        at: receivedAt,
      },
    ],
    subject,
    from: sender,
    participants,
    receivedAt,
  };
}
