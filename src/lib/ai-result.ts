// Shared shape for the editor's AI result. Version 6.25 moves the answer out
// of a modal and into the right-hand rail, so the state has to be owned by
// EditorView (which renders both the menu bar and the rail) instead of living
// privately inside EditorMenuBar.
import type { AiAgreementResult, AiDocumentDraftResult, AiDeadlinesResult, AiFactsResult, AiRequestBody, AiReviewCitation, AiReviewResult } from '@/lib/mmg-api';

/** Display labels that travel with a job but are not sent to the provider. */
export type AiRunMeta = {
  title: string;
  research?: boolean;
  hasSelection?: boolean;
  /** Snapshot of the highlighted passage at dispatch time, used to warn if it
   *  changes while the provider answers. Never sent to the provider by meta. */
  anchorText?: string;
};

/** Page-level handoff when a source chip opens another matter document. */
export type EditorHandoff = {
  citation: AiReviewCitation;
  result: AiResultState | null;
};

export type AiResultState = {
  /** Kept verbatim so the workbench can reopen the exact scoped proposal. */
  job: AiRequestBody;
  title: string;
  research: boolean;
  hasSelection: boolean;
  anchorText?: string;
  text: string;
  error: string | null;
  loading: boolean;
  /** Version 6.30 — the writer pressed Stop before an answer arrived. */
  stopped?: boolean;
  /** Version 6.28 — structured, cited matter review when action is 'review'. */
  review?: AiReviewResult;
  /** Version 6.31 — cited deadline proposals when action is 'deadlines'. */
  deadlines?: AiDeadlinesResult;
  /** Version 6.32 — cited typed facts when action is 'facts'. */
  facts?: AiFactsResult;
  /** Version 6.33 — cited agreement draft when action is 'draft-agreement'. */
  agreement?: AiAgreementResult;
  /** Version 6.34 — cited general legal draft when action is 'draft-document'. */
  documentDraft?: AiDocumentDraftResult;
  /** Which provider actually answered — useful when a fallback kicks in. */
  provider?: 'gemini' | 'openrouter' | null;
  model?: string | null;
};
