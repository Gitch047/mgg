// POST /api/ai/gemini — the AI provider door, kept at this path for compatibility.
//
// THE ONLY door between the browser and the hosted providers. The keys live in
// .env and are read exclusively by the server provider modules; this route's
// job is to make sure only the right people, asking only the in-scope jobs,
// about a document they may read, ever reach that call. Version 6.35 adds the
// hard gate: every provider action must be marked `viaAgent: true` by the
// supervised AI legal workbench. Only the `applied` audit receipt stays open.
//
// Guards, in order (each one testable WITHOUT touching Google):
//   401  no session                       — getUserFromRequest
//   403  role below EDITOR                — canEditFloor (guests/commenters)
//   404  unknown document                 — db lookup
//   403  no edit rights on THIS document  — the EDITOR floor (marker-only
//        documents need manager/owner, same key as editing them)
//   400  unknown action / bad body        — AI_ACTIONS
//   400  document is an unconverted upload (it has no text to work from)
//   413  oversized prompt or selection    — the AI text caps
//   429  per-user rate limit              — protects the shared free quota
//   503  GEMINI_API_KEY missing           — honest "not set up" answer
// Every SUCCESSFUL call (and every Gemini-side failure after the gates)
// writes an AI_GEMINI audit row, so the firm's trail answers "who asked the
// AI for what, on which document". The sixth verb, `applied`, is no Gemini
// call at all: it is the receipt the client files when a writer accepts a
// suggestion (Insert / Replace / a panel answer), so the trail shows BOTH
// the suggestion and the change it became. It returns right after the doc
// gates — accepting words costs Google nothing, so no quota and no key.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canEditFloor, ADMIN } from '@/lib/acl';
import { canAccessDocumentMatter } from '@/lib/matter-access';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import {
  AI_ACTIONS,
  AI_PROMPT_CHAR_CAP,
  AI_SELECTION_CHAR_CAP,
  GeminiError,
  buildRequest,
  callGemini,
  capDocumentText,
  type AiJobAction,
  geminiConfigured,
  geminiModel,
  htmlToText,
  type AiAction,
} from '@/lib/ai-gemini';
import { OpenRouterError, callOpenRouter, openRouterConfigured } from '@/lib/ai-openrouter';
import { aiAnyConfigured, aiPrimaryProvider, aiProviderModel, aiProviderOrder } from '@/lib/ai-provider';
import { AI_DOCUMENT_KINDS, type AiDocumentKind } from '@/lib/mmg-api';
import { withGrounding } from '@/lib/ai-grounding';
import {
  buildAgreementRequest,
  buildDeadlinesRequest,
  buildDocumentDraftRequest,
  buildFactsRequest,
  buildMatterReviewCorpus,
  buildReviewRequest,
  parseAgreementDraft,
  parseDeadlineProposals,
  parseDocumentDraft,
  parseFactProposals,
  parseReviewFindings,
  type MatterReviewCorpus,
} from '@/lib/ai-review';

// ── Per-user rate limiter (in-memory) ───────────────────────────────────────
// The free tier is shared by the whole firm; one user must not spend it all
// in a minute. Ten calls per minute per user is well inside Google's free
// per-minute caps and generous for real drafting work.
const AI_RATE_LIMIT_PER_MINUTE = 10;
const aiCallTimes = new Map<string, number[]>();

function rateLimited(userId: string): boolean {
  const now = Date.now();
  const window = (aiCallTimes.get(userId) ?? []).filter((t) => now - t < 60_000);
  if (window.length >= AI_RATE_LIMIT_PER_MINUTE) {
    aiCallTimes.set(userId, window);
    return true;
  }
  window.push(now);
  aiCallTimes.set(userId, window);
  return false;
}

// GET — a tiny status probe so the menu and the panel can tell the truth
// about whether Gemini is set up. Never returns the key itself.
export async function GET() {
  const primary = aiPrimaryProvider();
  return NextResponse.json({
    configured: aiAnyConfigured(),
    model: primary ? aiProviderModel(primary) : geminiModel(),
    provider: primary,
    providers: { gemini: geminiConfigured(), openrouter: openRouterConfigured() },
  });
}

