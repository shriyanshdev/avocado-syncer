import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';

import { resolveDateTime } from '../src/lib/dates';
import { checkCallFilter, checkExclusion, parseExclusionInput, phoneMatches } from '../src/lib/exclusions';
import {
  base64ToBytes,
  parsePastedConversation,
  parseWhatsAppText,
  parseWhatsAppZipBase64,
} from '../src/lib/whatsapp';
import {
  dateFieldFor,
  requiresDate,
  stripCredentials,
  validateDraft,
  validateExtraction,
} from '../src/lib/validation';
import { buildSnapshotPayload } from '../src/lib/snapshot';
import { chunkTranscript, extractCommitments } from '../src/lib/llm';
import { Conversation } from '../src/types';
import {
  buildCallerContext,
  parseCallFileName,
  parseCallStartedAt,
} from '../src/lib/callRecordings';
import { parseEmail } from '../src/lib/email';
import { meetingIcs, meetingsIcs } from '../src/lib/ics';

let passed = 0;

function test(name: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (error) {
    console.error(`  FAIL  ${name}`);
    throw error;
  }
}

function section(name: string): void {
  console.log(`\n${name}`);
}

// A fixed Tuesday morning so every date assertion is deterministic.
const NOW = new Date('2026-03-10T09:00:00.000Z');
const UTC = { now: NOW, timezone: 'UTC' };

section('dates: absolute');
test('ISO date without time assumes 9am and flags ambiguity', () => {
  const result = resolveDateTime('2026-04-02', UTC);
  assert.equal(result.ok, true);
  assert.equal(result.iso, '2026-04-02T09:00:00.000Z');
  assert.equal(result.hasTime, false);
  assert.equal(result.ambiguous, true);
  assert.match(result.reason ?? '', /No time given/);
});

test('ISO datetime keeps the explicit clock time', () => {
  const result = resolveDateTime('2026-04-02 14:45', UTC);
  assert.equal(result.iso, '2026-04-02T14:45:00.000Z');
  assert.equal(result.hasTime, true);
});

test('ISO datetime with an offset is respected', () => {
  const result = resolveDateTime('2026-04-02T14:45:00+02:00', UTC);
  assert.equal(result.ok, true);
  assert.equal(result.iso, '2026-04-02T12:45:00.000Z');
});

test('invalid calendar date is rejected', () => {
  const result = resolveDateTime('2026-02-30', UTC);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'invalid');
});

test('numeric day/month date is read day-first and flagged', () => {
  const result = resolveDateTime('12/03/2026', UTC);
  assert.equal(result.iso, '2026-03-12T09:00:00.000Z');
  assert.equal(result.ambiguous, true);
  assert.match(result.reason ?? '', /swapped/);
});

test('unambiguous numeric date is not flagged as swapped', () => {
  const result = resolveDateTime('25/03/2026', UTC);
  assert.equal(result.iso, '2026-03-25T09:00:00.000Z');
  assert.equal(result.ambiguous, true); // still no time
  assert.doesNotMatch(result.reason ?? '', /swapped/);
});

test('month-name dates work in both orders', () => {
  assert.equal(resolveDateTime('12 Dec 2026 at 3pm', UTC).iso, '2026-12-12T15:00:00.000Z');
  assert.equal(resolveDateTime('December 12, 2026 09:30', UTC).iso, '2026-12-12T09:30:00.000Z');
});

section('dates: relative');
test('tomorrow at 3pm', () => {
  const result = resolveDateTime('tomorrow at 3pm', UTC);
  assert.equal(result.iso, '2026-03-11T15:00:00.000Z');
  assert.equal(result.hasTime, true);
});

test('yesterday resolves backwards', () => {
  assert.equal(resolveDateTime('yesterday at 5pm', UTC).iso, '2026-03-09T17:00:00.000Z');
});

test('next friday from a Tuesday is the coming Friday', () => {
  assert.equal(resolveDateTime('next friday at 10am', UTC).iso, '2026-03-13T10:00:00.000Z');
});

test('tonight assumes 7pm', () => {
  const result = resolveDateTime('tonight', UTC);
  assert.equal(result.iso, '2026-03-10T19:00:00.000Z');
  assert.match(result.reason ?? '', /7:00 PM/);
});

