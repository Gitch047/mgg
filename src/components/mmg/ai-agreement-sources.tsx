'use client';

// v6.33 — read-only source map for a cited agreement draft.
// The insertable text stays in the rail answer above; this panel answers the
// lawyer's other question: "where did each clause come from?" Document-sourced
// clauses carry verified passage chips. Advice and advocate-instruction
// clauses are labelled as such and never pretend to be extracted facts.
import { useState } from 'react';
import { AlertTriangle, ArrowUpRight, FileSignature, FileText, ShieldQuestion } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { groundingBadgeClass, groundingLabel } from '@/lib/ai-grounding';
import type { AiAgreementResult, AiDocumentDraftResult, AiReviewCitation } from '@/lib/mmg-api';

function sourceClass(source: string): string {
  if (source === 'document') return 'bg-emerald-100 text-emerald-800 hover:bg-emerald-100';
  if (source === 'user-instruction') return 'bg-blue-100 text-blue-900 hover:bg-blue-100';
  return 'bg-muted text-muted-foreground hover:bg-muted';
}

function sourceLabel(source: string): string {
  if (source === 'document') return 'From documents';
  if (source === 'user-instruction') return 'Your instruction';
  return 'Drafting language';
}

export function AiAgreementSources({
  agreement,
  onOpenCitation,
}: {
  agreement: AiAgreementResult | AiDocumentDraftResult;
  onOpenCitation: (citation: AiReviewCitation) => void;
}) {
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());

  if (agreement.parseError) {
    return (
      <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
        The provider returned prose instead of a structured draft. The raw answer is kept above; no section can be trusted in this form. Return to the AI legal workbench and run the task again.
      </div>
    );
  }

  const allOpen = agreement.clauses.length > 0 && openIds.size === agreement.clauses.length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <FileSignature className="h-3.5 w-3.5" />
          {agreement.clauses.length} section{agreement.clauses.length === 1 ? '' : 's'} · {agreement.scopeLabel} ·{' '}
          {agreement.documentsReviewed} document{agreement.documentsReviewed === 1 ? '' : 's'} reviewed
        </span>
        {agreement.clauses.length > 0 && (
          <button
            type="button"
            className="font-medium underline underline-offset-2"
            onClick={() => setOpenIds(allOpen ? new Set() : new Set(agreement.clauses.map((c) => c.id)))}
          >
            {allOpen ? 'Collapse all' : 'Expand all'}
          </button>
        )}
      </div>

      <div className="flex items-start gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-[11px] leading-snug text-violet-900">
        <ShieldQuestion className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          Source map only. Facts from the files carry clickable passage chips. Details you typed in the brief are marked
          <strong> Your instruction</strong>. Check every <strong>VERIFY</strong> placeholder before the draft is executed.
        </span>
      </div>

      {agreement.omittedDocuments.length > 0 && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] leading-snug text-amber-900">
          {agreement.omittedDocuments.length} document{agreement.omittedDocuments.length === 1 ? '' : 's'} were excluded or
          truncated by the context cap — terms in those parts were not checked.
        </p>
      )}

      {agreement.clauses.length === 0 ? (
        <div className="rounded-lg border bg-card p-3 text-xs text-muted-foreground">
          No structured sections survived verification. The raw answer above still needs review.
        </div>
      ) : (
        agreement.clauses.map((clause) => {
          const isOpen = openIds.has(clause.id);
          return (
            <div key={clause.id} className="rounded-lg border bg-card">
              <button
                type="button"
                className="flex w-full items-start gap-2 px-3 py-2.5 text-left"
                onClick={() => setOpenIds((current) => {
                  const next = new Set(current);
                  if (next.has(clause.id)) next.delete(clause.id);
                  else next.add(clause.id);
                  return next;
                })}
                aria-expanded={isOpen}
              >
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="secondary" className={sourceClass(clause.source)}>{sourceLabel(clause.source)}</Badge>
                    {clause.claimGrounding && (
                      <Badge variant="outline" className={groundingBadgeClass(clause.claimGrounding)}>
                        {groundingLabel(clause.claimGrounding)}
                      </Badge>
                    )}
                    {clause.heading && <span className="text-[11px] font-semibold text-foreground">{clause.heading}</span>}
                  </span>
                  <span className="mt-1 block truncate text-xs text-muted-foreground">{clause.text}</span>
                </span>
                <ArrowUpRight className={`mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform ${isOpen ? 'rotate-90' : ''}`} />
              </button>

              {isOpen && (
                <div className="space-y-2 border-t px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
                  <p className="rounded-md bg-muted/30 px-2.5 py-2 text-foreground/90">{clause.text}</p>

                  {clause.citations.length > 0 ? (
                    <div className="space-y-1.5">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Source passages</p>
                      {clause.citations.map((citation) => (
                        <div key={citation.passageId} className="rounded-md border bg-muted/30 px-2.5 py-2">
                          <button
                            type="button"
                            className="flex w-full items-center justify-between gap-2 text-left text-[11px] font-medium text-primary hover:underline"
                            onClick={() => onOpenCitation(citation)}
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              <FileText className="h-3.5 w-3.5 shrink-0" />
                              <span className="truncate">{citation.documentTitle} · {citation.label}</span>
                            </span>
                            <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                          </button>
                          <p className="mt-1 max-h-[3.4em] overflow-hidden text-[11px] italic text-muted-foreground">“{citation.quote}”</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="rounded-md bg-muted/30 px-2.5 py-2 text-[11px]">
                      No document passage cited — this is {clause.source === 'user-instruction' ? 'based on your brief' : 'standard drafting language'}.
                    </p>
                  )}

                  <p className="flex items-start gap-1.5 rounded-md bg-amber-50 px-2 py-1.5 text-[11px] text-amber-900">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {clause.verification}
                  </p>
                </div>
              )}
            </div>
          );
        })
      )}

      {agreement.openItems.length > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] leading-snug text-amber-900">
          <p className="mb-1 font-semibold uppercase tracking-wide">Open items to resolve</p>
          <ul className="list-inside list-disc space-y-0.5">
            {agreement.openItems.map((item, i) => (
              <li key={`${i}-${item.slice(0, 20)}`}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      <p className="rounded-md border px-2.5 py-2 text-[11px] leading-snug text-muted-foreground">
        <strong className="text-foreground">Verification note:</strong> {agreement.verificationNote}
      </p>

      {agreement.clauses.length > 0 && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 w-full text-[11px]"
          onClick={() => setOpenIds(new Set(agreement.clauses.map((c) => c.id)))}
        >
          Show every source passage
        </Button>
      )}
    </div>
  );
}
