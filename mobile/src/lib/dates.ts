/**
 * Natural-language date resolution for commitment extraction.
 *
 * Everything is resolved in an explicit IANA timezone when provided, so a
 * suggestion approved on a phone in Berlin does not drift when viewed in
 * another zone. `now` and `timezone` can be injected for deterministic tests.
 */

export interface DateResolution {
  ok: boolean;
  iso: string | null;
  date: Date | null;
  hasTime: boolean;
  ambiguous: boolean;
  reason: string | null;
  code: 'ok' | 'missing' | 'unrecognized' | 'invalid';
  normalized: string | null;
}

export interface ResolveOptions {
  now?: Date;
  timezone?: string;
  /** Hour used when a date is present but no clock time was given. */
  defaultHour?: number;
}

interface Ymd {
  year: number;
  month: number;
  day: number;
}

interface ZonedParts extends Ymd {
  hour: number;
  minute: number;
  second: number;
}

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

const WEEKDAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];

function safeZone(timezone?: string): string | undefined {
  if (!timezone) return undefined;
  const trimmed = timezone.trim();
  if (!trimmed) return undefined;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed }).format(new Date());
    return trimmed;
  } catch {
    return undefined;
  }
}

export function zonedParts(date: Date, timezone?: string): ZonedParts {
  const zone = safeZone(timezone);
  if (!zone) {
    return {
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      hour: date.getHours(),
      minute: date.getMinutes(),
      second: date.getSeconds(),
    };
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const value = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: value('year'),
    month: value('month'),
    day: value('day'),
    hour: value('hour'),
    minute: value('minute'),
    second: value('second'),
  };
}

