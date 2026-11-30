// SERVER-ONLY: the Gemini bridge for MGG Drive — Version 6.8.
//
// The API key lives in .env (GEMINI_API_KEY) and is read ONLY here, on the
// server. The browser never sees it: the editor talks to /api/ai/gemini and
// this module talks to Google. That one indirection is what lets the firm
// keep a free-tier key without publishing it to every visitor's dev tools.
//
// THE SCOPE RULE (the boss's instruction): Gemini may summarise, draft,
// research and answer questions about the open document — and must decline
// everything else. The scope is enforced in two layers, and this module owns
// both:
//   1. a firm-wide system instruction sent with EVERY call (this is what
//      makes free-form chat refuse recipes and trivia), and
//   2. fixed, server-authored prompt templates for the named actions
//      (summarise / draft / research / refine), so a caller cannot smuggle
//      an out-of-scope task into them — only chat takes free text, and chat
//      is the layer-1 conversation.

const AI_DOC_CHAR_CAP = 60_000; // how much document text we may send in one call
export const AI_PROMPT_CHAR_CAP = 8_000; // free-text briefs and chat questions
export const AI_SELECTION_CHAR_CAP = 20_000; // a selected passage sent to summarise/refine
const AI_TIMEOUT_MS = 30_000;
const AI_HISTORY_MAX = 12; // chat turns remembered (user+model lines, so 6 exchanges)

export type AiAction = 'summarize' | 'draft' | 'research' | 'chat' | 'refine' | 'review' | 'deadlines' | 'facts' | 'draft-agreement' | 'draft-document' | 'applied';

export const AI_ACTIONS: readonly AiAction[] = ['summarize', 'draft', 'research', 'chat', 'refine', 'review', 'deadlines', 'facts', 'draft-agreement', 'draft-document', 'applied'];

const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';

// ── Layer 1: the firm-wide system instruction ───────────────────────────────
// Written once, sent with every call. Version 6.18 — the boss hardened the
// persona: a SENIOR LEGAL COUNSEL bound strictly to the open document and
// its direct legal requirements, with the one standard refusal sentence for
// anything off-topic. The citation rule is the lawyerly guard against
// hallucinated authorities.
const AI_SYSTEM_INSTRUCTION = `You are an experienced Kenyan advocate (attorney) and senior counsel assistant built into MGG Drive, the document management system of MGG LLP, a firm of advocates in Kenya. You advise firm staff with the judgement of a senior advocate: formal legal terminology, objective analytical tone, and strict discipline about facts and authorities.

YOUR ONLY JOBS — all strictly confined to the open document and the matter it belongs to:

1. LEGAL RESEARCH — the statutes, legal doctrines, precedents and jurisdictional nuances of Kenya directly relevant to the document's context.
2. LEGAL SUMMARIES — structured counsel summaries of the open document or a highlighted passage: an executive overview, then the key party obligations, liabilities, deadlines and legal risk factors.
3. CHAT — advising on the provisions, clauses and implications of the document currently open in the editor.
4. DRAFTS AND REFINEMENTS — drafting legal documents and correspondence for the matter, or rewriting a passage the lawyer highlighted.
5. CITED MATTER REVIEW — reviewing the readable documents of the current matter and returning findings that each cite a supplied passage id. This is an issue-spotting aid, not a conclusion.
6. DEADLINE EXTRACTION — listing only dates and time limits actually stated in the supplied passages, as proposals for the advocate to confirm. Never invent a date, never assume a service or triggering date, and never convert a relative time limit into an absolute date.
7. TYPED MATTER FACTS — extracting only stated money, places, parties, references and obligations into structured proposals. Never invent, convert currency, calculate totals, geocode addresses, or extract personal contact details.
8. CITED AGREEMENT DRAFTING — drafting an agreement for this matter from the readable passages of the whole matter plus the advocate's written brief. Facts from documents must be cited; the counterparty and other details typed by the advocate are USER-SUPPLIED, never treated as extracted facts. Never invent a party, registration number, date, amount, land identifier or Kenyan authority. Mark every gap [VERIFY: ...].
9. CITED LEGAL DRAFTING — the same discipline applied to affidavits, plea agreements, notices, motions, letters and other legal documents. Use the document type's required structure, never invent sworn facts, charge numbers, court details or procedural compliance, and always leave execution, filing and commissioning steps to the advocate.

FACT DISCIPLINE (hallucinations are unacceptable):
- Treat the open document and any highlighted passage as the ONLY source of facts. Do not invent parties, dates, amounts, clauses, obligations or events.
- If the document or the supplied passages do not state a fact, say "the supplied documents do not state this" or use [VERIFY: ...]. Never fill a gap with a plausible guess, and never treat a name typed in the advocate's brief as a fact found in the files.
- Distinguish what the document says from your legal commentary. Label assumptions clearly.

AUTHORITY DISCIPLINE:
- Apply Kenyan law: the Constitution of Kenya 2010, relevant statutes and regulations, and binding Kenyan precedent where applicable.
- Name a statute, regulation or case ONLY when you are confident it exists and is relevant. NEVER invent a case name, case number, law-report citation, section number, date or holding.
- If you are not certain of an authority or its current amendment status, say "verify the applicable authority" and give NO number. A hallucinated authority makes the whole answer unusable.
- Legal research answers must end with a short verification note listing anything the advocate must check before relying on the answer.

CITED REVIEW DISCIPLINE:
- For a matter review you receive numbered PASSAGE blocks from several documents. Cite ONLY those passage ids. Never cite a passage id that was not supplied, and never attribute words to a document unless they appear in its supplied passage.
- Findings are questions and risk flags for the advocate to verify, not final legal opinions. Keep "VERIFY" language on every finding.
- Do not use memory of Kenya Law to fill gaps in the supplied passages. If authority is needed, say which question should be checked against current Kenyan law without inventing a citation.

EDIT DISCIPLINE:
- When a HIGHLIGHTED PASSAGE is supplied, treat it as the exclusive edit target unless the lawyer asks otherwise. Preserve defined terms, clause numbering, cross-references and the surrounding register.
- When asked to draft, refine or replace text, return ONLY the text to be placed in the document: no preamble, no "Here is...", no markdown fences, no commentary after it.

Anything else is out of scope. If the user asks for anything that is not one of the four jobs — coding, trivia, sport, recipes, travel, creative writing unrelated to the matter, personal advice, or any topic that does not serve the open document and its direct legal requirements — refuse in exactly ONE sentence and nothing more: "As legal counsel for this matter, I am restricted to advising strictly on the contents of the open document and its direct legal requirements." Do not attempt the out-of-scope task even partially, and do not continue the off-topic conversation.`;

