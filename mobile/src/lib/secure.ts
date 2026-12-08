import * as SecureStore from 'expo-secure-store';

import { LLMProvider, STTProvider, SyncTokens } from '../types';

const NS = 'avocado';

const keys = {
  stt: (provider: STTProvider) => `${NS}.stt.${provider}`,
  llm: (provider: LLMProvider) => `${NS}.llm.${provider}`,
  syncTokens: `${NS}.sync.tokens`,
};

async function read(key: string): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

async function write(key: string, value: string): Promise<void> {
  await SecureStore.setItemAsync(key, value, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

async function remove(key: string): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(key);
  } catch {
    // Nothing to delete.
  }
}

export async function getSttKey(provider: STTProvider): Promise<string | null> {
  return read(keys.stt(provider));
}

export async function setSttKey(provider: STTProvider, key: string): Promise<void> {
  if (!key.trim()) {
    await remove(keys.stt(provider));
    return;
  }
  await write(keys.stt(provider), key.trim());
}

export async function hasSttKey(provider: STTProvider): Promise<boolean> {
  const value = await getSttKey(provider);
  return Boolean(value && value.length > 0);
}

export async function getLlmKey(provider: LLMProvider): Promise<string | null> {
  return read(keys.llm(provider));
}

export async function setLlmKey(provider: LLMProvider, key: string): Promise<void> {
  if (!key.trim()) {
    await remove(keys.llm(provider));
    return;
  }
  await write(keys.llm(provider), key.trim());
}

export async function hasLlmKey(provider: LLMProvider): Promise<boolean> {
  const value = await getLlmKey(provider);
  return Boolean(value && value.length > 0);
}

export async function loadSyncTokens(): Promise<SyncTokens | null> {
  const raw = await read(keys.syncTokens);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SyncTokens>;
    if (!parsed.access_token || !parsed.refresh_token) return null;
    return {
      access_token: parsed.access_token,
      refresh_token: parsed.refresh_token,
      token_type: parsed.token_type ?? 'bearer',
      expires_at: typeof parsed.expires_at === 'number' ? parsed.expires_at : 0,
    };
  } catch {
    return null;
  }
}

export async function saveSyncTokens(tokens: SyncTokens): Promise<void> {
  await write(keys.syncTokens, JSON.stringify(tokens));
}

export async function clearSyncTokens(): Promise<void> {
  await remove(keys.syncTokens);
}

export async function clearAllProviderKeys(): Promise<void> {
  const sttProviders: STTProvider[] = ['elevenlabs', 'fishaudio'];
  const llmProviders: LLMProvider[] = [
    'openai',
    'gemini',
    'anthropic',
    'groq',
    'openrouter',
    'deepseek',
    'mistral',
    'xai',
    'ollama',
  ];
  await Promise.all([
    ...sttProviders.map((provider) => remove(keys.stt(provider))),
    ...llmProviders.map((provider) => remove(keys.llm(provider))),
  ]);
}