test('relative durations from now', () => {
  assert.equal(resolveDateTime('in 2 hours', UTC).iso, '2026-03-10T11:00:00.000Z');
  assert.equal(resolveDateTime('in 3 days at 8am', UTC).iso, '2026-03-13T08:00:00.000Z');
});

test('time-only expressions jump to the next occurrence', () => {
  assert.equal(resolveDateTime('17:30', UTC).iso, '2026-03-10T17:30:00.000Z');
  assert.equal(resolveDateTime('8am', UTC).iso, '2026-03-11T08:00:00.000Z');
});

test('timezone-aware resolution crosses the DST boundary correctly', () => {
  const result = resolveDateTime('tomorrow at 9am', {
    now: new Date('2026-03-10T09:00:00.000Z'),
    timezone: 'America/New_York',
  });
  // 2026-03-11 09:00 EDT (UTC-4), one day after DST began.
  assert.equal(result.iso, '2026-03-11T13:00:00.000Z');
});

test('nonsense is unrecognized, empty is missing', () => {
  assert.equal(resolveDateTime('whenever the mood strikes', UTC).code, 'unrecognized');
  assert.equal(resolveDateTime('   ', UTC).code, 'missing');
});

section('exclusions');
test('phone numbers match across country codes and formatting', () => {
  assert.equal(phoneMatches('+1 (555) 010-2222', '5550102222'), true);
  assert.equal(phoneMatches('555 010 2222', '+44 555 010 2222'), true);
});

test('too-short numbers never suffix-match', () => {
  assert.equal(phoneMatches('2222', '5550102222'), false);
});

test('names match case-insensitively in either direction', () => {
  const rule = [{ id: 'x', name: 'Mom', phone: '', created_at: NOW.toISOString() }];
  assert.equal(checkExclusion({ name: '  MOM ' }, rule).excluded, true);
  assert.equal(checkExclusion({ name: 'Momma' }, rule).excluded, true);
  assert.equal(checkExclusion({ name: 'Dad' }, rule).excluded, false);
});

test('phone match wins even when the name differs', () => {
  const rule = [{ id: 'x', name: 'Old Contact', phone: '+1 555 010 2222', created_at: NOW.toISOString() }];
  const result = checkExclusion({ name: 'New Name', phone: '5550102222' }, rule);
  assert.equal(result.excluded, true);
  assert.equal(result.reason, 'phone');
});

test('exclusion input splits a name and phone pair', () => {
  assert.deepEqual(parseExclusionInput('Mom, +1 555 010 2222'), {
    name: 'Mom',
    phone: '+1 555 010 2222',
  });
  assert.deepEqual(parseExclusionInput('Sales desk'), { name: 'Sales desk', phone: '' });
});

test('no restrictions allows every caller', () => {
  const rules = [{ id: 'x', name: 'Mom', phone: '+1 555 010 2222' }];
  assert.equal(checkCallFilter({ name: 'Mom', phone: '5550102222' }, 'off', rules).allowed, true);
  assert.equal(checkCallFilter({ name: 'Ana', phone: '5550109999' }, 'off', rules).allowed, true);
});

test('exclude mode blocks only listed callers', () => {
  const rules = [{ id: 'x', name: 'Mom', phone: '+1 555 010 2222' }];
  assert.equal(checkCallFilter({ name: 'Someone else', phone: '5550102222' }, 'exclude', rules).allowed, false);
  assert.equal(checkCallFilter({ name: 'Ana', phone: '5550109999' }, 'exclude', rules).allowed, true);
  assert.equal(checkCallFilter({ name: 'Unknown caller', phone: '' }, 'exclude', rules).allowed, true);
});

test('include mode allows only listed callers', () => {
  const rules = [{ id: 'x', name: 'Mom', phone: '+1 555 010 2222' }];
  assert.equal(checkCallFilter({ name: 'Someone else', phone: '5550102222' }, 'include', rules).allowed, true);
  assert.equal(checkCallFilter({ name: 'Ana', phone: '5550109999' }, 'include', rules).allowed, false);
  assert.equal(checkCallFilter({ name: 'Unknown caller', phone: '' }, 'include', rules).allowed, false);
});

test('include mode with an empty list blocks every caller', () => {
  assert.equal(checkCallFilter({ name: 'Ana', phone: '5550109999' }, 'include', []).allowed, false);
  assert.equal(checkCallFilter({ name: 'Unknown caller', phone: '' }, 'include', []).allowed, false);
});