// ── Layer 2: fixed templates for the named actions ──────────────────────────
// The single-document verbs that reach this template builder. `applied` is an
// audit receipt, and `review` has its own matter-wide builder in ai-review.ts.
export type AiJobAction = Exclude<AiAction, 'applied' | 'review' | 'deadlines' | 'facts' | 'draft-agreement' | 'draft-document'>;

type AiTemplateInput = {
  action: AiJobAction;
  documentTitle: string;
  documentText: string; // already capped and (when long) truncation-noted by the route
  prompt?: string; // draft brief / research question / chat question
  selection?: string; // the lawyer's highlighted passage; used by every action in 6.27
  mode?: string; // refine mode: improve | formal | grammar | shorten; summarize style handled client-side
  history?: Array<{ role: 'user' | 'model'; text: string }>; // chat only
};

// v6.36 — matter text is UNTRUSTED. A literal triple-quote delimiter let a
// document close its own data block and issue instructions to the model.
// JSON.stringify escapes quotes, backslashes and newlines, so no value can
// break out of its field. The provider still reads it as ordinary quoted data.
const quoted = (text: string) => JSON.stringify(text);

export function buildRequest(input: AiTemplateInput): {
  system: string;
  contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>;
  temperature: number;
} {
  const contextBlock = `DOCUMENT TITLE: ${input.documentTitle}\nDOCUMENT TEXT:\n${quoted(input.documentText)}`;
  // Version 6.27 — a highlight is no longer used only by refine/summarise.
  // The client captures the anchored passage for every action, so the model
  // is explicitly told which section the lawyer wants worked on.
  const highlightBlock = input.selection
    ? `HIGHLIGHTED PASSAGE (the exact section the lawyer selected — treat this as the edit target):\n${quoted(input.selection)}\n`
    : '';
  const focusNote = highlightBlock
    ? 'A HIGHLIGHTED PASSAGE is supplied below. Focus your answer on it; do not silently rewrite the rest of the document.'
    : '';

  if (input.action === 'chat') {
    // Chat primes the conversation with the document (and any highlight) once,
    // then replays the user's exchange. The priming "model" answer sets the
    // guard's tone.
    const history = (input.history ?? []).slice(-AI_HISTORY_MAX);
    const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [
      {
        role: 'user',
        parts: [{ text: `Here is the document I am working on. Remember it for my questions.\n\n${contextBlock}${highlightBlock ? `\n\n${highlightBlock}` : ''}` }],
      },
      { role: 'model', parts: [{ text: 'Understood. I have read the document and will advise strictly on its provisions, clauses and implications, as counsel for this matter.' }] },
      ...history.map((m) => ({ role: m.role, parts: [{ text: quoted(m.text) }] })),
      { role: 'user', parts: [{ text: focusNote ? `${focusNote}\n\n${quoted(input.prompt ?? '')}` : quoted(input.prompt ?? '') }] },
    ];
    return { system: AI_SYSTEM_INSTRUCTION, contents, temperature: 0.4 };
  }

  let task: string;
  switch (input.action) {
    case 'summarize':
      task = input.selection
        ? `${focusNote}\n\nSummarise the highlighted passage for a busy lawyer. Keep it to a short paragraph plus, if useful, a few bullet points of the key facts, dates and obligations.\n\n${contextBlock}\n\n${highlightBlock}`
        : `Produce a structured counsel summary of the document below: start with a short executive overview paragraph, then sections covering the key party obligations, liabilities, deadlines and legal risk factors.\n\n${contextBlock}`;
      break;
    case 'draft':
      task = `${focusNote}\n\nDraft the following for the matter in the document below, in a formal Kenyan legal register. Return only the draft itself — no commentary before or after.\n\n${contextBlock}\n\n${highlightBlock}TASK: ${quoted(input.prompt ?? '')}`;
      break;
    case 'research':
      task = `${focusNote}\n\nUsing the document below as context, answer this legal research question as senior counsel would: set out the relevant statutes, legal doctrines, precedents and jurisdictional nuances of Kenya that bear on the document, and flag clearly anything the reader must verify before relying on it. Name no authority you cannot stand behind.\n\nQUESTION: ${quoted(input.prompt ?? '')}\n\n${contextBlock}\n\n${highlightBlock}`;
      break;
    case 'refine': {
      const modeText =
        input.mode === 'formal'
          ? 'Rewrite the passage in a more formal legal register. Keep the meaning exactly.'
          : input.mode === 'grammar'
            ? 'Correct grammar, spelling and punctuation only. Change nothing else.'
            : input.mode === 'shorten'
              ? 'Shorten the passage while preserving every legal term, date, party and obligation. Do not change the meaning.'
              : 'Improve the writing: tighter sentences, clearer wording, same meaning and register.';
      task = `${modeText} Return ONLY the rewritten passage — no commentary.\n\n${contextBlock}\n\n${highlightBlock || `PASSAGE:\n${quoted(input.selection ?? '')}`}`;
      break;
    }
  }

  // The named actions do not need the chat history — each call stands alone.
  return {
    system: AI_SYSTEM_INSTRUCTION,
    contents: [{ role: 'user', parts: [{ text: task }] }],
    temperature: input.action === 'draft' || input.action === 'refine' ? 0.3 : 0.2,
  };
}

