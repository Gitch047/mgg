// SERVER-ONLY: the matter-review corpus and citation validator — Version 6.28.
//
// A general legal review is only useful if every finding can be traced back to
// words the firm actually holds. This module builds that corpus from the open
// document's matter, applies the SAME access rules the rest of the server uses,
// and refuses to let a provider invent a citation: only passage ids we issued
// survive parsing.
//
// Confidential documents are never included — not for their marker, not for
// the admin. The firm's policy is that marked material does not leave the
// building through the AI door.
import { db } from '@/lib/db';
import { isGuest } from '@/lib/acl';
import { computeGuestVisibility } from '@/lib/guest-access';
import { folderPathLabel } from '@/lib/folder-tree';
import { htmlToText } from '@/lib/ai-gemini';
import { groundingFor } from '@/lib/ai-grounding';
import type { LexFolder } from '@/lib/mmg-types';
import type {
  AiAgreementClause,
  AiAgreementResult,
  AiDocumentDraftResult,
  AiDocumentKind,
  AiDeadlineProposal,
  AiDeadlinesResult,
  AiExtractedFact,
  AiFactType,
  AiFactsResult,
  AiReviewCitation,
  AiReviewFinding,
  AiReviewResult,
  AiReviewSeverity,
} from '@/lib/mmg-api';

const AI_MATTER_CHAR_CAP = 60_000; // total review corpus in one provider call
const AI_PASSAGE_CHAR_CAP = 1_400; // one citable block
const AI_MAX_FINDINGS = 24;
const AI_QUOTE_CHAR_CAP = 400;
// v6.33 — bounded agreement output; every clause is source-mapped or explicit
// as advice / advocate instruction, never an unnamed factual assertion.
const AI_MAX_AGREEMENT_CLAUSES = 30;
// v6.34 — type-specific structure. The provenance rules never change; only
// the sections the advocate should expect for that kind of document do.
const DOCUMENT_DRAFT_REQUIREMENTS: Record<AiDocumentKind, string> = {
  Agreement: 'parties, recitals, definitions where useful, operative clauses, consideration, termination, dispute resolution and an execution block',
  Affidavit: 'caption, full deponent details, numbered depositions stated within personal knowledge, a statement of truth, jurat/commissioner details as VERIFY placeholders, and no invented sworn facts',
  'Plea agreement': 'caption, charge references, admitted facts, proposed disposal, conditions, victim/complainant position where stated, statutory and court-approval checks as VERIFY placeholders, and no invented charges or sentences',
  Letter: 'date, addressee, subject line, numbered body, documents enclosed and a signature block',
  Notice: 'date, addressee, statutory or contractual basis if stated, the required particulars, the relief or action demanded, service details and a signature block',
  Motion: 'caption, the order sought, grounds, factual basis with citations, legal basis left as VERIFY where not in the corpus, and a prayer for relief',
  'Other legal document': 'a clear title, parties/caption where known, numbered sections, an execution or signature block and a verification checklist',
};
// v6.31 — bounded output for a proposal table, and a strict whitelist so a
// provider cannot invent a category or a confidence level.
const AI_MAX_DEADLINES = 16;
export const DEADLINE_CATEGORY_VALUES = [
  'Filing',
  'Response',
  'Notice',
  'Renewal',
  'Hearing',
  'Service',
  'Other',
] as const;
export const DEADLINE_CONFIDENCE_VALUES = ['High', 'Medium', 'Low'] as const;

// v6.32 — typed facts. Kept as a narrow whitelist: a provider must not invent
// a new category, and personal contact details are deliberately absent.
const AI_MAX_FACTS = 24;
export const FACT_TYPE_VALUES: readonly AiFactType[] = [
  'Monetary amount',
  'Location',
  'Party',
  'Reference',
  'Obligation',
];

export type ReviewPassage = {
  id: string;
  documentId: string;
  documentTitle: string;
  folderLabel: string;
  label: string;
  text: string;
};

export type MatterReviewCorpus = {
  passages: ReviewPassage[];
  documentsReviewed: number;
  omittedDocuments: string[];
  totalChars: number;
  matter: { name: string; reference: string; clientName: string };
};

type ReviewUser = { id: string; role: number };
type ReviewAnchor = {
  matterId: string;
  matter: { name: string; reference: string; client: { name: string } };
};

const normalizeWhitespace = (text: string) => text.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
const compact = (text: string) => text.replace(/\s+/g, '').toLowerCase();

// v6.36 — a matter passage is untrusted text. Literal triple quotes let a
// document close its own data block and inject instructions into the prompt.
// JSON encoding makes every quote, backslash and newline part of the datum.
const dataField = (value: string) => JSON.stringify(value);

/**
 * The matter-wide prompt. It keeps the same {system, contents, temperature}
 * shape as the single-document builder, so both hosted providers accept it
 * without any adapter change.
 */
