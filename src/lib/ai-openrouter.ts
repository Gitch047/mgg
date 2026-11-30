// SERVER-ONLY: the OpenRouter half of the firm's AI bridge — Version 6.23.
//
// Google's free Gemini tier has no capacity guarantee (503 "high demand" or a
// 30-second stall is routine), so the app can keep a second provider behind the
// SAME /api/ai/gemini door. The browser still never sees a key: this module is
// called only by the route, on the server, with the exact same system
// instruction and prompt template Gemini receives. No scope rule is relaxed
// here — swapping the transport must not swap the lawyer.
//
// OpenRouter is OpenAI-compatible. A free key gets 50 free-model requests a
// day (1,000 after 10 purchased credits); the app's own 10/minute limiter is
// unchanged. Prompts are not logged by default, but every provider still sees
// the document text — use dummy documents for testing.

import { upstreamDetail, type AiProviderRequest } from './ai-gemini';

// The Free Models Router picks a working free model and falls back only to
// other free models. Individual :free slugs (including Gemma) are often
// temporarily rate-limited upstream even when the account quota is untouched.
const DEFAULT_OPENROUTER_MODEL = 'openrouter/free';
const DEFAULT_OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
const AI_TIMEOUT_MS = 30_000;

export class OpenRouterError extends Error {
  // Version 6.30 — 'cancelled' is a deliberate Stop, not an upstream failure.
  code: 'not-configured' | 'rate-limited' | 'timeout' | 'blocked' | 'upstream' | 'cancelled';
  detail?: string;

  constructor(code: OpenRouterError['code'], message: string, detail?: string) {
    super(message);
    this.code = code;
    this.detail = detail;
  }
}

export function openRouterModel(): string {
  const model = process.env.OPENROUTER_MODEL?.trim();
  return model && model.length > 0 ? model : DEFAULT_OPENROUTER_MODEL;
}

export function openRouterConfigured(): boolean {
  return Boolean(process.env.OPENROUTER_API_KEY && process.env.OPENROUTER_API_KEY.trim().length > 0);
}

function endpoint(): string {
  const base = (process.env.OPENROUTER_BASE_URL?.trim() || DEFAULT_OPENROUTER_BASE_URL).replace(/\/+$/, '');
  return `${base}/chat/completions`;
}

type OpenRouterChoice = {
  message?: { content?: string | Array<{ type?: string; text?: string }> };
  finish_reason?: string;
};

type OpenRouterResponse = {
  choices?: OpenRouterChoice[];
  error?: { message?: unknown };
};

export function buildOpenRouterBody(request: AiProviderRequest, model: string): Record<string, unknown> {
  return {
    model,
    messages: [
      { role: 'system', content: request.system },
      ...request.contents.map((turn) => ({
        // Gemini calls the assistant turns "model"; OpenAI/OpenRouter calls
        // them "assistant". Everything else — including the document context
        // and the fixed task text — is already built for us by buildRequest().
        role: turn.role === 'model' ? 'assistant' : 'user',
        content: turn.parts.map((part) => part.text).join(''),
      })),
    ],
    temperature: request.temperature,
  };
}

export async function callOpenRouter(
  request: AiProviderRequest,
  signal?: AbortSignal
): Promise<{ text: string; model: string; provider: 'openrouter' }> {
  const key = process.env.OPENROUTER_API_KEY?.trim();
  if (!key) {
    throw new OpenRouterError(
      'not-configured',
      'OpenRouter is not set up on this server yet. Add OPENROUTER_API_KEY to .env and restart.'
    );
  }

  const model = openRouterModel();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);
  // Version 6.30 — Stop travels from the browser through the route to here, so
  // an abandoned request is not left generating upstream.
  const cancel = () => controller.abort();
  if (signal?.aborted) cancel();
  else signal?.addEventListener('abort', cancel, { once: true });

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    authorization: `Bearer ${key}`,
    'X-OpenRouter-Title': 'MGG Drive',
  };
  const origin = process.env.APP_ORIGIN?.trim();
  if (origin) headers['HTTP-Referer'] = origin;

  let res: Response;
  try {
    res = await fetch(endpoint(), {
      method: 'POST',
      signal: controller.signal,
      headers,
      body: JSON.stringify(buildOpenRouterBody(request, model)),
    });
    if (signal?.aborted) throw new OpenRouterError('cancelled', 'Stopped before the answer finished.');
  } catch (err) {
    if (signal?.aborted || (err instanceof OpenRouterError && err.code === 'cancelled')) {
      throw new OpenRouterError('cancelled', 'Stopped before the answer finished.');
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new OpenRouterError('timeout', 'OpenRouter took too long to answer. Try again in a moment.');
    }
    throw new OpenRouterError('upstream', 'Could not reach OpenRouter. Check the server’s connection.');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }

  if (res.status === 429) {
    const detail = upstreamDetail(await res.text().catch(() => ''));
    throw new OpenRouterError(
      'rate-limited',
      `OpenRouter is rate-limiting this request.${detail ? ` It says: "${detail}"` : ''} Try again, switch free model, or add credits.`,
      detail
    );
  }
  if (res.status === 401 || res.status === 403) {
    const detail = upstreamDetail(await res.text().catch(() => ''));
    throw new OpenRouterError(
      'not-configured',
      `OpenRouter refused the key.${detail ? ` It says: "${detail}"` : ''} Check OPENROUTER_API_KEY in .env.`,
      detail
    );
  }
  if (!res.ok) {
    const detail = upstreamDetail(await res.text().catch(() => ''));
    throw new OpenRouterError(
      'upstream',
      `OpenRouter answered with an error (${res.status}).${detail ? ` It says: "${detail}"` : ''} Try again.`,
      detail
    );
  }

  if (signal?.aborted) throw new OpenRouterError('cancelled', 'Stopped before the answer finished.');
  const data = (await res.json().catch(() => null)) as OpenRouterResponse | null;
  if (signal?.aborted) throw new OpenRouterError('cancelled', 'Stopped before the answer finished.');
  const choice = data?.choices?.[0];
  const raw = choice?.message?.content;
  const text = (Array.isArray(raw)
    ? raw.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('')
    : typeof raw === 'string'
      ? raw
      : ''
  ).trim();

  if (choice?.finish_reason === 'content_filter') {
    throw new OpenRouterError('blocked', 'OpenRouter declined this answer under its content policy. Rephrase and try again.');
  }
  if (!text) {
    const detail = upstreamDetail(typeof data?.error?.message === 'string' ? data.error.message : '');
    throw new OpenRouterError('upstream', 'OpenRouter answered with nothing usable. Try again.', detail);
  }
  return { text, model, provider: 'openrouter' };
}