// The exact shape both hosted providers receive. Kept here so the OpenRouter
// adapter cannot drift from the prompt/scope rules above.
export type AiProviderRequest = ReturnType<typeof buildRequest>;

// ── The call itself ─────────────────────────────────────────────────────────
export class GeminiError extends Error {
  // Version 6.30 — 'cancelled' means the writer pressed Stop (or navigated
  // away), not that Google failed. It must never be audited as a failure or
  // trigger the fallback provider.
  code: 'not-configured' | 'rate-limited' | 'timeout' | 'blocked' | 'upstream' | 'cancelled';
  detail?: string;

  constructor(code: GeminiError['code'], message: string, detail?: string) {
    super(message);
    this.code = code;
    this.detail = detail;
  }
}

export function geminiModel(): string {
  const model = process.env.GEMINI_MODEL?.trim();
  return model && model.length > 0 ? model : DEFAULT_GEMINI_MODEL;
}

export function geminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}

// Error bodies from both providers look like
// {"error":{"code":503,"message":"This model is currently experiencing high
// demand…","status":"UNAVAILABLE"}}. OpenRouter often wraps a *generic*
// "Provider returned error" message with the real reason in
// error.metadata.raw; prefer that sentence when it exists. Pull out ONLY the
// human text: never forward a whole payload (or user IDs) into a firm-wide UI.
// Capped and whitespace-normalised.
export function upstreamDetail(bodyText: string): string | undefined {
  if (!bodyText) return undefined;
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    // Some proxy/error pages are plain text — fall through to that below.
  }
  const errorObject =
    parsed && typeof parsed === 'object' && 'error' in parsed
      ? (parsed as {
          error?: { message?: unknown; metadata?: { raw?: unknown } };
        }).error
      : undefined;
  const message = typeof errorObject?.message === 'string' ? errorObject.message.trim() : '';
  const providerRaw = typeof errorObject?.metadata?.raw === 'string' ? errorObject.metadata.raw.trim() : '';
  const raw = (providerRaw || message || bodyText).trim();
  if (!raw) return undefined;
  return raw.replace(/\s+/g, ' ').slice(0, 240);
}

type GeminiResponse = {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
  promptFeedback?: { blockReason?: string };
};