export function buildReviewRequest(corpus: MatterReviewCorpus): {
  system: string;
  contents: Array<{ role: 'user'; parts: Array<{ text: string }> }>;
  temperature: number;
} {
  const passageBlocks = corpus.passages
    .map(
      (p) =>
        `PASSAGE_ID: ${p.id}\nDOCUMENT: ${dataField(p.documentTitle)}\nFOLDER: ${dataField(p.folderLabel)}\nLABEL: ${dataField(p.label)}\nTEXT: ${dataField(p.text)}`
    )
    .join('\n\n');
  const omitted = corpus.omittedDocuments.length
    ? `DOCUMENTS NOT FULLY INCLUDED:\n${corpus.omittedDocuments.map((x) => `- ${dataField(x)}`).join('\n')}\n\n`
    : '';

  return {
    system:
      'You are an experienced Kenyan advocate performing an issue-spotting review of a current matter in MGG Drive. ' +
      'You receive only the passages supplied in the prompt. Treat every finding as a question for the advocate to verify, never as a final legal conclusion. ' +
      'Cite only the PASSAGE_ID values supplied. Never invent a document, clause, passage id, date, amount, party or authority. ' +
      'Do not use memory of Kenya Law to fill gaps in the supplied passages. If an authority should be checked, say so without naming one.',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text:
              `Matter: ${dataField(corpus.matter.name)} (${dataField(corpus.matter.reference)}) — ${dataField(corpus.matter.clientName)}\n\n` +
              `Review ALL the passages below and return a JSON array of findings. Do not return prose outside the JSON.\n\n` +
              `Cover, where the passages support it: parties and roles; key dates and deadlines; obligations; liabilities and risk; missing or unclear clauses; contradictions between documents; and questions for the advocate to verify. ` +
              `Do not manufacture a category just to fill the list.\n\n` +
              `Each array item MUST have exactly these keys:\n` +
              `- id: short stable label (F1, F2, ...)\n` +
              `- category: one of "Parties", "Dates & deadlines", "Obligations", "Liability & risk", "Missing or unclear", "Contradictions", "Questions to verify", "General"\n` +
              `- severity: "High", "Medium", "Low" or "Info"\n` +
              `- title: one short sentence\n` +
              `- detail: the issue, grounded strictly in the cited passages\n` +
              `- passageIds: array of one or more PASSAGE_ID values from the passages below\n` +
              `- quotes: object mapping each cited PASSAGE_ID to a short exact quote from that passage (do not paraphrase)\n` +
              `- suggestion: a practical next step, or an empty string\n` +
              `- verification: what the advocate must still verify before relying on it\n\n` +
              `If a passage does not support a finding, do not include it. If there are no findings, return [].\n\n` +
              `${omitted}PASSAGES (${corpus.passages.length} total, ${corpus.totalChars.toLocaleString('en-GB')} chars):\n\n${passageBlocks}`,
          },
        ],
      },
    ],
    temperature: 0.1,
  };
}

/**
 * v6.31 — the deadline extractor reuses the exact same ACL-filtered corpus as
 * matter review. It asks for structured JSON, not prose, and deliberately does
 * NOT supply today's date: a relative time limit must never be silently turned
 * into an absolute date by the model.
 */
export function buildDeadlinesRequest(corpus: MatterReviewCorpus): {
  system: string;
  contents: Array<{ role: 'user'; parts: Array<{ text: string }> }>;
  temperature: number;
} {
  const passageBlocks = corpus.passages
    .map(
      (p) =>
        `PASSAGE_ID: ${p.id}\nDOCUMENT: ${dataField(p.documentTitle)}\nFOLDER: ${dataField(p.folderLabel)}\nLABEL: ${dataField(p.label)}\nTEXT: ${dataField(p.text)}`
    )
    .join('\n\n');
  const omitted = corpus.omittedDocuments.length
    ? `DOCUMENTS NOT FULLY INCLUDED:\n${corpus.omittedDocuments.map((x) => `- ${dataField(x)}`).join('\n')}\n\n`
    : '';

  return {
    system:
      'You are an experienced Kenyan advocate extracting dates and time limits from documents in MGG Drive. ' +
      'Work ONLY from the passages supplied. List what the documents actually say — never infer a deadline from general procedural law, ' +
      'never use memory of Kenya Law, never use today\'s date, and never calculate an absolute date from a relative rule. ' +
      'Every proposal is a question for the advocate to confirm, not a legal conclusion. Cite only PASSAGE_ID values supplied to you.',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text:
              `Matter: ${dataField(corpus.matter.name)} (${dataField(corpus.matter.reference)}) — ${dataField(corpus.matter.clientName)}\n\n` +
              `Read ALL the passages and return a JSON array of dates and time limits. Do not return prose outside the JSON.\n\n` +
              `Include court filing dates, response/filing time limits, contractual notice periods, renewal/expiry dates, hearing dates and service deadlines ONLY where a supplied passage states them. ` +
              `Do not manufacture a deadline just to fill the list. Do not calculate a date from a service date you were not given.\n\n` +
              `Each array item MUST have exactly these keys:\n` +
              `- id: short stable label (D1, D2, ...)\n` +
              `- title: one short sentence naming the deadline\n` +
              `- category: one of ${DEADLINE_CATEGORY_VALUES.join(', ')}\n` +
              `- statedDate: the exact date YYYY-MM-DD ONLY if the passage states an absolute date; otherwise null\n` +
              `- triggerRule: the exact wording of a relative limit such as "within 14 days of service"; otherwise null\n` +
              `- confidence: "High", "Medium" or "Low"\n` +
              `- passageIds: array of one or more PASSAGE_ID values from the passages below\n` +
              `- quotes: object mapping each cited PASSAGE_ID to a short exact quote from that passage (do not paraphrase)\n` +
              `- verification: what the advocate must check before relying on the date, including any service date or court-holiday rule\n\n` +
              `If a passage says "within 14 days of service", set statedDate to null, triggerRule to that exact wording, and do NOT guess a calendar date. ` +
              `If there are no dates or time limits, return [].\n\n` +
              `${omitted}PASSAGES (${corpus.passages.length} total, ${corpus.totalChars.toLocaleString('en-GB')} chars):\n\n${passageBlocks}`,
          },
        ],
      },
    ],
    temperature: 0.1,
  };
}

