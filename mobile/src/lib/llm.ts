import { Conversation, LLMProvider } from '../types';
import { truncate } from './id';
import { validateExtraction, ValidationResult } from './validation';

export type ChatRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface LlmConfig {
  provider: LLMProvider;
  apiKey: string;
  model?: string;
}

export interface LlmProviderInfo {
  id: LLMProvider;
  label: string;
  defaultBaseUrl: string;
  defaultModel: string;
  requiresKey: boolean;
  keyPlaceholder: string;
  hint: string;
}

export const LLM_PROVIDERS: Record<LLMProvider, LlmProviderInfo> = {
  openai: {
    id: 'openai',
    label: 'OpenAI',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresKey: true,
    keyPlaceholder: 'sk-…',
    hint: 'Chat Completions API.',
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    // Gemini 2.5 Flash was retired on 1 Dec 2026 and new API keys cannot use it.
    defaultModel: 'gemini-3.5-flash-lite',
    requiresKey: true,
    keyPlaceholder: 'AIza…',
    hint: 'generateContent API.',
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-5',
    requiresKey: true,
    keyPlaceholder: 'sk-ant-…',
    hint: 'Messages API.',
  },
  groq: {
    id: 'groq',
    label: 'Groq',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    requiresKey: true,
    keyPlaceholder: 'gsk_…',
    hint: 'Fast OpenAI-compatible inference.',
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    requiresKey: true,
    keyPlaceholder: 'sk-or-…',
    hint: 'One key, many models.',
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    requiresKey: true,
    keyPlaceholder: 'sk-…',
    hint: 'OpenAI-compatible chat.',
  },
  mistral: {
    id: 'mistral',
    label: 'Mistral',
    defaultBaseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'mistral-small-latest',
    requiresKey: true,
    keyPlaceholder: '…',
    hint: 'OpenAI-compatible chat.',
  },
  xai: {
    id: 'xai',
    label: 'xAI',
    defaultBaseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-2-latest',
    requiresKey: true,
    keyPlaceholder: 'xai-…',
    hint: 'Grok via an OpenAI-compatible API.',
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama',
    defaultBaseUrl: 'http://localhost:11434/v1',
    defaultModel: 'llama3.1',
    requiresKey: false,
    keyPlaceholder: 'Not needed for local Ollama',
    hint: 'Local models; run Ollama on the same host as the app.',
  },
};

export const LLM_PROVIDER_LIST: LlmProviderInfo[] = Object.values(LLM_PROVIDERS);

export class LlmError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = 'LlmError';
    this.status = status;
  }
}

export function modelFor(config: LlmConfig): string {
  return config.model?.trim() || LLM_PROVIDERS[config.provider].defaultModel;
}

function errorDetail(status: number, body: string, provider: LLMProvider): string {
  let detail = '';
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    const err = parsed.error;
    if (typeof err === 'string') detail = err;
    else if (err && typeof err === 'object') {
      const nested = err as Record<string, unknown>;
      if (typeof nested.message === 'string') detail = nested.message;
    }
    if (!detail && typeof parsed.message === 'string') detail = parsed.message;
  } catch {
    detail = body.slice(0, 220);
  }
  const label = LLM_PROVIDERS[provider].label;
  if (status === 401) {
    return `${label} rejected the API key. Update it in Settings.${detail ? ` (${detail})` : ''}`;
  }
  if (status === 403) {
    return `${label} refused the request. The key may be restricted or its API may be disabled.${detail ? ` ${detail}` : ''}`;
  }
  if (status === 404) {
    const hint = provider === 'gemini' ? ' Use a current model such as gemini-3.5-flash-lite.' : ' Check the model name in Settings.';
    return `${label} could not find that model.${hint}${detail ? ` ${detail}` : ''}`;
  }
  if (status === 429) return `${label} is rate limiting. Wait a moment or switch providers.`;
  if (status >= 500) return `${label} had a server error (${status}). Try again shortly.`;
  return detail ? `${label}: ${detail}` : `${label} request failed (${status}).`;
}