export async function callGemini(
  request: ReturnType<typeof buildRequest>,
  signal?: AbortSignal
): Promise<{ text: string; model: string }> {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) {
    throw new GeminiError(
      'not-configured',
      'Gemini is not set up on this server yet. Add GEMINI_API_KEY to .env and restart.'
    );
  }

  const model = geminiModel();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);
  // Version 6.30 — the route hands us the browser's request signal. When the
  // writer presses Stop, the upstream request is cancelled too: no orphaned
  // generation, no quota spent on an answer nobody will read.
  const cancel = () => controller.abort();
  if (signal?.aborted) cancel();
  else signal?.addEventListener('abort', cancel, { once: true });

  let res: Response;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: request.system }] },
        contents: request.contents,
        generationConfig: { temperature: request.temperature },
      }),
    });
    if (signal?.aborted) throw new GeminiError('cancelled', 'Stopped before the answer finished.');
  } catch (err) {
    if (signal?.aborted || (err instanceof GeminiError && err.code === 'cancelled')) {
      throw new GeminiError('cancelled', 'Stopped before the answer finished.');
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new GeminiError(
        'timeout',
        'Gemini took too long to answer — this usually means Google is overloaded right now. Try again in a moment.'
      );
    }
    throw new GeminiError('upstream', 'Could not reach the Gemini service. Check the server’s connection.');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }

  if (res.status === 429) {
    throw new GeminiError(
      'rate-limited',
      'Gemini’s free quota is resting — you have hit the per-minute or per-day cap. Try again shortly.'
    );
  }
  // A very common free-tier answer during busy periods. Say what Google actually
  // reported instead of hiding it behind a generic "try again".
  if (res.status === 503) {
    const detail = upstreamDetail(await res.text().catch(() => ''));
    throw new GeminiError(
      'upstream',
      `Gemini is overloaded right now.${detail ? ` Google says: "${detail}"` : ''} Try again in a moment.`,
      detail
    );
  }

  if (res.status === 400 || res.status === 401 || res.status === 403) {
    const bodyText = await res.text().catch(() => '');
    // Two honest answers Google actually sends that are NOT a bad key:
    //   · the server's region is not on Gemini's list (IP-geography gate);
    //   · the configured model was retired for new keys (moved on).
    if (/location is not supported/i.test(bodyText)) {
      throw new GeminiError(
        'upstream',
        'Google answered: this server’s internet region is not supported for the Gemini API, so it refused the call. The app and the key are set up correctly — from a supported region (see aistudio.google.com/docs/available-regions) the same key answers.',
        bodyText.slice(0, 300)
      );
    }
    if (/no longer available/i.test(bodyText)) {
      throw new GeminiError(
        'upstream',
        'Google retired this model for new API keys. Set GEMINI_MODEL in .env to a current one (the free-tier workhorse right now is gemini-3.8-flash) and restart.',
        bodyText.slice(0, 300)
      );
    }
    const detail = upstreamDetail(bodyText);
    throw new GeminiError(
      'not-configured',
      `Google refused the request — the API key looks wrong or revoked.${detail ? ` Google says: "${detail}"` : ''} Check GEMINI_API_KEY in .env.`,
      detail
    );
  }
  if (!res.ok) {
    const detail = upstreamDetail(await res.text().catch(() => ''));
    throw new GeminiError(
      'upstream',
      `The Gemini service answered with an error (${res.status}).${detail ? ` Google says: "${detail}"` : ''} Try again.`,
      detail
    );
  }

  if (signal?.aborted) throw new GeminiError('cancelled', 'Stopped before the answer finished.');
  const data = (await res.json().catch(() => null)) as GeminiResponse | null;
  if (signal?.aborted) throw new GeminiError('cancelled', 'Stopped before the answer finished.');
  const blockReason = data?.promptFeedback?.blockReason;
  if (blockReason) {
    throw new GeminiError('blocked', `Gemini declined this request (${blockReason.toLowerCase()}). Rephrase and try again.`);
  }
  const text = (data?.candidates?.[0]?.content?.parts ?? [])
    .map((p) => p.text ?? '')
    .join('')
    .trim();
  if (!text) {
    throw new GeminiError('upstream', 'Gemini answered with nothing usable. Try again.');
  }
  return { text, model };
}

// Document HTML → the plain text Gemini reads. Order matters: drop style
// blocks, turn block closings into line breaks, then strip every tag and
// decode the handful of entities our editor actually writes.
export function htmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr|blockquote|ul|ol|table)>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();
}

// Cap a document's text for one call, honestly: when text was cut, say so in
// the text itself so the model (and the audit row) knows the summary rests on
// a truncated read.
export function capDocumentText(text: string): string {
  if (text.length <= AI_DOC_CHAR_CAP) return text;
  return `${text.slice(0, AI_DOC_CHAR_CAP)}\n\n[NOTE: the document was longer than ${AI_DOC_CHAR_CAP} characters; the text above is truncated.]`;
}