section('whatsapp parser');
const IOS_EXPORT = [
  '[12/03/2026, 14:05:22] Ana: Are we still on for Friday?',
  '[12/03/2026, 14:06:10] You: Yes, 3pm works.',
  '[12/03/2026, 14:07:00] Ana: Great, I will send the agenda',
  'tomorrow morning.',
].join('\n');

test('iOS-style exports parse with multiline continuation', () => {
  const parsed = parseWhatsAppText(IOS_EXPORT);
  assert.equal(parsed.messages.length, 3);
  assert.equal(parsed.messages[0]?.speaker, 'Ana');
  assert.equal(parsed.messages[2]?.text, 'Great, I will send the agenda\ntomorrow morning.');
  const firstAt = new Date(parsed.messages[0]?.at ?? '');
  assert.equal(firstAt.getFullYear(), 2026);
  assert.equal(firstAt.getMonth(), 2);
  assert.equal(firstAt.getDate(), 12);
  assert.equal(firstAt.getHours(), 14);
  assert.equal(firstAt.getMinutes(), 5);
});

const ANDROID_EXPORT = [
  '12/03/2026, 14:05 - Ana: Are we still on for Friday?',
  '12/03/2026, 14:06 - You: Yes, 3pm works.',
  '12/03/2026, 14:05 - Messages and calls are end-to-end encrypted.',
  '12/03/2026, 9:15 pm - Ana: Perfect.',
].join('\n');

test('Android-style exports parse, including 12-hour times', () => {
  const parsed = parseWhatsAppText(ANDROID_EXPORT);
  assert.equal(parsed.messages.length, 3);
  assert.equal(parsed.messages[1]?.speaker, 'You');
  const lastAt = new Date(parsed.messages[2]?.at ?? '');
  assert.equal(lastAt.getHours(), 21);
  assert.equal(lastAt.getMinutes(), 15);
  assert.equal(parsed.skipped, 1);
});

test('messages are sorted chronologically', () => {
  const parsed = parseWhatsAppText(
    ['[12/03/2026, 16:00:00] B: later', '[12/03/2026, 09:00:00] A: earlier'].join('\n'),
  );
  assert.deepEqual(
    parsed.messages.map((message) => message.text),
    ['earlier', 'later'],
  );
});

test('zip exports are unzipped and parsed', () => {
  const zip = zipSync({
    'WhatsApp Chat with Ana/_chat.txt': strToU8(IOS_EXPORT),
  });
  const parsed = parseWhatsAppZipBase64(Buffer.from(zip).toString('base64'));
  assert.equal(parsed.messages.length, 3);
});

test('base64 decoder round-trips bytes', () => {
  const original = Uint8Array.from([0, 1, 2, 253, 254, 255]);
  const decoded = base64ToBytes(Buffer.from(original).toString('base64'));
  assert.deepEqual(Array.from(decoded), Array.from(original));
});

test('pasted conversations fall back to alternating speakers', () => {
  const messages = parsePastedConversation(
    ['Hey, can you send the deck?', 'Sure, tonight.', 'Thanks!'].join('\n'),
    ['Ana', 'Me'],
  );
  assert.equal(messages.length, 3);
  assert.equal(messages[0]?.speaker, 'Ana');
  assert.equal(messages[1]?.speaker, 'Me');
});

section('extraction validation');
const VALID_EXTRACTION = JSON.stringify({
  suggestions: [
    {
      type: 'meeting',
      title: 'Project sync with Ana',
      starts_at: '2026-03-13T15:00:00.000Z',
      ends_at: '2026-03-13T15:30:00.000Z',
      participants: ['Ana', 'Me'],
      confidence: 92,
    },
    {
      type: 'follow-up',
      title: 'Send the agenda',
      due_at: '2026-03-12T09:00:00.000Z',
      contact_name: 'Ana',
      source_message_ids: ['wa-1'],
    },
  ],
});

test('valid JSON object is accepted with normalized confidence', () => {
  const result = validateExtraction(VALID_EXTRACTION);
  assert.equal(result.ok, true);
  assert.equal(result.suggestions.length, 2);
  assert.equal(result.suggestions[0]?.confidence, 0.92);
  assert.equal(result.suggestions[1]?.type, 'follow_up');
});

