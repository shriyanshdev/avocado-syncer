import { CallExclusion, CallFilterMode } from '../types';

export interface CallerLike {
  name?: string | null;
  phone?: string | null;
}

/** Digits only; used for suffix comparison, never for display. */
export function normalizePhone(input: string | null | undefined): string {
  return (input ?? '').replace(/\D+/g, '');
}

/**
 * Two phone numbers match when the shorter one is a suffix of the longer one
 * and at least seven digits were compared. That covers country codes and
 * trunk prefixes without matching short extension-like strings.
 */
export function phoneMatches(a: string | null | undefined, b: string | null | undefined): boolean {
  const da = normalizePhone(a);
  const db = normalizePhone(b);
  if (!da || !db) return false;
  if (da === db) return true;
  const shorter = da.length <= db.length ? da : db;
  const longer = da.length <= db.length ? db : da;
  if (shorter.length < 7) return false;
  return longer.endsWith(shorter);
}

function normalizeName(input: string | null | undefined): string {
  return (input ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Case-insensitive name containment in either direction. */
export function nameMatches(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length < 2 || nb.length < 2) return false;
  return na.includes(nb) || nb.includes(na);
}

export interface ExclusionMatch {
  excluded: boolean;
  rule?: CallExclusion;
  reason?: 'name' | 'phone';
}

/**
 * Checks a caller (contact picker or typed name/phone) against the saved
 * exclusion list. A caller with both fields matches if either matches.
 */
export function checkExclusion(caller: CallerLike, exclusions: CallExclusion[]): ExclusionMatch {
  for (const rule of exclusions) {
    if (phoneMatches(caller.phone, rule.phone)) {
      return { excluded: true, rule, reason: 'phone' };
    }
    if (nameMatches(caller.name, rule.name)) {
      return { excluded: true, rule, reason: 'name' };
    }
  }
  return { excluded: false };
}

export function isExcluded(caller: CallerLike, exclusions: CallExclusion[]): boolean {
  return checkExclusion(caller, exclusions).excluded;
}

export interface CallFilterDecision {
  mode: CallFilterMode;
  allowed: boolean;
  match: ExclusionMatch;
}

/**
 * Applies the selected call-filter mode to a caller.
 * - off: every caller is allowed.
 * - exclude: listed callers are blocked; everyone else is allowed.
 * - include: only listed callers are allowed; everyone else is blocked.
 */
export function checkCallFilter(
  caller: CallerLike,
  mode: CallFilterMode,
  rules: CallExclusion[],
): CallFilterDecision {
  const match = checkExclusion(caller, rules);
  if (mode === 'off') return { mode, allowed: true, match };
  if (mode === 'include') return { mode, allowed: match.excluded, match };
  return { mode, allowed: !match.excluded, match };
}

export function describeRule(rule: CallExclusion): string {
  if (rule.name && rule.phone) return `${rule.name} · ${rule.phone}`;
  return rule.name || rule.phone || 'Unnamed exclusion';
}

/** "Mom" or "+1 555 010 2222" or "Mom, +1 555..." → a name/phone pair. */
export function parseExclusionInput(input: string): { name: string; phone: string } {
  const raw = input.trim();
  const phoneMatch = raw.match(/\+?\d[\d\s().-]{5,}\d/);
  if (phoneMatch) {
    const phone = phoneMatch[0].trim();
    const name = raw.replace(phoneMatch[0], '').replace(/[,;·|-]+/g, ' ').trim();
    return { name, phone };
  }
  return { name: raw, phone: '' };
}