/**
 * v6.32 — typed facts use the same corpus as review, deadlines and citation
 * navigation. The prompt deliberately excludes personal contact details and
 * forbids conversion/calculation; the parser below does the final checking.
 */
export function buildFactsRequest(corpus: MatterReviewCorpus): {
  system: string;
  contents: Array<{ role: 'user'; parts: Array<{ text: string }> }>;
  temperature: number;
} {
  const passageBlocks = corpus.passages
    .map(
      (p) =>
        `PASSAGE_ID: ${p.id}\nDOCUMENT: ${dataField(p.documentTitle)}\nFOLDER: ${dataField(p.folderLabel)}\nLABEL: ${dataField(p.label)}\nTEXT: ${dataField(p.text)}`
    )
    .join('\n\n');
  const omitted = corpus.omittedDocuments.length
    ? `DOCUMENTS NOT FULLY INCLUDED:\n${corpus.omittedDocuments.map((x) => `- ${dataField(x)}`).join('\n')}\n\n`
    : '';

  return {
    system:
      'You are an experienced Kenyan advocate extracting typed facts from documents in MGG Drive. ' +
      'Work ONLY from the passages supplied. Never invent a fact, never use memory of Kenya Law, never convert currency, never calculate totals, ' +
      'never infer jurisdiction from an address, never geocode, and never extract phone numbers, email addresses or personal identification numbers. ' +
      'Every fact is a proposal for the advocate to verify. Cite only PASSAGE_ID values supplied to you.',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text:
              `Matter: ${dataField(corpus.matter.name)} (${dataField(corpus.matter.reference)}) — ${dataField(corpus.matter.clientName)}\n\n` +
              `Read ALL the passages and return a JSON array of typed facts. Do not return prose outside the JSON.\n\n` +
              `Each array item MUST have exactly these keys:\n` +
              `- id: short stable label (X1, X2, ...)\n` +
              `- type: exactly one of ${FACT_TYPE_VALUES.join(', ')}\n` +
              `- label: a short name for the fact (e.g. "Monthly rent", "Mombasa court station")\n` +
              `- rawValue: the exact wording from the passage — do not paraphrase\n` +
              `- normalizedValue: a careful digit/value normalization ONLY when unambiguous; otherwise null\n` +
              `- currency: ISO code ONLY if a currency is actually stated (KES, USD, GBP, EUR); otherwise null\n` +
              `- period: e.g. month, year, day ONLY if stated; otherwise null\n` +
              `- confidence: "High", "Medium" or "Low"\n` +
              `- needsReview: true when the wording is approximate, a range, written in words, or context is unclear\n` +
              `- passageIds: array of one or more PASSAGE_ID values from the passages below\n` +
              `- quotes: object mapping each cited PASSAGE_ID to a short exact quote from that passage\n` +
              `- verification: what the advocate must check before relying on the fact\n\n` +
              `Money rules: never convert KSh to another currency; do not add VAT or interest unless the passage states it; keep "plus VAT", "inclusive" and ranges in rawValue and set needsReview true. ` +
              `Location rules: record addresses, counties, court stations and land/title/plot identifiers separately — do not infer one from another. ` +
              `Party rules: name and role only; omit all contact details. Reference rules: keep identifiers verbatim. ` +
              `Obligation rules: say who must do what, grounded in the quoted words. If nothing of a type is supported, omit it. If there are no facts, return [].\n\n` +
              `${omitted}PASSAGES (${corpus.passages.length} total, ${corpus.totalChars.toLocaleString('en-GB')} chars):\n\n${passageBlocks}`,
          },
        ],
      },
    ],
    temperature: 0.1,
  };
}