test('source citations are verified and suggestions without a real source are rejected', () => {
  const result = validateExtraction(JSON.stringify({ suggestions: [
    { type: 'task', title: 'Real source', source_message_ids: ['m1'] },
    { type: 'task', title: 'Invented source', source_message_ids: ['missing'] },
    { type: 'task', title: 'No source' },
  ] }), new Set(['m1']));
  assert.deepEqual(result.suggestions.map((item) => item.title), ['Real source']);
  assert.deepEqual(result.suggestions[0]?.source_message_ids, ['m1']);
  assert.equal(result.errors.length, 2);
});

test('long transcripts are fully chunked with message ids retained', () => {
  const conversation = {
    transcript: [
      { id: 'first', speaker: 'Ana', text: 'a'.repeat(90), at: NOW.toISOString() },
      { id: 'last', speaker: 'Sam', text: 'keep the final message', at: NOW.toISOString() },
    ],
  } as Conversation;
  const chunks = chunkTranscript(conversation, 64);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.text.length <= 64));
  assert.ok(chunks.some((chunk) => chunk.text.includes('[last] Sam: keep the final message')));
  assert.equal(chunks.map((chunk) => chunk.text).join('').replace(/\[[^\]]+\] [^:]+(?: \(continued\))?: /g, '').replace(/\n/g, '').length, 112);
});

test('chunk count is capped even when messages are very short', () => {
  const conversation = {
    transcript: Array.from({ length: 200 }, (_, index) => ({
      id: `m${index}`, speaker: 'A', text: 'x', at: NOW.toISOString(),
    })),
  } as Conversation;
  assert.throws(() => chunkTranscript(conversation, 64), /too large/);
});

test('fenced JSON is unwrapped', () => {
  const result = validateExtraction('```json\n' + VALID_EXTRACTION + '\n```');
  assert.equal(result.ok, true);
  assert.equal(result.suggestions.length, 2);
});

test('a bare array is accepted', () => {
  const result = validateExtraction(
    JSON.stringify([{ type: 'task', title: 'Book the room' }]),
  );
  assert.equal(result.ok, true);
  assert.equal(result.suggestions.length, 1);
});

test('malformed JSON gives a clear error', () => {
  const result = validateExtraction('{"suggestions": [');
  assert.equal(result.ok, false);
  assert.match(result.errors[0] ?? '', /valid JSON/);
});

test('unknown types and missing titles are rejected', () => {
  const result = validateExtraction(
    JSON.stringify([
      { type: 'errand', title: 'Do something' },
      { type: 'task', title: '   ' },
      { type: 'task', title: 'Valid one' },
    ]),
  );
  assert.equal(result.suggestions.length, 1);
  assert.equal(result.errors.length, 2);
  assert.equal(result.ok, false);
});

test('missing meeting time is kept but warned about', () => {
  const result = validateExtraction(
    JSON.stringify([{ type: 'meeting', title: 'Coffee with Sam' }]),
  );
  assert.equal(result.ok, true);
  assert.equal(result.suggestions.length, 1);
  assert.equal(result.suggestions[0]?.starts_at, null);
  assert.match(result.warnings[0] ?? '', /no meeting time/);
  assert.match(result.suggestions[0]?.ambiguities[0] ?? '', /missing/i);
});

test('unparseable dates are dropped and flagged', () => {
  const result = validateExtraction(
    JSON.stringify([{ type: 'reminder', title: 'Call back', due_at: 'next fortnight-ish' }]),
  );
  assert.equal(result.suggestions[0]?.due_at, null);
  assert.ok(result.suggestions[0]?.ambiguities.some((item) => /could not be read/i.test(item)));
});

test('type aliases normalize', () => {
  const result = validateExtraction(
    JSON.stringify([
      { type: 'todo', title: 'A' },
      { type: 'event', title: 'B', starts_at: '2026-03-13T15:00:00.000Z' },
      { type: 'contact', title: 'C', contact_name: 'Ana' },
    ]),
  );
  assert.deepEqual(
    result.suggestions.map((suggestion) => suggestion.type),
    ['task', 'meeting', 'contact_update'],
  );
});

