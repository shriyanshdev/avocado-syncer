import { CommitmentSuggestion, ExtractedSuggestion, SuggestionType } from '../types';

export interface ValidationResult {
  ok: boolean;
  suggestions: ExtractedSuggestion[];
  errors: string[];
  warnings: string[];
}

const TYPE_ALIASES: Record<string, SuggestionType> = {
  task: 'task',
  todo: 'task',
  action: 'task',
  meeting: 'meeting',
  event: 'meeting',
  call: 'meeting',
  reminder: 'reminder',
  followup: 'follow_up',
  'follow-up': 'follow_up',
  follow_up: 'follow_up',
  'follow up': 'follow_up',
  contact: 'contact_update',
  contact_update: 'contact_update',
  'contact-update': 'contact_update',
  'contact update': 'contact_update',
};

export const SUGGESTION_LABEL: Record<SuggestionType, string> = {
  task: 'Task',
  meeting: 'Meeting',
  reminder: 'Reminder',
  follow_up: 'Follow-up',
  contact_update: 'Contact update',
};

export function normalizeSuggestionType(input: unknown): SuggestionType | null {
  if (typeof input !== 'string') return null;
  const key = input.trim().toLowerCase().replace(/\s+/g, ' ');
  return TYPE_ALIASES[key] ?? TYPE_ALIASES[key.replace(/\s/g, '_')] ?? null;
}

export function requiresDate(type: SuggestionType): boolean {
  return type === 'meeting' || type === 'reminder' || type === 'follow_up';
}

export function dateFieldFor(type: SuggestionType): 'starts_at' | 'due_at' {
  return type === 'meeting' ? 'starts_at' : 'due_at';
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asNullableString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item.length > 0);
}

function asConfidence(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return 0.5;
  const normalized = num > 1 && num <= 100 ? num / 100 : num;
  return Math.min(1, Math.max(0, normalized));
}

function isIsoLike(value: string | null): boolean {
  if (!value) return false;
  return !Number.isNaN(new Date(value).getTime());
}

export interface DraftLike {
  type: SuggestionType;
  title: string;
  starts_at?: string | null;
  due_at?: string | null;
}

/** Blockers that prevent approval. */
export function validateDraft(draft: DraftLike): string[] {
  const errors: string[] = [];
  if (!draft.title.trim()) errors.push('A title is required.');
  if (draft.type === 'meeting') {
    if (!draft.starts_at) errors.push('Add a date and time before approving this meeting.');
    else if (!isIsoLike(draft.starts_at)) errors.push('The meeting date is not a real date.');
  }
  if (draft.type === 'reminder' || draft.type === 'follow_up') {
    if (!draft.due_at) errors.push(`Add a due date before approving this ${SUGGESTION_LABEL[draft.type].toLowerCase()}.`);
    else if (!isIsoLike(draft.due_at)) errors.push('The due date is not a real date.');
  }
  return errors;
}

/**
 * Validates an LLM extraction response. Tolerant of common aliases and fences,
 * strict about types, titles and dates. Items with missing required dates are
 * kept so the user can fix them in Review, with a warning attached.
 */