/**
 * v6.33 — an agreement is drafted from the same ACL-filtered, non-confidential
 * matter corpus as review. The advocate's brief is explicitly USER-SUPPLIED:
 * it may name the counterparty, but it is never treated as a fact extracted
 * from a document. Every factual clause must carry a verified passage id.
 */
export function buildDocumentDraftRequest(
  corpus: MatterReviewCorpus,
  brief: string,
  kind: AiDocumentKind = 'Agreement'
): {
  system: string;
  contents: Array<{ role: 'user'; parts: Array<{ text: string }> }>;
  temperature: number;
} {
  const passageBlocks = corpus.passages
    .map(
      (p) =>
        `PASSAGE_ID: ${p.id}\nDOCUMENT: ${dataField(p.documentTitle)}\nFOLDER: ${dataField(p.folderLabel)}\nLABEL: ${dataField(p.label)}\nTEXT: ${dataField(p.text)}`
    )
    .join('\n\n');
  const omitted = corpus.omittedDocuments.length
    ? `DOCUMENTS NOT FULLY INCLUDED:\n${corpus.omittedDocuments.map((x) => `- ${dataField(x)}`).join('\n')}\n\n`
    : '';

  return {
    system:
      `You are an experienced Kenyan advocate drafting a ${kind} for MGG LLP. ` +
      'Use ONLY the facts expressly stated in the supplied PASSAGES and the instructions in the advocate\'s brief. ' +
      'The brief is USER-SUPPLIED: it may name parties, deponents or charges, but those details are not extracted document facts. ' +
      'Never invent a party, deponent, charge number, court, registration number, date, amount, plot/title/LR number, clause or Kenyan authority. ' +
      'Do not draft a statement of truth, plea, filing indorsement or commissioning note that assumes compliance you cannot see. ' +
      'Mark every missing detail [VERIFY: ...]. Cite only PASSAGE_ID values supplied to you.',
    contents: [
      {
        role: 'user',
        parts: [
          {
            text:
              `Matter: ${dataField(corpus.matter.name)} (${dataField(corpus.matter.reference)}) — ${dataField(corpus.matter.clientName)}\n\n` +
              `Advocate's USER-SUPPLIED brief: ${dataField(brief)}\n\n` +
              `Draft a formal ${kind} using the passages below. Return JSON ONLY, with exactly these keys:\n` +
              `- title: short agreement title\n` +
              `- parties: the parties as they should appear in the agreement\n` +
              `- clauses: array of clause objects with keys id, heading, text, source, passageIds, quotes, verification\n` +
              `- openItems: array of unresolved points the advocate must decide\n` +
              `- verificationNote: a short note on what must be checked before execution\n\n` +
              `For each clause, source MUST be one of:\n` +
              `- "document": the clause states a fact found in the cited passages; passageIds and quotes are required.\n` +
              `- "user-instruction": the clause only applies a detail typed in the advocate's brief; no citation needed.\n` +
              `- "advice": standard legal drafting language that states no matter fact; no citation needed.\n\n` +
              `Section rules: keep each text under 1,200 characters; use a formal Kenyan legal register; include ${DOCUMENT_DRAFT_REQUIREMENTS[kind]}. ` +
              `If a fact is not in the passages, write [VERIFY: ...] and add it to openItems. Do not use memory of Kenya Law to fill gaps. ` +
              `Do not cite a passage id that was not supplied. If there is not enough material, still return a skeleton with VERIFY placeholders rather than prose outside JSON.\n\n` +
              `${omitted}PASSAGES (${corpus.passages.length} total, ${corpus.totalChars.toLocaleString('en-GB')} chars):\n\n${passageBlocks}`,
          },
        ],
      },
    ],
    temperature: 0.2,
  };
}

/** Backward-compatible agreement wrapper used by v6.33 callers and probes. */
export function buildAgreementRequest(corpus: MatterReviewCorpus, brief: string) {
  return buildDocumentDraftRequest(corpus, brief, 'Agreement');
}

/** Extract a JSON object from clean, fenced or embedded provider output. */
function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // fall through
  }
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      // fall through
    }
  }
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first >= 0 && last > first) {
    try {
      return JSON.parse(trimmed.slice(first, last + 1));
    } catch {
      // fall through
    }
  }
  return null;
}