test('draft validation blocks missing required dates', () => {
  assert.deepEqual(validateDraft({ type: 'task', title: 'Anything' }), []);
  assert.match(validateDraft({ type: 'meeting', title: 'Sync' })[0] ?? '', /date and time/);
  assert.match(
    validateDraft({ type: 'meeting', title: 'Sync', starts_at: 'not a date' })[0] ?? '',
    /not a real date/,
  );
  assert.equal(validateDraft({ type: 'reminder', title: 'Pay rent', due_at: '2026-03-12T09:00:00Z' }).length, 0);
});

test('date requirements are derived from type', () => {
  assert.equal(requiresDate('meeting'), true);
  assert.equal(requiresDate('reminder'), true);
  assert.equal(requiresDate('follow_up'), true);
  assert.equal(requiresDate('task'), false);
  assert.equal(dateFieldFor('meeting'), 'starts_at');
  assert.equal(dateFieldFor('follow_up'), 'due_at');
});

section('call recording filenames');
test('caller name and country-code number are parsed', () => {
  const parsed = parseCallFileName('Call with Ana Ruiz_00351912345678_2026-04-02_14-05-00.m4a');
  assert.equal(parsed.name, 'Ana Ruiz');
  assert.equal(parsed.phone, '+351912345678');
  assert.equal(parsed.displayPhone, '001912345678xx');
});

test('masked 00…xx numbers are understood', () => {
  const parsed = parseCallFileName('Incoming_John_009876543210xx.m4a');
  assert.equal(parsed.name, 'John');
  assert.equal(parsed.phone, '9876543210');
  assert.equal(parsed.displayPhone, '009876543210xx');
});

test('date and time digits are never mistaken for a phone number', () => {
  const parsed = parseCallFileName('20260402_140500.m4a');
  assert.equal(parsed.phone, '');
  assert.equal(parsed.name, 'Unknown caller');
});

test('recorder timestamps become the conversation start time', () => {
  const parsed = new Date(parseCallStartedAt('Call_20260402_140500.m4a', '2026-01-01T00:00:00.000Z'));
  assert.equal(parsed.getFullYear(), 2026);
  assert.equal(parsed.getMonth(), 3);
  assert.equal(parsed.getDate(), 2);
  assert.equal(parsed.getHours(), 14);
  assert.equal(parsed.getMinutes(), 5);
});

test('earlier calls with the same number are included as context', () => {
  const context = buildCallerContext(
    [
      {
        id: 'c1',
        title: 'Call with Ana',
        source: 'recording',
        started_at: '2026-04-01T10:00:00.000Z',
        duration_sec: 60,
        participants: ['Me', 'Ana'],
        summary: 'We agreed to move the launch.',
        transcript: [{ id: 'm1', speaker: 'Ana', text: 'Let us move the launch to May.', at: '2026-04-01T10:00:00.000Z' }],
        caller_name: 'Ana',
        caller_phone: '+351912345678',
        created_at: '2026-04-01T10:00:00.000Z',
        updated_at: '2026-04-01T10:00:00.000Z',
      },
    ],
    { name: 'Ana', phone: '+351912345678', displayPhone: '001912345678xx' },
  );
  assert.match(context, /Ana/);
  assert.match(context, /move the launch/);
  assert.match(context, /EARLIER CALLS/);
  assert.match(context, /Do not treat promises from earlier calls/);
});

section('snapshot');
test('credential-like keys are stripped recursively', () => {
  const stripped = stripCredentials({
    api_key: 'sk-secret',
    nested: { password: 'hunter2', llm_key: 'abc', keep: 'yes' },
    list: [{ access_token: 'tok', value: 1 }],
  });
  const json = JSON.stringify(stripped);
  assert.doesNotMatch(json, /sk-secret|hunter2|"abc"|tok/);
  assert.match(json, /"keep":"yes"/);
  assert.match(json, /"value":1/);
});