function zoneOffsetMs(date: Date, timezone: string): number {
  const p = zonedParts(date, timezone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

export function zonedDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timezone?: string,
): Date {
  const zone = safeZone(timezone);
  if (!zone) return new Date(year, month - 1, day, hour, minute, 0, 0);
  try {
    const guess = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
    let ts = guess - zoneOffsetMs(new Date(guess), zone);
    ts = guess - zoneOffsetMs(new Date(ts), zone);
    return new Date(ts);
  } catch {
    return new Date(year, month - 1, day, hour, minute, 0, 0);
  }
}

function addDays(ymd: Ymd, days: number): Ymd {
  const d = new Date(Date.UTC(ymd.year, ymd.month - 1, ymd.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

function addMonths(ymd: Ymd, months: number): Ymd {
  const d = new Date(Date.UTC(ymd.year, ymd.month - 1 + months, ymd.day));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function weekdayOf(ymd: Ymd): number {
  return new Date(Date.UTC(ymd.year, ymd.month - 1, ymd.day)).getUTCDay();
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function fail(code: 'missing' | 'unrecognized' | 'invalid', reason: string): DateResolution {
  return { ok: false, iso: null, date: null, hasTime: false, ambiguous: false, reason, code, normalized: null };
}

function succeed(
  date: Date,
  hasTime: boolean,
  ambiguous: boolean,
  reason: string | null,
  timezone?: string,
): DateResolution {
  const iso = date.toISOString();
  return {
    ok: true,
    iso,
    date,
    hasTime,
    ambiguous,
    reason,
    code: 'ok',
    normalized: formatDateTime(iso, timezone),
  };
}

interface TimeParts {
  hour: number;
  minute: number;
  matched: string;
  explicit: boolean;
}

function extractTime(raw: string): TimeParts | null {
  const lower = raw.toLowerCase();
  const ampm = lower.match(/\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/);
  if (ampm) {
    const hour = Number(ampm[1]);
    const minute = Number(ampm[2] ?? 0);
    const marker = (ampm[3] ?? '').replace(/\./g, '');
    if (hour >= 1 && hour <= 12 && minute < 60) {
      let h = hour % 12;
      if (marker.startsWith('p')) h += 12;
      return { hour: h, minute, matched: ampm[0], explicit: true };
    }
  }
  const oclock = lower.match(/\b(?:at\s+)?(\d{1,2})\s*o'?clock\b/);
  if (oclock) {
    const hour = Number(oclock[1]);
    if (hour >= 0 && hour <= 23) {
      return { hour, minute: 0, matched: oclock[0], explicit: true };
    }
  }
  const h24 = lower.match(/\b(?:at\s+)?(\d{1,2}):(\d{2})\b/);
  if (h24) {
    const hour = Number(h24[1]);
    const minute = Number(h24[2]);
    if (hour >= 0 && hour <= 23 && minute < 60) {
      return { hour, minute, matched: h24[0], explicit: true };
    }
  }
  if (/\bnoon\b/.test(lower)) {
    return { hour: 12, minute: 0, matched: 'noon', explicit: true };
  }
  if (/\bmidnight\b/.test(lower)) {
    return { hour: 0, minute: 0, matched: 'midnight', explicit: true };
  }
  if (/\b(end of day|eod)\b/.test(lower)) {
    return { hour: 17, minute: 0, matched: 'end of day', explicit: true };
  }
  if (/\bmorning\b/.test(lower)) {
    return { hour: 9, minute: 0, matched: 'morning', explicit: false };
  }
  if (/\bafternoon\b/.test(lower)) {
    return { hour: 14, minute: 0, matched: 'afternoon', explicit: false };
  }
  if (/\bevening\b/.test(lower)) {
    return { hour: 19, minute: 0, matched: 'evening', explicit: false };
  }
  return null;
}

function monthFromWord(word: string): number | null {
  const cleaned = word.toLowerCase().replace(/\./g, '');
  if (cleaned.length < 3) return null;
  const index = MONTHS.findIndex((m) => m === cleaned || m.startsWith(cleaned));
  return index >= 0 ? index + 1 : null;
}

/** Resolve a single free-text date/time expression. */
export function resolveDateTime(input: string | null | undefined, opts: ResolveOptions = {}): DateResolution {
  const raw = (input ?? '').toString().trim();
  if (!raw) return fail('missing', 'No date was provided.');
  const now = opts.now ?? new Date();
  const timezone = safeZone(opts.timezone);
  const defaultHour = opts.defaultHour ?? 9;
  const today = zonedParts(now, timezone);
  const lower = raw.toLowerCase().replace(/[,\u200e\u200f]/g, ' ').replace(/\s+/g, ' ').trim();

  // 1. ISO date or datetime (with optional offset).
  const iso = raw.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i,
  );
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
      return fail('invalid', `${raw} is not a real calendar date.`);
    }
    const time = extractTime(raw);
    const hasTime = Boolean(iso[4]);
    const hour = hasTime ? Number(iso[4]) : defaultHour;
    const minute = hasTime ? Number(iso[5] ?? 0) : 0;
    if (iso[7]) {
      const normalized = raw.replace(' ', 'T');
      const parsed = new Date(normalized);
      if (Number.isNaN(parsed.getTime())) return fail('invalid', `Could not read ${raw}.`);
      return succeed(parsed, hasTime, false, null, timezone);
    }
    if (hour > 23 || minute > 59) return fail('invalid', `Could not read the time in ${raw}.`);
    const date = zonedDate(year, month, day, hour, minute, timezone);
    return succeed(date, hasTime, !hasTime && !time, hasTime ? null : 'No time given; assumed morning.', timezone);
  }

  const time = extractTime(lower);

  // 2. Numeric day/month/year (day-first, with a flag when ambiguous).
  const numeric = lower.match(/\b(\d{1,2})[\/.\-](\d{1,2})(?:[\/.\-](\d{2,4}))?\b/);
  if (numeric) {
    let day = Number(numeric[1]);
    let month = Number(numeric[2]);
    let ambiguous = false;
    let note: string | null = null;
    if (day > 12 && month <= 12) {
      // clearly day-first
    } else if (month > 12 && day <= 12) {
      const swap = day;
      day = month;
      month = swap;
    } else {
      ambiguous = true;
      note = 'Day and month could be swapped; read as day/month.';
    }
    let year = numeric[3] ? Number(numeric[3]) : today.year;
    if (year < 100) year += 2000;
    if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
      return fail('invalid', `${raw} is not a real calendar date.`);
    }
    if (!numeric[3]) {
      const candidate = zonedDate(year, month, day, 12, 0, timezone).getTime();
      if (candidate < now.getTime() - 86400000) year += 1;
    }
    const hour = time ? time.hour : defaultHour;
    const minute = time ? time.minute : 0;
    const date = zonedDate(year, month, day, hour, minute, timezone);
    return succeed(
      date,
      Boolean(time?.explicit),
      ambiguous || !time,
      [note, time ? null : 'No time given; assumed morning.'].filter(Boolean).join(' ') || null,
      timezone,
    );
  }

  // 3. Month-name dates: "12 Dec 2026", "December 12 at 3pm".
  const dayMonth = lower.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([a-z.]+)\s*(\d{4})?\b/);
  let monthFirst: RegExpMatchArray | null = null;
  if (!dayMonth) {
    monthFirst = lower.match(/\b([a-z.]+)\s+(\d{1,2})(?:st|nd|rd|th)?\s*,?\s*(\d{4})?\b/);
  }
  if (dayMonth || monthFirst) {
    let day: number;
    let monthWord: string;
    let yearText: string | undefined;
    if (dayMonth) {
      day = Number(dayMonth[1]);
      monthWord = dayMonth[2] ?? '';
      yearText = dayMonth[3];
    } else if (monthFirst) {
      monthWord = monthFirst[1] ?? '';
      day = Number(monthFirst[2]);
      yearText = monthFirst[3];
    } else {
      return fail('unrecognized', `Could not read a date in "${raw}".`);
    }
    const month = monthFromWord(monthWord);
    if (month) {
      let year = yearText ? Number(yearText) : today.year;
      if (year < 100) year += 2000;
      if (day < 1 || day > daysInMonth(year, month)) {
        return fail('invalid', `${raw} is not a real calendar date.`);
      }
      if (!yearText && zonedDate(year, month, day, 12, 0, timezone).getTime() < now.getTime() - 86400000) {
        year += 1;
      }
      const hour = time ? time.hour : defaultHour;
      const minute = time ? time.minute : 0;
      const date = zonedDate(year, month, day, hour, minute, timezone);
      return succeed(
        date,
        Boolean(time?.explicit),
        !time,
        time ? null : 'No time given; assumed morning.',
        timezone,
      );
    }
  }

  // 4. Relative day words.
  let base: Ymd | null = null;
  let note: string | null = null;
  let ambiguous = false;
  let dayWord = false;
  if (/\btoday\b/.test(lower)) {
    base = { year: today.year, month: today.month, day: today.day };
    dayWord = true;
  } else if (/\btomorrow\b/.test(lower)) {
    base = addDays(today, 1);
    dayWord = true;
  } else if (/\byesterday\b/.test(lower)) {
    base = addDays(today, -1);
    dayWord = true;
  } else if (/\btonight\b/.test(lower)) {
    base = { year: today.year, month: today.month, day: today.day };
    dayWord = true;
    note = 'Tonight assumed 7:00 PM.';
  }

  if (!base) {
    const weekdayMatch = lower.match(
      /\b(next|this|coming|on)?\s*(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/,
    );
    if (weekdayMatch) {
      const target = WEEKDAYS.indexOf(weekdayMatch[2] ?? '');
      const qualifier = weekdayMatch[1] ?? '';
      if (target >= 0) {
        const current = weekdayOf(today);
        let delta = (target - current + 7) % 7;
        if (qualifier === 'next' && delta === 0) delta = 7;
        base = addDays(today, delta);
        dayWord = true;
      }
    }
  }

  if (!base) {
    const inMatch = lower.match(/\bin\s+(\d{1,3})\s+(minute|hour|day|week|month)s?\b/);
    if (inMatch) {
      const amount = Number(inMatch[1]);
      const unit = inMatch[2];
      if (unit === 'minute' || unit === 'hour') {
        const ms = unit === 'minute' ? amount * 60000 : amount * 3600000;
        return succeed(new Date(now.getTime() + ms), true, false, null, timezone);
      }
      const days = unit === 'week' ? amount * 7 : amount;
      const start = unit === 'month' ? addMonths(today, amount) : addDays(today, days);
      const hour = time ? time.hour : defaultHour;
      const minute = time ? time.minute : 0;
      const date = zonedDate(start.year, start.month, start.day, hour, minute, timezone);
      return succeed(
        date,
        Boolean(time?.explicit),
        !time,
        time ? null : 'No time given; assumed morning.',
        timezone,
      );
    }
  }

  if (!base) {
    if (/\bnext week\b/.test(lower)) {
      base = addDays(today, 7);
      ambiguous = true;
      note = '“Next week” is approximate; pick a specific day.';
    } else if (/\bnext month\b/.test(lower)) {
      base = addMonths(today, 1);
      ambiguous = true;
      note = '“Next month” is approximate; pick a specific day.';
    } else if (/\bnext year\b/.test(lower)) {
      base = { year: today.year + 1, month: today.month, day: today.day };
      ambiguous = true;
      note = '“Next year” is approximate; pick a specific day.';
    } else if (/\bend of (the )?week\b/.test(lower) || /\beow\b/.test(lower)) {
      const current = weekdayOf(today);
      const delta = (5 - current + 7) % 7;
      base = addDays(today, delta);
      note = 'Read as Friday.';
    } else if (/\bsoon\b|\blater\b|\bsometime\b|\basap\b/.test(lower)) {
      base = addDays(today, 1);
      ambiguous = true;
      note = 'Vague timing was read as tomorrow; please make it specific.';
      dayWord = true;
    }
  }

  if (base) {
    const hour = time ? time.hour : note?.includes('Tonight') ? 19 : defaultHour;
    const minute = time ? time.minute : 0;
    const date = zonedDate(base.year, base.month, base.day, hour, minute, timezone);
    const notes: string[] = [];
    if (note) notes.push(note);
    if (!time && !note?.includes('Tonight')) notes.push('No time given; assumed morning.');
    return succeed(date, Boolean(time?.explicit) || note?.includes('Tonight') === true, ambiguous, notes.join(' ') || null, timezone);
  }

  // 5. Time only: assume today, or tomorrow when already past.
  if (time) {
    let ymd: Ymd = { year: today.year, month: today.month, day: today.day };
    let date = zonedDate(ymd.year, ymd.month, ymd.day, time.hour, time.minute, timezone);
    if (date.getTime() <= now.getTime()) {
      ymd = addDays(ymd, 1);
      date = zonedDate(ymd.year, ymd.month, ymd.day, time.hour, time.minute, timezone);
    }
    return succeed(date, true, true, 'No date given; assumed the next occurrence.', timezone);
  }

  return fail('unrecognized', `Could not read a date in "${raw}".`);
}

/** Resolve a date used by editors; returns the original input when it fails. */
export function resolveToIso(input: string, opts: ResolveOptions = {}): string | null {
  const result = resolveDateTime(input, opts);
  return result.ok ? result.iso : null;
}

function safeFormat(date: Date, timezone: string | undefined, options: Intl.DateTimeFormatOptions): string {
  try {
    return new Intl.DateTimeFormat('en-GB', { ...options, timeZone: safeZone(timezone) }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-GB', options).format(date);
  }
}

export function formatDate(iso: string | null | undefined, timezone?: string): string {
  if (!iso) return 'No date';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'No date';
  const sameYear = zonedParts(date, timezone).year === zonedParts(new Date(), timezone).year;
  return safeFormat(date, timezone, { weekday: 'short', day: 'numeric', month: 'short', year: sameYear ? undefined : 'numeric' });
}

export function formatDateShort(iso: string | null | undefined, timezone?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return safeFormat(date, timezone, { day: 'numeric', month: 'short' });
}

export function formatTime(iso: string | null | undefined, timezone?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return safeFormat(date, timezone, { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase();
}

export function formatDateTime(iso: string | null | undefined, timezone?: string): string {
  if (!iso) return 'No date';
  return `${formatDate(iso, timezone)} · ${formatTime(iso, timezone)}`;
}

export function formatDateTimeInput(iso: string | null | undefined, timezone?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const p = zonedParts(date, timezone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}`;
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${pad(m)}:${pad(s)}`;
  return `${pad(m)}:${pad(s)}`;
}

export function formatDurationLabel(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) return `${total}s`;
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m < 60) return s ? `${m}m ${s}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export function startOfDay(iso: string | Date, timezone?: string): Date {
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  const p = zonedParts(date, timezone);
  return zonedDate(p.year, p.month, p.day, 0, 0, timezone);
}

export function isSameDay(a: string | null, b: string | null, timezone?: string): boolean {
  if (!a || !b) return false;
  const pa = zonedParts(new Date(a), timezone);
  const pb = zonedParts(new Date(b), timezone);
  return pa.year === pb.year && pa.month === pb.month && pa.day === pb.day;
}

export function isOverdue(iso: string | null | undefined, now: Date = new Date()): boolean {
  if (!iso) return false;
  const date = new Date(iso);
  return !Number.isNaN(date.getTime()) && date.getTime() < now.getTime();
}

export function relativeDayLabel(iso: string | null | undefined, timezone?: string, now: Date = new Date()): string {
  if (!iso) return 'No date';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'No date';
  const a = zonedParts(date, timezone);
  const b = zonedParts(now, timezone);
  const aUtc = Date.UTC(a.year, a.month - 1, a.day);
  const bUtc = Date.UTC(b.year, b.month - 1, b.day);
  const diff = Math.round((aUtc - bUtc) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  return formatDateShort(iso, timezone);
}

/** A compact, stable timestamp for transcript messages (no locale dependency). */
export function messageTimestamp(date: Date = new Date()): string {
  return date.toISOString();
}