export function validateExtraction(input: unknown, sourceMessageIds?: ReadonlySet<string>): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  let rawItems: unknown[] = [];

  let payload: unknown = input;
  if (typeof input === 'string') {
    const cleaned = input
      .replace(/^\s*```(?:json)?/i, '')
      .replace(/```\s*$/i, '')
      .trim();
    try {
      payload = JSON.parse(cleaned);
    } catch {
      return { ok: false, suggestions: [], errors: ['The model did not return valid JSON.'], warnings: [] };
    }
  }

  if (Array.isArray(payload)) {
    rawItems = payload;
  } else if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    const candidate = obj.suggestions ?? obj.items ?? obj.commitments ?? obj.results;
    if (Array.isArray(candidate)) rawItems = candidate;
    else {
      return {
        ok: false,
        suggestions: [],
        errors: ['The response is missing a suggestions array.'],
        warnings: [],
      };
    }
  } else {
    return { ok: false, suggestions: [], errors: ['The response was empty.'], warnings: [] };
  }

  const suggestions: ExtractedSuggestion[] = [];

  rawItems.forEach((item, index) => {
    if (!item || typeof item !== 'object') {
      errors.push(`Suggestion ${index + 1} is not an object.`);
      return;
    }
    const obj = item as Record<string, unknown>;
    const type = normalizeSuggestionType(obj.type ?? obj.kind ?? obj.category);
    if (!type) {
      errors.push(`Suggestion ${index + 1} has an unknown type.`);
      return;
    }
    const title = asString(obj.title ?? obj.name ?? obj.summary);
    if (!title) {
      errors.push(`Suggestion ${index + 1} has no title.`);
      return;
    }
    const starts_at = asNullableString(obj.starts_at ?? obj.start_at ?? obj.start);
    const due_at = asNullableString(obj.due_at ?? obj.due ?? obj.due_date ?? obj.date);
    const ends_at = asNullableString(obj.ends_at ?? obj.end_at ?? obj.end);
    const ambiguities = asStringArray(obj.ambiguities);
    if (starts_at && !isIsoLike(starts_at)) ambiguities.push('The meeting start date could not be read.');
    if (due_at && !isIsoLike(due_at)) ambiguities.push('The due date could not be read.');
    if (ends_at && !isIsoLike(ends_at)) ambiguities.push('The meeting end date could not be read.');

    if (type === 'meeting' && !starts_at) {
      warnings.push(`“${title}” has no meeting time yet.`);
      ambiguities.push('Meeting date and time are missing.');
    }
    if ((type === 'reminder' || type === 'follow_up') && !due_at) {
      warnings.push(`“${title}” has no due date yet.`);
      ambiguities.push('Due date is missing.');
    }

    const contact_name = asNullableString(obj.contact_name ?? obj.contact ?? obj.person);
    if (type === 'contact_update' && !contact_name) {
      warnings.push(`Suggestion ${index + 1} needs a contact name.`);
    }

    const sourceIds = asStringArray(obj.source_message_ids ?? obj.source_ids ?? obj.message_ids);
    if (sourceMessageIds) {
      const verifiedIds = sourceIds.filter((id) => sourceMessageIds.has(id));
      if (verifiedIds.length === 0) {
        errors.push(`Suggestion ${index + 1} has no valid transcript source. It was not added.`);
        return;
      }
      if (verifiedIds.length !== sourceIds.length) {
        ambiguities.push('Some cited transcript messages could not be verified.');
        warnings.push(`Suggestion ${index + 1} cited transcript messages that do not exist; invalid citations were removed.`);
      }
      sourceIds.splice(0, sourceIds.length, ...verifiedIds);
    }

    suggestions.push({
      type,
      title,
      detail: asString(obj.detail ?? obj.description ?? obj.notes ?? ''),
      due_at: isIsoLike(due_at) ? due_at : null,
      starts_at: isIsoLike(starts_at) ? starts_at : null,
      ends_at: isIsoLike(ends_at) ? ends_at : null,
      contact_name,
      phone: asNullableString(obj.phone ?? obj.phone_number),
      email: asNullableString(obj.email),
      company: asNullableString(obj.company ?? obj.organization),
      participants: asStringArray(obj.participants ?? obj.people),
      confidence: asConfidence(obj.confidence),
      ambiguities,
      source_message_ids: sourceIds,
    });
  });

  return {
    ok: errors.length === 0 && suggestions.length > 0,
    suggestions,
    errors: suggestions.length === 0 ? [...errors, 'No commitments were found.'] : errors,
    warnings,
  };
}

/** Used by export/smoke: defensive credential stripping for arbitrary JSON. */
const SECRET_KEY =
  /(api[-_]?key|secret|pass(word)?|token|authorization|credentials?|private[-_]?key|access[-_]?key|(llm|stt)[-_]?key|(^|[-_])keys?$)/i;

export function stripCredentials<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripCredentials(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    Object.entries(value as Record<string, unknown>).forEach(([key, val]) => {
      if (SECRET_KEY.test(key)) return;
      out[key] = stripCredentials(val);
    });
    return out as T;
  }
  return value;
}

export function suggestionToExtracted(suggestion: CommitmentSuggestion): ExtractedSuggestion {
  return {
    type: suggestion.type,
    title: suggestion.title,
    detail: suggestion.detail,
    due_at: suggestion.due_at,
    starts_at: suggestion.starts_at,
    ends_at: suggestion.ends_at,
    contact_name: suggestion.contact_name,
    phone: suggestion.phone,
    email: suggestion.email,
    company: suggestion.company,
    participants: suggestion.participants,
    confidence: suggestion.confidence,
    ambiguities: suggestion.ambiguities,
    source_message_ids: suggestion.source_message_ids,
  };
}