test('snapshot payload contains only explicit safe fields', () => {
  const source = {
    profile: { name: 'Ana', timezone: 'Europe/Lisbon' },
    settings: {
      stt_provider: 'elevenlabs',
      llm_provider: 'openai',
      llm_model: 'gpt-4o-mini',
      recording_enabled: true,
      excluded_callers: [],
      notifications_enabled: true,
      stt_key_set: true,
      llm_key_set: true,
      api_key: 'sk-must-not-leak',
      llm_key: 'also-secret',
      password: 'hunter2',
      access_token: 'token-value',
    },
    conversations: [
      {
        id: 'c1',
        title: 'Call with Ana',
        source: 'manual',
        started_at: '2026-03-10T10:00:00.000Z',
        duration_sec: 120,
        participants: ['Ana'],
        summary: 'We talked.',
        transcript: [{ id: 'm1', speaker: 'Ana', text: 'Hi', at: '2026-03-10T10:00:00.000Z' }],
        audio_uri: 'file:///secret.m4a',
      },
    ],
    suggestions: [],
    tasks: [{ id: 't1', title: 'Ship it', done: false, created_at: '2026-03-10T10:00:00.000Z' }],
    meetings: [],
    reminders: [],
    followUps: [],
    contacts: [],
    assistantMessages: [],
    device: { api_key: 'device-secret' },
  } as any;

  const payload = buildSnapshotPayload(source, NOW);
  const json = JSON.stringify(payload);

  assert.equal(payload.schema_version, 1);
  assert.equal(payload.exported_at, '2026-03-10T09:00:00.000Z');
  assert.equal(payload.user.name, 'Ana');
  assert.equal(payload.counts.conversations, 1);
  assert.equal(payload.counts.transcript_messages, 1);
  assert.equal(payload.counts.open_tasks, 1);
  assert.equal(payload.conversations[0]?.title, 'Call with Ana');

  assert.doesNotMatch(json, /sk-must-not-leak|also-secret|hunter2|token-value|device-secret/);
  assert.doesNotMatch(json, /audio_uri|secret\.m4a|api_key|llm_key/);
  assert.doesNotMatch(json, /stt_key_set|llm_key_set/);
});

test('snapshot counts open versus done items', () => {
  const base = {
    id: 'x',
    created_at: '2026-03-10T10:00:00.000Z',
  };
  const source = {
    profile: { name: 'Ana', timezone: 'UTC' },
    settings: {
      stt_provider: 'elevenlabs',
      llm_provider: 'ollama',
      llm_model: '',
      recording_enabled: false,
      excluded_callers: [],
      notifications_enabled: false,
    },
    conversations: [],
    suggestions: [],
    tasks: [
      { ...base, id: 't1', title: 'Open', done: false },
      { ...base, id: 't2', title: 'Done', done: true },
    ],
    meetings: [],
    reminders: [
      { ...base, id: 'r1', title: 'Open', done: false },
      { ...base, id: 'r2', title: 'Done', done: true },
    ],
    followUps: [{ ...base, id: 'f1', title: 'Open', done: false }],
    contacts: [],
    assistantMessages: [],
  } as any;

  const payload = buildSnapshotPayload(source, NOW);
  assert.equal(payload.counts.tasks, 2);
  assert.equal(payload.counts.open_tasks, 1);
  assert.equal(payload.counts.open_reminders, 1);
  assert.equal(payload.counts.open_followups, 1);
});

section('email: .eml import');

test('multipart email decodes encoded headers and quoted-printable text', () => {
  const from = Buffer.from('Ana Lopes').toString('base64');
  const subject = Buffer.from('Deck for Friday').toString('base64');
  const eml = [
    `From: =?UTF-8?B?${from}?= <ana@example.com>`,
    'To: Me <me@example.com>',
    `Subject: =?UTF-8?B?${subject}?=`,
    'Date: Tue, 10 Mar 2026 09:00:00 +0000',
    'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary="b1"',
    '',
    '--b1',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'Ol=C3=A1, can you send the deck by Friday?',
    '',
    '--b1',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>HTML fallback should not win.</p>',
    '--b1--',
    '',
  ].join('\r\n');

  const parsed = parseEmail(eml);
  assert.equal(parsed.subject, 'Deck for Friday');
  assert.equal(parsed.from, 'Ana Lopes');
  assert.equal(parsed.receivedAt, '2026-03-10T09:00:00.000Z');
  assert.equal(parsed.messages.length, 1);
  assert.equal(parsed.messages[0]?.speaker, 'Ana Lopes');
  assert.match(parsed.messages[0]?.text ?? '', /Subject: Deck for Friday/);
  assert.match(parsed.messages[0]?.text ?? '', /Olá, can you send the deck by Friday\?/);
  assert.doesNotMatch(parsed.messages[0]?.text ?? '', /HTML fallback should not win/);
  assert.ok(parsed.participants.includes('Ana Lopes'));
  assert.ok(parsed.participants.includes('Me'));
});