export async function POST(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  // Gemini is a writing tool: editors and above (guests and commenters see
  // the menu greyed out — this is the server half of that honesty).
  if (!canEditFloor(user.role)) {
    return NextResponse.json(
      { error: `Gemini assists staff who write documents. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const action = body?.action as AiAction;
  if (!AI_ACTIONS.includes(action)) {
    return NextResponse.json({ error: 'Unknown Gemini action.' }, { status: 400 });
  }

  // v6.35 — every provider call must come from the supervised workbench. The
  // `applied` receipt is not a provider call; it is the audit half of Insert /
  // Replace and stays open so the approval gate keeps working.
  if (action !== 'applied' && body?.viaAgent !== true) {
    return NextResponse.json(
      { error: 'AI tasks must be run from the AI legal workbench.' },
      { status: 403 }
    );
  }
  const documentKind = AI_DOCUMENT_KINDS.includes(body?.documentKind)
    ? (body.documentKind as AiDocumentKind)
    : 'Agreement';

  const documentId = typeof body?.documentId === 'string' ? body.documentId : '';
  if (!documentId) {
    return NextResponse.json({ error: 'documentId is required — Gemini works on the document you have open.' }, { status: 400 });
  }
  const doc = await db.document.findUnique({
    where: { id: documentId },
    include: { matter: { include: { client: true } } },
  });
  if (!doc) return NextResponse.json({ error: 'Document not found' }, { status: 404 });
  // A recycled document is gone from the drive: no AI call on binned content.
  if (doc.deletedAt) return NextResponse.json({ error: 'Document not found' }, { status: 404 });
  // Version 6.40 — no matter access, no matter text to an outside provider.
  // This also seals the matter-wide corpus built from the anchor document.
  if (!(await canAccessDocumentMatter(user, doc))) {
    return NextResponse.json({ error: 'You do not have access to this document’s matter.' }, { status: 403 });
  }

  // Version 6.17 — the marker-only wall: a marked document reaches Gemini for
  // its marker and the admin only (same 404 the other doors give).
  if (doc.isConfidential && doc.confidentialById !== user.id && user.role !== ADMIN) {
    return NextResponse.json({ error: 'Document not found' }, { status: 404 });
  }

  // Version 6.28 — seeing a marked document is NOT permission to send it to a
  // provider. Only the marker may opt in, and the opt-in must still be live.
  if (doc.isConfidential) {
    const markerOptIn =
      doc.confidentialById === user.id && doc.aiOptInById === user.id && Boolean(doc.aiOptInAt);
    if (!markerOptIn) {
      await writeAudit(
        user.name,
        user.role,
        'AI_CONFIDENTIAL_BLOCKED',
        doc.title,
        'AI access refused — the marker has not explicitly enabled AI for this confidential document.'
      ).catch(() => undefined);
      return NextResponse.json(
        {
          error:
            'This document is marked confidential. The person who marked it must explicitly allow AI access before any text is sent to a provider.',
        },
        { status: 403 }
      );
    }
    if (action !== 'applied') {
      await writeAudit(
        user.name,
        user.role,
        'AI_CONFIDENTIAL_USE',
        doc.title,
        'Marker opt-in verified before confidential document text was sent to an AI provider.'
      ).catch(() => undefined);
    }
  }

  // The same key that guards editing guards AI: editors and above on normal
  // documents (the marker of a marked document is manager+ by construction).
  if (!canEditFloor(user.role)) {
    return NextResponse.json(
      { error: `You don't have edit access to this document. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  // ── The applied receipt ──────────────────────────────────────────────
  // Not a provider call: the client files it when a pending AI suggestion is
  // approved or rejected (Version 6.26). It gets its own audit row and stops
  // here — no quota, no key, no network.
  if (action === 'applied') {
    const mode =
      body?.mode === 'replace' || body?.mode === 'panel' || body?.mode === 'approve' || body?.mode === 'reject'
        ? body.mode
        : 'insert';
    const chars = typeof body?.chars === 'number' && Number.isFinite(body.chars) ? Math.max(0, Math.floor(body.chars)) : 0;
    await writeAudit(user.name, user.role, 'AI_GEMINI', doc.title, `applied · ${mode} · ${chars} chars`);
    return NextResponse.json({ ok: true });
  }

  // An unconverted upload has no text to summarise or chat about.
  if (doc.content === '') {
    return NextResponse.json(
      { error: 'This uploaded file has no text yet — convert it to a document first (Open the preview → Edit as document).' },
      { status: 400 }
    );
  }

  // Trimmed but NOT silently truncated — an oversized brief must meet the
  // explicit 413 guard below, not quietly lose its tail.
  const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
  const selection = typeof body?.selection === 'string' ? body.selection.trim() : '';
  const mode = typeof body?.mode === 'string' ? body.mode : undefined;
  const history = Array.isArray(body?.history)
    ? body.history
        .filter((m: unknown) => Boolean(m) && typeof (m as { role?: string }).role === 'string' && typeof (m as { text?: string }).text === 'string')
        .map((m: { role: 'user' | 'model'; text: string }) => ({
          role: m.role === 'model' ? ('model' as const) : ('user' as const),
          text: m.text.slice(0, AI_PROMPT_CHAR_CAP),
        }))
        .slice(-24)
    : [];

  if ((action === 'draft' || action === 'research' || action === 'chat' || action === 'draft-agreement' || action === 'draft-document') && prompt.length === 0) {
    return NextResponse.json({ error: 'Write what you need first — the brief cannot be empty.' }, { status: 400 });
  }
  if ((action === 'refine' || (action === 'summarize' && body?.target === 'selection')) && selection.length === 0) {
    return NextResponse.json({ error: 'Select some text in the document first.' }, { status: 400 });
  }

  // Size guards (deterministic — they run before anything network-shaped).
  if (prompt.length > AI_PROMPT_CHAR_CAP || selection.length > AI_SELECTION_CHAR_CAP) {
    return NextResponse.json({ error: 'That text is too large for one Gemini call.' }, { status: 413 });
  }

  // Free-quota protection: per user, per minute.
  if (rateLimited(user.id)) {
    return NextResponse.json(
      { error: `You are asking Gemini quickly — the limit is ${AI_RATE_LIMIT_PER_MINUTE} calls a minute. Take a breath and try again.` },
      { status: 429 }
    );
  }

  // The honest "not set up" answer — AFTER the cheap guards, so the suites
  // can test those guards with or without a key present.
  if (!aiAnyConfigured()) {
    return NextResponse.json(
      { error: 'The AI assistant is not set up on this server yet — the administrator needs to add GEMINI_API_KEY or OPENROUTER_API_KEY.' },
      { status: 503 }
    );
  }

  let matterCorpus: MatterReviewCorpus | null = null;
  let docChars = 0;
  let geminiRequest: ReturnType<typeof buildRequest>;
  if (action === 'review' || action === 'deadlines' || action === 'facts' || action === 'draft-agreement' || action === 'draft-document') {
    // Matter-wide jobs never send confidential text, even when the anchor
    // document itself was released by its marker. v6.31 deadlines, v6.32 facts
    // and v6.33/v6.34 drafting reuse this exact ACL-filtered corpus.
    matterCorpus = await buildMatterReviewCorpus(user, {
      matterId: doc.matterId,
      matter: doc.matter,
    });
    if (matterCorpus.passages.length === 0) {
      return NextResponse.json(
        { error: 'There are no readable documents with text in this matter to review yet.' },
        { status: 422 }
      );
    }
    geminiRequest = action === 'review'
      ? buildReviewRequest(matterCorpus)
      : action === 'deadlines'
        ? buildDeadlinesRequest(matterCorpus)
        : action === 'facts'
          ? buildFactsRequest(matterCorpus)
          : action === 'draft-document'
            ? buildDocumentDraftRequest(matterCorpus, prompt, documentKind)
            : buildAgreementRequest(matterCorpus, prompt);
  } else {
    const docText = capDocumentText(htmlToText(doc.content));
    docChars = docText.length;
    geminiRequest = buildRequest({
      action: action as AiJobAction,
      documentTitle: doc.title,
      documentText: docText,
      prompt,
      selection: selection || undefined,
      mode,
      history,
    });
  }

  // Version 6.23 — try each configured provider in turn. A failure after the
  // gates is still worth an audit line; a fallback success says which provider
  // answered so the trail never implies Google did when OpenRouter did.
  const actionTag = action.toUpperCase();
  const contextNote = matterCorpus
    ? `${action === 'review' ? 'matter review' : action === 'deadlines' ? 'deadline extraction' : action === 'facts' ? 'matter fact extraction' : action === 'draft-document' ? `cited ${documentKind} drafting` : 'cited agreement drafting'} (${matterCorpus.documentsReviewed} documents, ${matterCorpus.totalChars.toLocaleString('en-GB')} chars${matterCorpus.omittedDocuments.length ? `, ${matterCorpus.omittedDocuments.length} omitted/truncated` : ''})`
    : selection
      ? `highlighted passage (${selection.length} chars)`
      : `document (${docChars} chars)`;
  const order = aiProviderOrder();
  const failures: Array<{ provider: 'gemini' | 'openrouter'; code: string; detail?: string }> = [];
  let lastErr: GeminiError | OpenRouterError | null = null;

  for (const provider of order) {
    try {
      // Version 6.30 — request.signal aborts when the browser stops the task.
      // Both providers cancel their upstream fetch on that signal.
      const result =
        provider === 'openrouter'
          ? await callOpenRouter(geminiRequest, request.signal)
          : await callGemini(geminiRequest, request.signal);
      const fallbackNote =
        failures.length > 0
          ? ` · after ${failures.map((f) => `${f.provider}: ${f.code}`).join(' then ')} failed`
          : '';
      const auditTarget = matterCorpus
        ? `${doc.matter.name} / ${doc.matter.reference}`
        : doc.title;
      await writeAudit(
        user.name,
        user.role,
        'AI_GEMINI',
        auditTarget,
        `Counsel Assistant [${actionTag}] · ${contextNote} · Model: ${result.model} · via ${provider} · via AI legal workbench${fallbackNote}${prompt ? ` · "${prompt.slice(0, 80)}"` : ''}`
      );
      if (action === 'review' && matterCorpus) {
        const parsedReview = parseReviewFindings(result.text, matterCorpus);
        const review = withGrounding(parsedReview, parsedReview.findings);
        return NextResponse.json({
          text: review.parseError
            ? result.text
            : `${review.findings.length} cited finding${review.findings.length === 1 ? '' : 's'} across ${review.documentsReviewed} document${review.documentsReviewed === 1 ? '' : 's'}.`,
          model: result.model,
          provider,
          review,
        });
      }
      if (action === 'deadlines' && matterCorpus) {
        const parsedDeadlines = parseDeadlineProposals(result.text, matterCorpus);
        const deadlines = withGrounding(parsedDeadlines, parsedDeadlines.proposals);
        // A separate audit action makes the proposal trail explicit; the later
        // CALENDAR_DATE_ADDED rows record which ones the advocate accepted.
        await writeAudit(
          user.name,
          user.role,
          'AI_DEADLINES_PROPOSED',
          `${doc.matter.name} / ${doc.matter.reference}`,
          `${deadlines.proposals.length} deadline proposal${deadlines.proposals.length === 1 ? '' : 's'} across ${deadlines.documentsReviewed} document${deadlines.documentsReviewed === 1 ? '' : 's'} · Model: ${result.model} · via ${provider}${deadlines.parseError ? ' · parse warning' : ''}`
        ).catch(() => undefined);
        return NextResponse.json({
          text: deadlines.parseError
            ? result.text
            : `${deadlines.proposals.length} date${deadlines.proposals.length === 1 ? '' : 's'} to confirm across ${deadlines.documentsReviewed} document${deadlines.documentsReviewed === 1 ? '' : 's'}.`,
          model: result.model,
          provider,
          deadlines,
        });
      }
      if (action === 'facts' && matterCorpus) {
        const parsedFacts = parseFactProposals(result.text, matterCorpus);
        const facts = withGrounding(parsedFacts, parsedFacts.facts);
        await writeAudit(
          user.name,
          user.role,
          'AI_FACTS_PROPOSED',
          `${doc.matter.name} / ${doc.matter.reference}`,
          `${facts.facts.length} typed fact${facts.facts.length === 1 ? '' : 's'} across ${facts.documentsReviewed} document${facts.documentsReviewed === 1 ? '' : 's'} · Model: ${result.model} · via ${provider}${facts.parseError ? ' · parse warning' : ''}`
        ).catch(() => undefined);
        return NextResponse.json({
          text: facts.parseError
            ? result.text
            : `${facts.facts.length} fact${facts.facts.length === 1 ? '' : 's'} to confirm across ${facts.documentsReviewed} document${facts.documentsReviewed === 1 ? '' : 's'}.`,
          model: result.model,
          provider,
          facts,
        });
      }
      if (action === 'draft-agreement' && matterCorpus) {
        const parsedAgreement = parseAgreementDraft(result.text, matterCorpus);
        const agreement = withGrounding(parsedAgreement, parsedAgreement.clauses);
        await writeAudit(
          user.name,
          user.role,
          'AI_AGREEMENT_DRAFTED',
          `${doc.matter.name} / ${doc.matter.reference}`,
          `${agreement.clauses.length} clause${agreement.clauses.length === 1 ? '' : 's'} across ${agreement.documentsReviewed} document${agreement.documentsReviewed === 1 ? '' : 's'} · Model: ${result.model} · via ${provider}${agreement.parseError ? ' · parse warning' : ''}`
        ).catch(() => undefined);
        return NextResponse.json({
          text: agreement.text,
          model: result.model,
          provider,
          agreement,
        });
      }
      if (action === 'draft-document' && matterCorpus) {
        const parsedDraft = parseDocumentDraft(result.text, matterCorpus, documentKind);
        const documentDraft = withGrounding(parsedDraft, parsedDraft.clauses);
        await writeAudit(
          user.name,
          user.role,
          'AI_DOCUMENT_DRAFTED',
          `${doc.matter.name} / ${doc.matter.reference}`,
          `${documentKind}: ${documentDraft.clauses.length} section${documentDraft.clauses.length === 1 ? '' : 's'} across ${documentDraft.documentsReviewed} document${documentDraft.documentsReviewed === 1 ? '' : 's'} · Model: ${result.model} · via ${provider}${documentDraft.parseError ? ' · parse warning' : ''}`
        ).catch(() => undefined);
        return NextResponse.json({
          text: documentDraft.text,
          model: result.model,
          provider,
          documentDraft,
        });
      }
      return NextResponse.json({ text: result.text, model: result.model, provider });
    } catch (err) {
      if (!(err instanceof GeminiError || err instanceof OpenRouterError)) throw err;
      // A deliberate Stop is not a failed provider. Do not try the fallback
      // and do not write an AI_GEMINI failure row for it.
      if (err.code === 'cancelled') {
        return NextResponse.json({ error: 'Stopped by the user.', cancelled: true }, { status: 499 });
      }
      lastErr = err;
      failures.push({ provider, code: err.code, detail: err.detail });
      await writeAudit(
        user.name,
        user.role,
        'AI_GEMINI',
        doc.title,
        `Counsel Assistant [${actionTag}] · failed · ${provider} · ${err.code} · via AI legal workbench`
      ).catch(() => undefined);
    }
  }

  // Every configured provider failed. v6.34.1 — the visible error now names
  // every door that was tried. Without this, a failed OpenRouter attempt was
  // invisible and the advocate only saw Gemini's final quota message, which
  // understandably looked as though the fallback had never happened.
  if (!lastErr) {
    return NextResponse.json({ error: 'The AI assistant is not set up on this server yet.' }, { status: 503 });
  }
  const status = lastErr.code === 'rate-limited' ? 429 : lastErr.code === 'not-configured' ? 503 : 502;
  const tried = failures.map((f) => `${f.provider}: ${f.code}`);
  const attemptedNote = tried.length > 1 ? ` Attempts: ${tried.join(' → ')}.` : '';
  return NextResponse.json(
    {
      error: `${lastErr.message}${attemptedNote}`,
      detail: lastErr.detail,
      provider: order[order.length - 1],
      tried,
      details: failures
        .filter((f) => Boolean(f.detail))
        .map((f) => `${f.provider}: ${f.detail}`),
    },
    { status }
  );
}