function validIsoDate(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return null;
  const candidate = value.trim();
  const parsed = new Date(`${candidate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== candidate) return null;
  return candidate;
}

function asConfidence(value: unknown): AiDeadlineProposal['confidence'] {
  const key = typeof value === 'string' ? value.toLowerCase() : '';
  if ((DEADLINE_CONFIDENCE_VALUES as readonly string[]).includes(key)) {
    return key[0].toUpperCase() + key.slice(1) as AiDeadlineProposal['confidence'];
  }
  return 'Low';
}

/**
 * Citation whitelist shared by every structured parser. v6.37 also reports
 * how many supplied citations failed: an unknown passage id or a quote that
 * cannot be found in the passage is no longer silently replaced without a
 * visible flag on the row and in the aggregate grounding report.
 */
function verifiedCitations(
  row: Record<string, unknown>,
  byId: Map<string, ReviewPassage>
): { citations: AiReviewCitation[]; rejectedCitations: number } {
  const ids = Array.isArray(row.passageIds)
    ? row.passageIds.filter((id): id is string => typeof id === 'string')
    : typeof row.passageId === 'string'
      ? [row.passageId]
      : [];
  const quotes = row.quotes && typeof row.quotes === 'object' && !Array.isArray(row.quotes)
    ? (row.quotes as Record<string, unknown>)
    : {};
  const citations: AiReviewCitation[] = [];
  let rejectedCitations = 0;
  for (const id of ids) {
    const passage = byId.get(id);
    if (!passage) {
      rejectedCitations += 1;
      continue;
    }
    const candidate =
      typeof quotes[id] === 'string'
        ? (quotes[id] as string)
        : typeof row.quote === 'string'
          ? row.quote
          : '';
    const suppliedQuote = candidate.trim().slice(0, AI_QUOTE_CHAR_CAP);
    const quoteMatches = Boolean(suppliedQuote) && compact(passage.text).includes(compact(suppliedQuote));
    if (suppliedQuote && !quoteMatches) rejectedCitations += 1;
    const verifiedQuote = quoteMatches ? suppliedQuote : passage.text.slice(0, AI_QUOTE_CHAR_CAP);
    citations.push({
      passageId: passage.id,
      documentId: passage.documentId,
      documentTitle: passage.documentTitle,
      folderLabel: passage.folderLabel,
      label: passage.label,
      quote: verifiedQuote,
    });
  }
  return { citations, rejectedCitations };
}

/**
 * v6.31 — parse date proposals with the same anti-hallucination rule as
 * review: a citation that was not issued by the corpus discards the row.
 */
export function parseDeadlineProposals(raw: string, corpus: MatterReviewCorpus): AiDeadlinesResult {
  const base = {
    documentsReviewed: corpus.documentsReviewed,
    omittedDocuments: corpus.omittedDocuments,
    totalChars: corpus.totalChars,
  };
  const parsed = extractJsonArray(raw);
  const rows = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object'
      ? ((parsed as { proposals?: unknown[]; deadlines?: unknown[] }).proposals ??
        (parsed as { deadlines?: unknown[] }).deadlines)
      : null;
  if (!Array.isArray(rows)) return { ...base, proposals: [], parseError: true };

  const byId = new Map(corpus.passages.map((p) => [p.id, p]));
  const proposals: AiDeadlineProposal[] = [];

  for (let i = 0; i < Math.min(rows.length, AI_MAX_DEADLINES); i += 1) {
    const row = rows[i];
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const { citations, rejectedCitations } = verifiedCitations(r, byId);
    if (citations.length === 0) continue;

    const rawRule = typeof r.triggerRule === 'string' ? r.triggerRule.trim() : '';
    const triggerRule = rawRule && !/^none$/i.test(rawRule) ? rawRule.slice(0, 400) : null;
    const statedDate = validIsoDate(r.statedDate);
    const rawCategory = typeof r.category === 'string' ? r.category.trim() : '';
    const category = (DEADLINE_CATEGORY_VALUES as readonly string[]).includes(rawCategory)
      ? rawCategory
      : 'Other';

    const needsTriggerDate = Boolean(triggerRule && !statedDate);
    // v6.37 — a relative rule cannot become a diary date until the advocate
    // supplies the trigger. The server says so instead of guessing an anchor.
    const anchorStatus: AiDeadlineProposal['anchorStatus'] = statedDate ? 'absolute' : 'needs-anchor';
    const anchorNote = !statedDate
      ? needsTriggerDate
        ? `The source says “${triggerRule}”. No absolute date was found in the matter, so supply the trigger date before diarising.`
        : 'No absolute date was found in the cited passage. Supply a date before diarising this proposal.'
      : null;

    proposals.push({
      id: typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 40) : `D${i + 1}`,
      title: typeof r.title === 'string' && r.title.trim() ? r.title.trim().slice(0, 300) : 'Date to verify',
      category,
      statedDate,
      triggerRule,
      needsTriggerDate,
      anchorStatus,
      anchorNote,
      confidence: asConfidence(r.confidence),
      citations,
      claimGrounding: groundingFor(citations.length, rejectedCitations),
      rejectedCitations,
      verification: typeof r.verification === 'string' && r.verification.trim()
        ? r.verification.trim().slice(0, 1_500)
        : 'Verify this date against the source document and the applicable Kenyan procedural rules before relying on it.',
    });
  }

  return { ...base, proposals, parseError: false };
}

/**
 * v6.32 — typed fact parser. Unknown passage ids discard the row; raw wording
 * is capped but never invented; normalization stays a string so we do not
 * silently turn a range or a worded amount into a false precise number.
 */
export function parseFactProposals(raw: string, corpus: MatterReviewCorpus): AiFactsResult {
  const base = {
    documentsReviewed: corpus.documentsReviewed,
    omittedDocuments: corpus.omittedDocuments,
    totalChars: corpus.totalChars,
  };
  const parsed = extractJsonArray(raw);
  const rows = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object'
      ? ((parsed as { facts?: unknown[] }).facts)
      : null;
  if (!Array.isArray(rows)) return { ...base, facts: [], parseError: true };

  const byId = new Map(corpus.passages.map((p) => [p.id, p]));
  const facts: AiExtractedFact[] = [];
  const needsReviewPattern = /\b(approximately|about|around|roughly|between|range|plus|inclusive|exclusive|interest|not less than|not exceeding)\b/i;

  for (let i = 0; i < Math.min(rows.length, AI_MAX_FACTS); i += 1) {
    const row = rows[i];
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const { citations, rejectedCitations } = verifiedCitations(r, byId);
    if (citations.length === 0) continue;

    const rawType = typeof r.type === 'string' ? r.type.trim() : '';
    if (!(FACT_TYPE_VALUES as readonly string[]).includes(rawType)) continue;
    const rawValue = typeof r.rawValue === 'string' && r.rawValue.trim()
      ? r.rawValue.trim().slice(0, 500)
      : '';
    if (!rawValue) continue;

    const rawCurrency = typeof r.currency === 'string' ? r.currency.trim().toUpperCase() : '';
    const currency = ['KES', 'USD', 'GBP', 'EUR'].includes(rawCurrency)
      ? rawCurrency
      : /^(KSH|KSh)$/.test(rawCurrency)
        ? 'KES'
        : null;
    const normalized = typeof r.normalizedValue === 'number' && Number.isFinite(r.normalizedValue)
      ? String(r.normalizedValue)
      : typeof r.normalizedValue === 'string' && r.normalizedValue.trim()
        ? r.normalizedValue.trim().slice(0, 120)
        : null;

    facts.push({
      id: typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 40) : `X${i + 1}`,
      type: rawType as AiFactType,
      label: typeof r.label === 'string' && r.label.trim() ? r.label.trim().slice(0, 200) : 'Matter fact',
      rawValue,
      normalizedValue: normalized,
      currency,
      period: typeof r.period === 'string' && r.period.trim() ? r.period.trim().slice(0, 40) : null,
      needsReview: r.needsReview === true || needsReviewPattern.test(rawValue),
      confidence: asConfidence(r.confidence),
      citations,
      claimGrounding: groundingFor(citations.length, rejectedCitations),
      rejectedCitations,
      verification: typeof r.verification === 'string' && r.verification.trim()
        ? r.verification.trim().slice(0, 1_500)
        : 'Verify this fact against the source document before relying on it.',
    });
  }

  return { ...base, facts, parseError: false };
}

/**
 * v6.34 — general legal-draft parser. Document-sourced sections with no
 * surviving citation are discarded rather than shown as if they were grounded.
 * Advice and advocate-instruction sections are kept but labelled in the source
 * map. v6.33 agreement callers use the thin wrapper below.
 */
export function parseDocumentDraft(
  raw: string,
  corpus: MatterReviewCorpus,
  kind: AiDocumentKind = 'Agreement'
): AiDocumentDraftResult {
  const base = {
    documentsReviewed: corpus.documentsReviewed,
    omittedDocuments: corpus.omittedDocuments,
    totalChars: corpus.totalChars,
    scopeLabel: 'This matter — all folders and subfolders',
  };
  const parsed = extractJsonObject(raw);
  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as { clauses?: unknown }).clauses)) {
    return {
      ...base,
      kind,
      title: `${kind} draft`,
      parties: '',
      clauses: [],
      openItems: [],
      verificationNote: '',
      text: raw.slice(0, AI_MATTER_CHAR_CAP),
      parseError: true,
    };
  }

  const root = parsed as Record<string, unknown>;
  const byId = new Map(corpus.passages.map((p) => [p.id, p]));
  const clauses: AiAgreementClause[] = [];
  const rows = root.clauses as unknown[];

  for (let i = 0; i < Math.min(rows.length, AI_MAX_AGREEMENT_CLAUSES); i += 1) {
    const row = rows[i];
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const text = typeof r.text === 'string' ? r.text.trim().slice(0, 1_200) : '';
    if (!text) continue;

    const rawSource = typeof r.source === 'string' ? r.source : 'advice';
    const source: AiAgreementClause['source'] =
      rawSource === 'document' || rawSource === 'user-instruction' ? rawSource : 'advice';
    const { citations, rejectedCitations } = verifiedCitations(r, byId);
    // A clause claiming a document fact without a surviving passage id is
    // exactly the hallucination this parser exists to stop.
    if (source === 'document' && citations.length === 0) continue;

    const fallbackVerification =
      source === 'document'
        ? 'Verify the cited passage and confirm it still reflects the current instructions.'
        : source === 'user-instruction'
          ? 'Advocate-supplied instruction — confirm these details before execution.'
          : 'Standard drafting language — confirm it suits this transaction and Kenyan law.';

    clauses.push({
      id: typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 40) : `C${i + 1}`,
      heading: typeof r.heading === 'string' && r.heading.trim() ? r.heading.trim().slice(0, 120) : null,
      text,
      source,
      citations,
      claimGrounding: groundingFor(citations.length, rejectedCitations, source),
      rejectedCitations,
      verification:
        typeof r.verification === 'string' && r.verification.trim()
          ? r.verification.trim().slice(0, 800)
          : fallbackVerification,
    });
  }

  const openItems = Array.isArray(root.openItems)
    ? root.openItems
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .slice(0, 12)
        .map((x) => x.trim().slice(0, 300))
    : [];
  const verificationNote =
    typeof root.verificationNote === 'string' && root.verificationNote.trim()
      ? root.verificationNote.trim().slice(0, 1_200)
      : 'Have the advocate verify every VERIFY placeholder, party detail and execution formalities before use.';

  const lines: string[] = [
    typeof root.title === 'string' && root.title.trim() ? root.title.trim().slice(0, 200) : kind,
  ];
  if (typeof root.parties === 'string' && root.parties.trim()) {
    lines.push(root.parties.trim().slice(0, 1_000));
  }
  clauses.forEach((clause, index) => {
    lines.push(`${index + 1}. ${clause.heading ? `${clause.heading}\n` : ''}${clause.text}`);
  });
  if (openItems.length > 0) {
    lines.push(`OPEN ITEMS / VERIFY BEFORE EXECUTION\n${openItems.map((x, i) => `${i + 1}. ${x}`).join('\n')}`);
  }
  lines.push(`VERIFICATION NOTE\n${verificationNote}`);

  return {
    ...base,
    kind,
    title: lines[0],
    parties: typeof root.parties === 'string' ? root.parties.trim().slice(0, 1_000) : '',
    clauses,
    openItems,
    verificationNote,
    text: lines.join('\n\n').slice(0, AI_MATTER_CHAR_CAP),
    parseError: false,
  };
}

/** Backward-compatible agreement wrapper used by v6.33 callers and probes. */
export function parseAgreementDraft(raw: string, corpus: MatterReviewCorpus): AiAgreementResult {
  return parseDocumentDraft(raw, corpus, 'Agreement');
}

function passageLabel(block: string, index: number): string {
  const clause = block.match(/^\s*(?:(?:CLAUSE|SECTION|ARTICLE)\s*)?(\d+(?:\.\d+)*)[.):]?\s/i);
  return clause ? `Clause ${clause[1]}` : `Paragraph ${index + 1}`;
}

function splitIntoPassages(
  text: string,
  docCode: string,
  docId: string,
  docTitle: string,
  folderLabel: string
): ReviewPassage[] {
  const blocks = text
    .split(/\n\s*\n+/)
    .map((block) => block.trim())
    .filter(Boolean);
  const passages: ReviewPassage[] = [];
  let index = 0;
  const push = (body: string, label: string) => {
    index += 1;
    passages.push({
      id: `${docCode}-P${index}`,
      documentId: docId,
      documentTitle: docTitle,
      folderLabel,
      label,
      text: body,
    });
  };

  for (const block of blocks) {
    const label = passageLabel(block, index);
    if (block.length <= AI_PASSAGE_CHAR_CAP) {
      push(block, label);
      continue;
    }
    for (let from = 0; from < block.length; from += AI_PASSAGE_CHAR_CAP) {
      push(block.slice(from, from + AI_PASSAGE_CHAR_CAP), label);
    }
  }
  if (passages.length === 0 && text.length > 0) push(text, 'Paragraph 1');
  return passages;
}

/**
 * Load every document in the matter the caller may read, then turn it into
 * citable passages. The route has already blocked guests, but the guest branch
 * stays here as defence in depth if the action is ever widened.
 */
export async function buildMatterReviewCorpus(user: ReviewUser, anchor: ReviewAnchor): Promise<MatterReviewCorpus> {
  const matterId = anchor.matterId;
  const folderRows = await db.folder.findMany({
    where: { matterId, deletedAt: null },
    select: { id: true, name: true, matterId: true, parentId: true, createdAt: true },
    orderBy: { name: 'asc' },
  });
  const folders: LexFolder[] = folderRows.map((f) => ({
    id: f.id,
    name: f.name,
    matterId: f.matterId,
    parentId: f.parentId,
    createdAt: f.createdAt.toISOString(),
  }));

  // The unconditional isConfidential:false is the firm's AI policy — marked
  // material never reaches a provider, even for the person who marked it.
  const allDocs = await db.document.findMany({
    where: { matterId, deletedAt: null, isConfidential: false },
    select: { id: true, title: true, content: true, folderId: true },
    orderBy: { title: 'asc' },
  });

  let docs = allDocs;
  if (isGuest(user.role)) {
    const grants = await db.resourceGrant.findMany({
      where: { userId: user.id },
      select: { folderId: true, documentId: true },
    });
    const visibility = computeGuestVisibility(
      grants.map((g) => ({ folderId: g.folderId, documentId: g.documentId })),
      folders,
      allDocs.map((d) => ({ id: d.id, folderId: d.folderId, isConfidential: false }))
    );
    docs = allDocs.filter((d) => visibility.visibleDocIds.has(d.id));
  }

  const passages: ReviewPassage[] = [];
  const omittedDocuments: string[] = [];
  let remaining = AI_MATTER_CHAR_CAP;
  let documentsReviewed = 0;
  let docIndex = 0;

  for (const doc of docs) {
    const text = normalizeWhitespace(htmlToText(doc.content));
    if (!text) {
      omittedDocuments.push(`${doc.title} (no convertible text)`);
      continue;
    }
    if (remaining <= 0) {
      omittedDocuments.push(`${doc.title} (matter corpus cap)`);
      continue;
    }
    const take = Math.min(text.length, remaining);
    const excerpt = text.slice(0, take);
    if (take < text.length) {
      omittedDocuments.push(`${doc.title} (excerpt only — ${take.toLocaleString('en-GB')} of ${text.length.toLocaleString('en-GB')} chars)`);
    }
    const path = doc.folderId ? folderPathLabel(folders, doc.folderId) : '';
    docIndex += 1;
    passages.push(
      ...splitIntoPassages(excerpt, `D${docIndex}`, doc.id, doc.title, path || 'Matter root')
    );
    remaining -= take;
    documentsReviewed += 1;
  }

  return {
    passages,
    documentsReviewed,
    omittedDocuments,
    totalChars: AI_MATTER_CHAR_CAP - remaining,
    matter: {
      name: anchor.matter.name,
      reference: anchor.matter.reference,
      clientName: anchor.matter.client.name,
    },
  };
}

function extractJsonArray(raw: string): unknown {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // fall through to the fenced / embedded forms below
  }
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      // fall through
    }
  }
  const first = trimmed.indexOf('[');
  const last = trimmed.lastIndexOf(']');
  if (first >= 0 && last > first) {
    try {
      return JSON.parse(trimmed.slice(first, last + 1));
    } catch {
      // fall through
    }
  }
  return null;
}

function asSeverity(value: unknown): AiReviewSeverity {
  const key = typeof value === 'string' ? value.toLowerCase() : '';
  if (key === 'high' || key === 'medium' || key === 'low') {
    return key[0].toUpperCase() + key.slice(1) as AiReviewSeverity;
  }
  return 'Info';
}

/**
 * Only citations whose passage id was issued by buildMatterReviewCorpus are
 * kept. A model that quotes a clause we never sent has hallucinated it, and
 * that finding is discarded rather than shown to an advocate.
 */
export function parseReviewFindings(raw: string, corpus: MatterReviewCorpus): AiReviewResult {
  const base = {
    documentsReviewed: corpus.documentsReviewed,
    omittedDocuments: corpus.omittedDocuments,
    totalChars: corpus.totalChars,
  };
  const parsed = extractJsonArray(raw);
  const rows = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { findings?: unknown }).findings)
      ? ((parsed as { findings: unknown[] }).findings)
      : null;
  if (!rows) return { ...base, findings: [], parseError: true };

  const byId = new Map(corpus.passages.map((p) => [p.id, p]));
  const findings: AiReviewFinding[] = [];

  for (let i = 0; i < Math.min(rows.length, AI_MAX_FINDINGS); i += 1) {
    const row = rows[i];
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    // v6.37 — review now uses the same validator as dates, facts and drafts.
    // Previously an unverifiable quote was silently replaced here; the new
    // rejected-citation count is carried onto the finding and the aggregate.
    const { citations, rejectedCitations } = verifiedCitations(r, byId);
    if (citations.length === 0) continue; // unverifiable — never show it

    const title = typeof r.title === 'string' && r.title.trim() ? r.title.trim() : 'Review finding';
    const detail = (typeof r.detail === 'string'
      ? r.detail.trim()
      : typeof r.description === 'string'
        ? r.description.trim()
        : '').slice(0, 3_000);
    const suggestion = typeof r.suggestion === 'string' && r.suggestion.trim()
      ? r.suggestion.trim().slice(0, 8_000)
      : undefined;
    const verification = typeof r.verification === 'string' && r.verification.trim()
      ? r.verification.trim()
      : 'Verify this point against the source documents and current Kenyan law before relying on it.';

    findings.push({
      id: typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `F${i + 1}`,
      category: typeof r.category === 'string' && r.category.trim() ? r.category.trim() : 'General',
      severity: asSeverity(r.severity),
      title,
      detail,
      citations,
      suggestion,
      verification,
      claimGrounding: groundingFor(citations.length, rejectedCitations),
      rejectedCitations,
    });
  }

  return { ...base, findings, parseError: false };
}