async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  provider: LLMProvider,
  timeoutMs = 90000,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) {
      const detail = await response.text();
      console.warn(`[Avocado] ${provider} request failed (${response.status})`, detail.slice(0, 600));
      throw new LlmError(errorDetail(response.status, detail, provider), response.status);
    }
    return (await response.json()) as unknown;
  } catch (error) {
    if (error instanceof LlmError) throw error;
    if (error instanceof Error && error.name === 'AbortError') {
      throw new LlmError(`${LLM_PROVIDERS[provider].label} took too long to respond. Try again.`);
    }
    throw new LlmError(`Could not reach ${LLM_PROVIDERS[provider].label}. Check your connection.`);
  } finally {
    clearTimeout(timer);
  }
}

function textFromOpenAi(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const choices = (data as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return '';
  const first = choices[0] as { message?: { content?: unknown }; text?: unknown };
  if (typeof first.message?.content === 'string') return first.message.content;
  if (Array.isArray(first.message?.content)) {
    return first.message.content
      .map((part) => (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string' ? (part as { text: string }).text : ''))
      .join('');
  }
  if (typeof first.text === 'string') return first.text;
  return '';
}

function textFromGemini(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const candidates = (data as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return '';
  const content = (candidates[0] as { content?: { parts?: unknown } }).content;
  const parts = content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .map((part) => (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string' ? (part as { text: string }).text : ''))
    .join('');
}

type GeminiTurn = { role: 'user' | 'model'; parts: Array<{ text: string }> };

/**
 * Gemini 3+ rejects requests that start with a model turn, end with a model
 * turn, or contain empty contents. Merge consecutive turns so history from the
 * assistant screen is still accepted.
 */
function geminiTurns(messages: ChatMessage[]): GeminiTurn[] {
  const turns: GeminiTurn[] = [];
  for (const message of messages) {
    if (message.role === 'system') continue;
    const role: GeminiTurn['role'] = message.role === 'assistant' ? 'model' : 'user';
    if (turns.length === 0 && role === 'model') continue;
    const previous = turns[turns.length - 1];
    if (previous?.role === role) previous.parts.push({ text: message.content });
    else turns.push({ role, parts: [{ text: message.content }] });
  }
  if (turns.length === 0) turns.push({ role: 'user', parts: [{ text: 'Continue.' }] });
  if (turns[turns.length - 1]?.role === 'model') {
    turns.push({ role: 'user', parts: [{ text: 'Continue.' }] });
  }
  return turns;
}

function geminiStopReason(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const feedback = (data as { promptFeedback?: { blockReason?: unknown } }).promptFeedback;
  if (typeof feedback?.blockReason === 'string' && feedback.blockReason) {
    return feedback.blockReason;
  }
  const candidates = (data as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return '';
  const finish = (candidates[0] as { finishReason?: unknown }).finishReason;
  return typeof finish === 'string' ? finish : '';
}

function textFromAnthropic(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const content = (data as { content?: unknown }).content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => (part && typeof part === 'object' && (part as { type?: string }).type === 'text' && typeof (part as { text?: unknown }).text === 'string' ? (part as { text: string }).text : ''))
    .join('');
}

interface CompleteOptions {
  temperature?: number;
  maxTokens?: number;
  json?: boolean;
}

/** One completion call across all nine providers. */
export async function chatComplete(
  config: LlmConfig,
  messages: ChatMessage[],
  options: CompleteOptions = {},
): Promise<string> {
  const info = LLM_PROVIDERS[config.provider];
  const apiKey = config.apiKey.trim();
  if (info.requiresKey && !apiKey) {
    throw new LlmError(`Add your ${info.label} API key in Settings.`);
  }
  // Accept a pasted "models/gemini-..." value as well as the bare model id.
  const model = modelFor(config).replace(/^models\//i, '');
  const temperature = options.temperature ?? 0.2;
  const maxTokens = options.maxTokens ?? 2048;

  if (config.provider === 'gemini') {
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    const generationConfig: Record<string, unknown> = {
      // Gemini 3.5 Flash-Lite and 3.6+ no longer support custom sampling
      // parameters. Sending temperature can fail on current models.
      maxOutputTokens: maxTokens,
      ...(options.json ? { responseMimeType: 'application/json' } : {}),
    };
    // Gemini 3 and 4 default to medium/high thinking, which can consume the
    // whole output budget and leave no text. Keep it low for these short calls.
    if (/^gemini-(3|4)(?:[.-]|$)/i.test(model)) {
      generationConfig.thinkingConfig = { thinkingLevel: 'low' };
    }
    const body: Record<string, unknown> = {
      contents: geminiTurns(messages),
      generationConfig,
    };
    if (system) body.systemInstruction = { parts: [{ text: system }] };
    const data = await postJson(
      `${info.defaultBaseUrl}/models/${encodeURIComponent(model)}:generateContent`,
      { 'x-goog-api-key': apiKey },
      body,
      config.provider,
    );
    const text = textFromGemini(data);
    if (text) return text;
    const reason = geminiStopReason(data);
    if (reason === 'SAFETY' || reason === 'PROHIBITED_CONTENT' || reason === 'BLOCKLIST') {
      throw new LlmError('Google Gemini blocked this reply with a safety filter.');
    }
    if (reason === 'MAX_TOKENS') {
      throw new LlmError('Google Gemini ran out of output tokens before replying. Try again or choose a lighter model.');
    }
    if (reason) {
      throw new LlmError(`Google Gemini stopped before replying (${reason}). Try again.`);
    }
    throw new LlmError('Google Gemini returned an empty reply. Try again.');
  }

  if (config.provider === 'anthropic') {
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    const body: Record<string, unknown> = {
      model,
      max_tokens: maxTokens,
      temperature,
      messages: messages
        .filter((m) => m.role !== 'system')
        .map((m) => ({ role: m.role, content: m.content })),
    };
    if (system) body.system = system;
    const data = await postJson(
      `${info.defaultBaseUrl}/messages`,
      {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body,
      config.provider,
    );
    return textFromAnthropic(data);
  }

  const headers: Record<string, string> = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const body: Record<string, unknown> = {
    model,
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
    temperature,
    max_tokens: maxTokens,
  };
  const data = await postJson(`${info.defaultBaseUrl}/chat/completions`, headers, body, config.provider);
  return textFromOpenAi(data);
}

const TRANSCRIPT_CHUNK_CHARS = 20000;
const MAX_TRANSCRIPT_CHUNKS = 20;
interface TranscriptChunk {
  text: string;
  messageIds: string[];
}

/** Split only at message boundaries, except for a single oversized message. */
export function chunkTranscript(conversation: Conversation, maxChars = TRANSCRIPT_CHUNK_CHARS): TranscriptChunk[] {
  const messages = Array.isArray(conversation.transcript) ? conversation.transcript : [];
  const totalChars = messages.reduce((total, message) => total + message.text.length, 0);
  if (totalChars > maxChars * MAX_TRANSCRIPT_CHUNKS) {
    throw new LlmError('This transcript is too large to process safely in one request. Split it into smaller conversations and try again.');
  }

  const chunks: TranscriptChunk[] = [];
  let lines: string[] = [];
  let messageIds = new Set<string>();
  let length = 0;
  const flush = () => {
    if (lines.length) {
      chunks.push({ text: lines.join('\n'), messageIds: [...messageIds] });
      if (chunks.length > MAX_TRANSCRIPT_CHUNKS) {
        throw new LlmError('This transcript is too large to process safely in one request. Split it into smaller conversations and try again.');
      }
    }
    lines = [];
    messageIds = new Set<string>();
    length = 0;
  };

  for (const message of messages) {
    const prefix = `[${message.id}] ${message.speaker}: `;
    if (prefix.length >= maxChars) {
      throw new LlmError('A transcript message has oversized speaker or ID metadata and cannot be processed safely.');
    }
    let offset = 0;
    do {
      const continuedPrefix = offset ? `[${message.id}] ${message.speaker} (continued): ` : prefix;
      if (continuedPrefix.length >= maxChars) {
        throw new LlmError('A transcript message has oversized speaker or ID metadata and cannot be processed safely.');
      }
      const text = message.text.slice(offset, offset + maxChars - continuedPrefix.length);
      const line = continuedPrefix + text;
      if (length + line.length + (lines.length ? 1 : 0) > maxChars) flush();
      lines.push(line);
      messageIds.add(message.id);
      length += line.length + (lines.length > 1 ? 1 : 0);
      offset += text.length;
    } while (offset < message.text.length);
  }
  flush();
  return chunks;
}

function callerPhoneForPrompt(conversation: Conversation): string {
  const phone = conversation.caller_phone || '';
  if (!phone || !conversation.import_key) return phone;
  const digits = phone.replace(/\D+/g, '');
  return digits ? `00${digits.slice(-10)}xx` : phone;
}

function conversationHeader(conversation: Conversation): string {
  const lines = [
    `Title: ${conversation.title}`,
    `Source: ${conversation.source}`,
    `Started: ${conversation.started_at}`,
    `Participants: ${conversation.participants.join(', ') || 'unknown'}`,
  ];
  if (conversation.caller_name) lines.push(`Caller name: ${conversation.caller_name}`);
  const phone = callerPhoneForPrompt(conversation);
  if (phone) lines.push(`Caller phone: ${phone}`);
  return lines.join('\n');
}

function earlierContextBlock(context: string | undefined): string {
  if (!context || !context.trim()) return '';
  return [
    'Earlier context supplied for reference resolution only:',
    context.trim(),
    '',
  ].join('\n');
}

export async function summarizeConversation(
  conversation: Conversation,
  config: LlmConfig,
  earlierContext?: string,
): Promise<string> {
  if (!Array.isArray(conversation.transcript) || conversation.transcript.length === 0) {
    throw new LlmError('This conversation has no transcript to summarize.');
  }
  const system =
    'You are Avocado, a warm and precise commitment assistant. Summarize the conversation in 3–6 sentences. ' +
    'Cover what was discussed, what each person promised, and any open questions. Write plain prose, no headings, no bullet lists, no markdown. ' +
    'Do not invent details. Keep names. Earlier calls may be supplied only to explain references in this call; do not summarize those older calls as if they happened now.';
  const chunks = chunkTranscript(conversation);
  const partials: string[] = [];
  for (let index = 0; index < chunks.length; index += 1) {
    const chunk = chunks[index];
    if (!chunk) throw new LlmError('Could not read a transcript section. Try again.');
    const user = [
      conversationHeader(conversation),
      '',
      earlierContextBlock(earlierContext),
      chunks.length > 1 ? `Transcript section ${index + 1} of ${chunks.length}:` : 'Transcript:',
      chunk.text,
    ].join('\n');
    partials.push((await chatComplete(config, [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ], { temperature: 0.2, maxTokens: 1200 })).trim());
  }
  const text = partials.length === 1 ? partials[0] : (await chatComplete(config, [
    { role: 'system', content: system },
    { role: 'user', content: `Combine these section summaries into one accurate 3–6 sentence summary. Remove duplicates and do not add facts.\n\n${partials.map((item, index) => `Section ${index + 1}: ${item}`).join('\n\n')}` },
  ], { temperature: 0.2, maxTokens: 1200 })).trim();
  if (!text) throw new LlmError('The model returned an empty summary. Try again.');
  return text;
}

export interface ExtractionOutcome {
  result: ValidationResult;
  raw: string;
  model: string;
}

const EXTRACTION_SCHEMA = `{
  "suggestions": [
    {
      "type": "task" | "meeting" | "reminder" | "follow_up" | "contact_update",
      "title": "short imperative title",
      "detail": "one or two sentences of context",
      "due_at": "ISO-8601 datetime or null",
      "starts_at": "ISO-8601 datetime or null",
      "ends_at": "ISO-8601 datetime or null",
      "contact_name": "person name or null",
      "phone": "phone or null",
      "email": "email or null",
      "company": "company or null",
      "participants": ["names"],
      "confidence": 0.0,
      "ambiguities": ["what is unclear"],
      "source_message_ids": ["id from the transcript"]
    }
  ]
}`;

export async function extractCommitments(
  conversation: Conversation,
  config: LlmConfig,
  options: { now?: Date; timezone?: string; earlierContext?: string } = {},
): Promise<ExtractionOutcome> {
  if (!Array.isArray(conversation.transcript) || conversation.transcript.length === 0) {
    throw new LlmError('This conversation has no transcript to extract from.');
  }
  const now = options.now ?? new Date();
  const timezone = options.timezone || 'UTC';
  const system =
    'You extract commitments from conversations for Avocado. Return ONLY valid JSON matching the schema. ' +
    'A commitment is something a person promised to do, a meeting/event that was agreed, a reminder they asked for, ' +
    'a follow-up owed to someone, or durable contact information worth saving. Do not extract opinions, small talk, or hypotheticals. ' +
    'Resolve every relative date ("tomorrow", "next Friday at 3") against the supplied current time and timezone, and output ISO-8601 with an offset. ' +
    'If no date is stated, use null and add an ambiguity instead of inventing one. Meeting suggestions require starts_at. ' +
    'Reminder and follow_up suggestions require due_at. Use type contact_update only for new or corrected contact details. ' +
    'Set confidence from 0 to 1. Put every uncertainty in ambiguities. Cite the transcript message ids that justify each item. ' +
    'Prefer a few high-quality commitments over many weak ones. Use an empty array when none exist. ' +
    'Earlier calls may be supplied only to resolve references such as "him", "her", "the project" or "the usual". ' +
    'Never extract a commitment that exists only in those earlier calls. When a commitment concerns the caller and no phone number is stated, use the caller phone from the conversation header. If that number is masked (contains xx), use it only to identify the caller and leave the suggestion phone null unless the transcript states a full number.';
  const chunks = chunkTranscript(conversation);
  const sourceIds = new Set(conversation.transcript.map((message) => message.id));
  const suggestions: ValidationResult['suggestions'] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  for (let index = 0; index < chunks.length; index += 1) {
    const chunk = chunks[index];
    if (!chunk) throw new LlmError('Could not read a transcript section. Try again.');
    const user = [
      `Current time: ${now.toISOString()}`,
      `Timezone: ${timezone}`,
      '',
      conversationHeader(conversation),
      '',
      earlierContextBlock(options.earlierContext),
      chunks.length > 1 ? `Transcript section ${index + 1} of ${chunks.length} (cite only ids shown below):` : 'Transcript (cite only ids shown below):',
      chunk.text,
      '',
      'Schema:',
      EXTRACTION_SCHEMA,
      '',
      'Return only the JSON object.',
    ].join('\n');
    const raw = await chatComplete(
      config,
      [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      { temperature: 0, maxTokens: 3000, json: true },
    );
    const chunkIds = new Set(chunk.messageIds);
    const result = validateExtraction(raw, chunkIds.size ? chunkIds : sourceIds);
    suggestions.push(...result.suggestions);
    errors.push(...result.errors.filter((error) => !error.includes('No commitments were found.')));
    warnings.push(...result.warnings);
  }
  const result: ValidationResult = {
    ok: errors.length === 0 && suggestions.length > 0,
    suggestions,
    errors: suggestions.length ? errors : [...errors, 'No commitments were found.'],
    warnings,
  };
  const raw = JSON.stringify({ suggestions: result.suggestions });
  return { result, raw, model: modelFor(config) };
}

export function parseJsonLoose(raw: string): unknown {
  const cleaned = raw
    .replace(/^\s*```(?:json)?/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  const candidate = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  return JSON.parse(candidate) as unknown;
}

export async function assistantReply(
  history: ChatMessage[],
  context: string,
  config: LlmConfig,
): Promise<string> {
  const system =
    'You are Avocado, a calm, practical assistant for commitments and relationships. ' +
    'Use only the local context provided. Never invent tasks, people, dates or messages. ' +
    'When asked what is next, prioritize overdue items, then today, then upcoming. ' +
    'Be concise (under 180 words), use short paragraphs or a compact list, and end with one useful next step when appropriate. ' +
    'Do not mention that you are an AI model.';
  const messages: ChatMessage[] = [
    { role: 'system', content: `${system}\n\nLocal context:\n${truncate(context, 9000)}` },
    ...history.slice(-12),
  ];
  const text = (await chatComplete(config, messages, { temperature: 0.4, maxTokens: 1200 })).trim();
  if (!text) throw new LlmError('The assistant returned an empty reply. Try again.');
  return text;
}
