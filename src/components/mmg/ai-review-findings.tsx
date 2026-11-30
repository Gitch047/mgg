'use client';

// Cited findings for the v6.28 matter review. Every finding carries at least
// one passage we actually sent to the provider; clicking a citation asks the
// editor to find and highlight that passage in TipTap.
import { ArrowUpRight, FileText, ShieldQuestion } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { groundingBadgeClass, groundingLabel } from '@/lib/ai-grounding';
import type { AiReviewCitation, AiReviewFinding, AiReviewResult } from '@/lib/mmg-api';

function severityClass(severity: AiReviewFinding['severity']): string {
  switch (severity) {
    case 'High':
      return 'bg-red-100 text-red-800 hover:bg-red-100';
    case 'Medium':
      return 'bg-amber-100 text-amber-900 hover:bg-amber-100';
    case 'Low':
      return 'bg-blue-100 text-blue-900 hover:bg-blue-100';
    default:
      return 'bg-muted text-muted-foreground hover:bg-muted';
  }
}

export function AiReviewFindings({
  review,
  onOpenCitation,
  openCount,
  onOpenCountChange,
}: {
  review: AiReviewResult;
  onOpenCitation: (citation: AiReviewCitation) => void;
  openCount: number;
  onOpenCountChange: (count: number) => void;
}) {
  if (review.parseError) {
    return (
      <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
        The provider returned prose instead of structured findings. The raw answer is kept below; no citation chips can be trusted in this form. Return to the AI legal workbench and run the task again.
      </div>
    );
  }

  if (review.findings.length === 0) {
    return (
      <div className="rounded-lg border bg-card p-3 text-xs leading-relaxed text-muted-foreground">
        No supported findings were returned. That is a valid result — the passages supplied did not raise an issue the assistant could cite.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between px-1 text-[11px] text-muted-foreground">
        <span>
          {review.findings.length} finding{review.findings.length === 1 ? '' : 's'} · {review.documentsReviewed} document{review.documentsReviewed === 1 ? '' : 's'} reviewed
        </span>
        <button
          type="button"
          className="font-medium underline underline-offset-2"
          onClick={() => onOpenCountChange(openCount === review.findings.length ? 0 : review.findings.length)}
        >
          {openCount === review.findings.length ? 'Collapse all' : 'Expand all'}
        </button>
      </div>

      {review.omittedDocuments.length > 0 && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] leading-snug text-amber-900">
          {review.omittedDocuments.length} document{review.omittedDocuments.length === 1 ? '' : 's'} were excluded or truncated by the context cap. Complete the review in smaller matters if that matters.
        </p>
      )}

      {review.findings.map((finding, index) => {
        const isOpen = openCount > index;
        return (
          <div key={finding.id} className="rounded-lg border bg-card">
            <button
              type="button"
              className="flex w-full items-start justify-between gap-2 px-3 py-2.5 text-left"
              onClick={() => onOpenCountChange(isOpen ? openCount - 1 : openCount + 1)}
              aria-expanded={isOpen}
            >
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="secondary" className={severityClass(finding.severity)}>{finding.severity}</Badge>
                  <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{finding.category}</span>
                  {finding.claimGrounding && (
                    <Badge variant="outline" className={groundingBadgeClass(finding.claimGrounding)}>
                      {groundingLabel(finding.claimGrounding)}
                    </Badge>
                  )}
                </span>
                <span className="mt-1 block text-sm font-medium leading-snug">{finding.title}</span>
              </span>
              <span className="mt-1 text-xs text-muted-foreground">{isOpen ? '−' : '+'}</span>
            </button>

            {isOpen && (
              <div className="space-y-2 border-t px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
                {finding.detail && <p className="text-foreground/90">{finding.detail}</p>}

                <div className="space-y-1.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Source passages</p>
                  {finding.citations.map((citation) => (
                    <div key={citation.passageId} className="rounded-md border bg-muted/30 px-2.5 py-2">
                      <button
                        type="button"
                        className="flex w-full items-center justify-between gap-2 text-left text-[11px] font-medium text-primary hover:underline"
                        onClick={() => onOpenCitation(citation)}
                        title="Open this passage in the editor"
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

                {finding.suggestion && (
                  <p><span className="font-semibold text-foreground">Suggested action:</span> {finding.suggestion}</p>
                )}
                <p className="flex items-start gap-1.5 rounded-md bg-amber-50 px-2 py-1.5 text-[11px] text-amber-900">
                  <ShieldQuestion className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {finding.verification}
                </p>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
