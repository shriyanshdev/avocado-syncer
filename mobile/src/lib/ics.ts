import { Meeting } from '../types';

export interface IcsFile {
  fileName: string;
  content: string;
}

function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0');
}

/** iCalendar timestamps are UTC so the phone's local timezone is preserved. */
export function icsDate(iso: string): string {
  const date = new Date(iso);
  const safe = Number.isNaN(date.getTime()) ? new Date() : date;
  return `${safe.getUTCFullYear()}${pad(safe.getUTCMonth() + 1)}${pad(safe.getUTCDate())}T${pad(
    safe.getUTCHours(),
  )}${pad(safe.getUTCMinutes())}${pad(safe.getUTCSeconds())}Z`;
}

function escapeIcs(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

export function safeFileName(title: string): string {
  const base = title.replace(/[^A-Za-z0-9 _-]+/g, '').trim().replace(/\s+/g, '-').slice(0, 48);
  return base || 'meeting';
}

export function meetingIcs(meeting: Meeting): string {
  const parsedStart = new Date(meeting.starts_at);
  const start = Number.isNaN(parsedStart.getTime()) ? new Date() : parsedStart;
  const end = new Date(meeting.ends_at);
  const safeEnd = Number.isNaN(end.getTime()) || end.getTime() <= start.getTime()
    ? new Date(start.getTime() + 60 * 60 * 1000)
    : end;
  const description = [
    meeting.detail,
    meeting.participants.length > 0 ? `Participants: ${meeting.participants.join(', ')}` : '',
    'Created by Avocado',
  ].filter(Boolean).join('\n');
  const uid = `${meeting.id.replace(/[^A-Za-z0-9._-]/g, '') || 'meeting'}@avocado.local`;

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Avocado//Commitment Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${icsDate(new Date().toISOString())}`,
    `DTSTART:${icsDate(start.toISOString())}`,
    `DTEND:${icsDate(safeEnd.toISOString())}`,
    `SUMMARY:${escapeIcs(meeting.title || 'Meeting')}`,
    `DESCRIPTION:${escapeIcs(description)}`,
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

export function meetingsIcs(meetings: Meeting[], name = 'avocado-meetings'): IcsFile {
  const blocks = meetings.map((meeting) => meetingIcs(meeting));
  const combined = blocks
    .map((calendar) => calendar.replace(/^BEGIN:VCALENDAR\r?\n|END:VCALENDAR\r?\n?$/g, '').trim())
    .filter(Boolean)
    .join('\r\n');
  const content = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Avocado//Commitment Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    combined,
    'END:VCALENDAR',
    '',
  ].join('\r\n');
  return { fileName: `${safeFileName(name)}.ics`, content };
}
