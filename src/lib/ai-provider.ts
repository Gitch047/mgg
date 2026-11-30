// SERVER-ONLY: which hosted model answers the editor's AI calls, and in what
// order. Both adapters receive the same locked-down prompt; this file only
// decides the queue. Keys are never read into the browser.

import { geminiConfigured, geminiModel } from './ai-gemini';
import { openRouterConfigured, openRouterModel } from './ai-openrouter';

export type AiProvider = 'gemini' | 'openrouter';

export function aiAnyConfigured(): boolean {
  return geminiConfigured() || openRouterConfigured();
}

/**
 * Default queue: OpenRouter first when its key exists, because Google's free
 * tier is the unreliable one we measured. Gemini remains the automatic second
 * try, and an explicit AI_PROVIDER=gemini puts Google back in front. A provider
 * without a key is never queued.
 */
export function aiProviderOrder(): AiProvider[] {
  const available: AiProvider[] = [];
  if (openRouterConfigured()) available.push('openrouter');
  if (geminiConfigured()) available.push('gemini');

  const preferred = process.env.AI_PROVIDER?.trim().toLowerCase();
  if ((preferred === 'gemini' || preferred === 'openrouter') && available.includes(preferred)) {
    return [preferred, ...available.filter((p) => p !== preferred)];
  }
  return available;
}

export function aiProviderModel(provider: AiProvider): string {
  return provider === 'openrouter' ? openRouterModel() : geminiModel();
}

export function aiPrimaryProvider(): AiProvider | null {
  return aiProviderOrder()[0] ?? null;
}