test('HTML-only email is stripped to readable text', () => {
  const eml = [
    'From: Sam <sam@example.com>',
    'Subject: Hello',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>Can you call me&nbsp;tomorrow?</p><script>ignore()</script>',
  ].join('\n');
  const parsed = parseEmail(eml);
  assert.match(parsed.messages[0]?.text ?? '', /Can you call me\s+tomorrow\?/);
  assert.doesNotMatch(parsed.messages[0]?.text ?? '', /ignore/);
});

test('a plain text message with no headers becomes the body', () => {
  const parsed = parseEmail('Please send the signed contract by Thursday.');
  assert.equal(parsed.subject, null);
  assert.equal(parsed.messages[0]?.text, 'Please send the signed contract by Thursday.');
});

test('a message with no subject or body is rejected', () => {
  assert.throws(() => parseEmail('From: nobody@example.com\n\n'), /no readable subject or body/i);
});

section('calendar: .ics export');

const ICS_MEETING = {
  id: 'meeting-1',
  title: 'Review, sign; send',
  detail: 'Bring the redlines.\nSecond line',
  starts_at: '2026-03-10T09:00:00.000Z',
  ends_at: '2026-03-10T10:00:00.000Z',
  participants: ['Ana', 'Sam'],
  conversation_id: null,
  status: 'scheduled' as const,
  created_at: '2026-03-09T09:00:00.000Z',
};

test('a meeting becomes a UTC VEVENT with escaped text', () => {
  const ics = meetingIcs(ICS_MEETING);
  assert.match(ics, /\r\n/);
  assert.match(ics, /BEGIN:VEVENT/);
  assert.match(ics, /DTSTART:20260310T090000Z/);
  assert.match(ics, /DTEND:20260310T100000Z/);
  assert.match(ics, /SUMMARY:Review\\, sign\\; send/);
  assert.match(ics, /DESCRIPTION:.*Participants: Ana\\, Sam/);
  assert.match(ics, /UID:meeting-1@avocado\.local/);
});

test('invalid meeting times fall back instead of throwing', () => {
  const ics = meetingIcs({ ...ICS_MEETING, starts_at: 'not-a-date', ends_at: 'still-not-a-date' });
  assert.match(ics, /DTSTART:\d{8}T\d{6}Z/);
  assert.match(ics, /DTEND:\d{8}T\d{6}Z/);
});

test('multiple meetings produce one calendar with two events', () => {
  const file = meetingsIcs(
    [ICS_MEETING, { ...ICS_MEETING, id: 'meeting-2', title: 'Follow-up' }],
    'upcoming meetings',
  );
  assert.equal(file.fileName, 'upcoming-meetings.ics');
  assert.equal((file.content.match(/BEGIN:VEVENT/g) || []).length, 2);
  assert.equal((file.content.match(/BEGIN:VCALENDAR/g) || []).length, 1);
});

async function testChunkedExtractionUsesVerifiedSources(): Promise<void> {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (_input, init) => {
    calls += 1;
    const request = JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: string }> };
    const user = request.messages.find((message) => message.role === 'user')?.content ?? '';
    const sourceId = [...user.matchAll(/^\[([^\]]+)\]/gm)].at(-1)?.[1];
    assert.ok(sourceId);
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ suggestions: [{ type: 'task', title: `Task ${calls}`, source_message_ids: [sourceId] }] }) } }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const conversation = {
      id: 'conversation', title: 'Long call', source: 'paste', started_at: NOW.toISOString(), duration_sec: 0,
      participants: ['Ana'], summary: '', created_at: NOW.toISOString(), updated_at: NOW.toISOString(),
      transcript: [
        { id: 'first', speaker: 'Ana', text: 'a'.repeat(21000), at: NOW.toISOString() },
        { id: 'second', speaker: 'Sam', text: 'Please send the file.', at: NOW.toISOString() },
      ],
    } as Conversation;
    const outcome = await extractCommitments(conversation, { provider: 'openai', apiKey: 'test-key' });
    assert.equal(calls, 2);
    assert.equal(outcome.result.suggestions.length, 2);
    assert.deepEqual(outcome.result.suggestions.map((item) => item.source_message_ids.length), [1, 1]);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

void testChunkedExtractionUsesVerifiedSources().then(() => {
  console.log(`\n${passed} smoke checks passed; chunked LLM extraction integration check passed.\n`);
});
