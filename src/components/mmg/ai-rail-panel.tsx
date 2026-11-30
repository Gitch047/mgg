'use client';

// AI RAIL PANEL — v6.35. This rail no longer starts AI work. It is the
// side-by-side READ/DECIDE surface for proposals that came back through the
// AI legal workbench. Copy or save the answer, open a cited source, and insert
// or replace text — which still lands unsaved until Approve & save.
//
// The server owns the scope rule and the keys; this component only paints what
// /api/ai/gemini returned through the agent and forwards the writer's clicks.
import { useState } from 'react';
import { AlertTriangle, Check, Copy, Crosshair, Download, Loader2, Maximize2, Minimize2, Sparkles, Square, Trash2, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import type { AiResultState } from '@/lib/ai-result';
import type { AiReviewCitation } from '@/lib/mmg-api';
import type { FullDocument, LexUser } from '@/lib/mmg-types';
import { AiAgreementSources } from '@/components/mmg/ai-agreement-sources';
import { AiDeadlineProposals } from '@/components/mmg/ai-deadline-proposals';
import { AiGroundingNotice } from '@/components/mmg/ai-grounding-notice';
import { AiFactList } from '@/components/mmg/ai-fact-list';
import { AiReviewFindings } from '@/components/mmg/ai-review-findings';
import { RailSection } from '@/components/mmg/rail-section';

function safeFileName(title: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${slug || 'ai-answer'}.txt`;
}

export function AiRailPanel({
  result,
  open,
  onOpenChange,
  canInsert,
  wide,
  onToggleWide,
  user,
  doc,
  onInsert,
  onReplace,
  onInsertAfterAnchor,
  onReplaceAtAnchor,
  hasAnchoredTarget,
  anchorText,
  onDiscard,
  pendingAi,
  pendingChars,
  onApprove,
  onReject,
  onOpenCitation,
  onStop,
  factRegisterRefresh = 0,
  onFactsChanged,
  onOpenWorkbench,
}: {
  result: AiResultState | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canInsert: boolean;
  wide: boolean;
  onToggleWide: () => void;
  user: LexUser;
  doc: FullDocument;
  onInsert: (text: string) => void;
  onReplace: (text: string) => void;
  onInsertAfterAnchor: (text: string) => void;
  onReplaceAtAnchor: (text: string) => void;
  hasAnchoredTarget: boolean;
  anchorText: string;
  onDiscard: () => void;
  pendingAi: boolean;
  pendingChars: number;
  onApprove: () => void;
  onReject: () => void;
  /** Version 6.28 — jump to a cited passage in this or another matter document. */
  onOpenCitation: (citation: AiReviewCitation) => void;
  /** Version 6.30 — Stop the agent step that is currently running. */
  onStop: () => void;
  /** v6.34.1 — keep the facts answer and the standalone register in sync. */
  factRegisterRefresh?: number;
  onFactsChanged?: () => void;
  /** v6.35 — the only way to run or repeat an AI task. */
  onOpenWorkbench: () => void;
}) {
  const text = result?.text ?? '';
  const busy = Boolean(result?.loading);
  const failed = Boolean(result?.error);
  const stopped = Boolean(result?.stopped) && !busy && !failed;
  const isReview = result?.job.action === 'review';
  const isDeadlines = result?.job.action === 'deadlines';
  const isFacts = result?.job.action === 'facts';
  const isAgreement = result?.job.action === 'draft-agreement';
  const isDocumentDraft = result?.job.action === 'draft-document';
  const groundingReport =
    result?.review?.grounding ??
    result?.deadlines?.grounding ??
    result?.facts?.grounding ??
    result?.agreement?.grounding ??
    result?.documentDraft?.grounding;
  const [openReviewCount, setOpenReviewCount] = useState(0);
  const [openDeadlineCount, setOpenDeadlineCount] = useState(0);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Copied as plain text.');
    } catch {
      toast.error('The browser refused clipboard access.');
    }
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = safeFileName(result?.title ?? 'ai-answer');
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <RailSection
      title="AI assistant"
      icon={<Sparkles className="h-4 w-4 text-primary" />}
      open={open}
      onOpenChange={onOpenChange}
      badge={
        pendingAi ? (
          <Badge className="ml-1 bg-blue-600 px-1.5 py-0 text-[10px] hover:bg-blue-600">Pending</Badge>
        ) : stopped ? (
          <Badge variant="outline" className="ml-1 px-1.5 py-0 text-[10px]">Stopped</Badge>
        ) : result && !busy && !failed ? (
          <Badge variant="secondary" className="ml-1 px-1.5 py-0 text-[10px]">Ready</Badge>
        ) : null
      }
    >
      <div className="space-y-3">
        {pendingAi && (
          <div className="space-y-2 rounded-lg border border-blue-300 bg-blue-50 p-3 text-sm text-blue-900">
            <p className="font-semibold">Review in the document</p>
            <p className="text-xs leading-relaxed">
              {pendingChars.toLocaleString('en-GB')} characters of agent text are in the page but <strong>not saved</strong>.
              Use the blue chip beside the text, or the buttons here. Reject restores your original wording.
            </p>
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" className="h-7 gap-1.5 px-2 text-xs" onClick={onApprove}>
                <Check className="h-3.5 w-3.5" /> Approve &amp; save
              </Button>
              <Button variant="outline" size="sm" className="h-7 gap-1.5 px-2 text-xs" onClick={onReject}>
                <X className="h-3.5 w-3.5" /> Reject
              </Button>
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-1 px-1">
          <Button variant="ghost" size="icon" className="h-7 w-7" onClick={onToggleWide} aria-label={wide ? 'Narrow the AI pane' : 'Widen the AI pane for comparison'} title={wide ? 'Narrow the AI pane' : 'Widen for comparison'}>
            {wide ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </Button>
          {result && (
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={onDiscard} aria-label="Discard agent result" title="Discard result">
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>

        {!result ? (
          <div className="rounded-lg border bg-card p-3 text-sm">
            <p className="font-medium">Your agent result appears here.</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Open the <span className="font-semibold">AI legal workbench</span> to review the matter, find dates, extract
              facts, draft, research, summarise, refine or ask a question. The result opens beside your document — read
              both side by side, then decide what to keep. Nothing enters the document until you insert it, and inserted
              text stays unsaved until you approve it.
            </p>
            <Button variant="outline" size="sm" className="mt-3 w-full gap-2" onClick={onOpenWorkbench}>
              <Sparkles className="h-4 w-4" /> Open AI legal workbench
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="px-1">
              <p className="truncate text-sm font-semibold">{result.title}</p>
              <p className="text-[11px] text-muted-foreground">
                {busy
                  ? 'Working…'
                  : stopped
                    ? 'Stopped by you — no answer was saved'
                    : failed
                      ? 'The provider could not answer'
                      : result.provider
                      ? `${result.provider}${result.model ? ` · ${result.model}` : ''}`
                      : 'Answer ready'}
              </p>
            </div>

            {hasAnchoredTarget && anchorText && (
              <div className="flex items-start gap-2 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-2 text-[11px] leading-snug text-violet-900">
                <Crosshair className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  <strong>Working on:</strong> “{anchorText.replace(/\s+/g, ' ').slice(0, 90)}
                  {anchorText.length > 90 ? '…' : ''}”
                </span>
              </div>
            )}

            {busy ? (
              <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-card p-5 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span className="flex-1">The agent is working…</span>
                <Button variant="outline" size="sm" className="h-7 gap-1.5 px-2 text-xs" onClick={onStop}>
                  <Square className="h-3.5 w-3.5" /> Stop
                </Button>
              </div>
            ) : stopped ? (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                <p className="font-medium">Stopped before the answer finished.</p>
                <p className="mt-1 text-xs leading-relaxed">Nothing was inserted or saved.</p>
                <Button variant="outline" size="sm" className="mt-3 gap-2" onClick={onOpenWorkbench}>
                  <Sparkles className="h-3.5 w-3.5" /> Return to workbench
                </Button>
              </div>
            ) : failed ? (
              <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
                <p className="flex items-start gap-2 font-medium"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {result.error}</p>
                <Button variant="outline" size="sm" className="mt-3 gap-2" onClick={onOpenWorkbench}>
                  <Sparkles className="h-3.5 w-3.5" /> Return to workbench
                </Button>
              </div>
            ) : (
              <div
                className="mmg-scroll max-h-[60vh] overflow-y-auto rounded-lg border bg-card p-3 text-sm leading-relaxed whitespace-pre-wrap"
                aria-label="AI answer"
              >
                {text}
              </div>
            )}

            {!busy && !failed && <AiGroundingNotice report={groundingReport} />}

            {isReview && result?.review && !busy && !failed && (
              <AiReviewFindings
                review={result.review}
                onOpenCitation={onOpenCitation}
                openCount={openReviewCount}
                onOpenCountChange={setOpenReviewCount}
              />
            )}

            {isDeadlines && result?.deadlines && !busy && !failed && (
              <AiDeadlineProposals
                userId={user.id}
                deadlines={result.deadlines}
                canAdd={canInsert}
                onOpenCitation={onOpenCitation}
                openCount={openDeadlineCount}
                onOpenCountChange={setOpenDeadlineCount}
              />
            )}

            {isFacts && result?.facts && !busy && !failed && (
              <AiFactList
                userId={user.id}
                matterId={doc.matter.id}
                facts={result.facts}
                canAccept={canInsert}
                onOpenCitation={onOpenCitation}
                registerRefresh={factRegisterRefresh}
                onFactsChanged={onFactsChanged}
              />
            )}

            {isAgreement && result?.agreement && !busy && !failed && (
              <AiAgreementSources agreement={result.agreement} onOpenCitation={onOpenCitation} />
            )}

            {isDocumentDraft && result?.documentDraft && !busy && !failed && (
              <AiAgreementSources agreement={result.documentDraft} onOpenCitation={onOpenCitation} />
            )}

            {result.research && !busy && !failed && (
              <p className="px-1 text-[11px] leading-snug text-amber-700">
                Research comes from general knowledge — verify every citation and case name before relying on it.
              </p>
            )}

            {!busy && !failed && !stopped && (
              <div className="flex flex-wrap gap-1.5 px-1 pb-1">
                <Button variant="outline" size="sm" className="h-7 gap-1.5 px-2 text-xs" onClick={() => void copy()} disabled={!text}>
                  <Copy className="h-3.5 w-3.5" /> Copy
                </Button>
                <Button variant="outline" size="sm" className="h-7 gap-1.5 px-2 text-xs" onClick={download} disabled={!text}>
                  <Download className="h-3.5 w-3.5" /> Save .txt
                </Button>
                <Button variant="outline" size="sm" className="h-7 gap-1.5 px-2 text-xs" onClick={onOpenWorkbench}>
                  <Sparkles className="h-3.5 w-3.5" /> Next task
                </Button>
                {!isReview && !isDeadlines && !isFacts && (hasAnchoredTarget ? (
                  <>
                    <Button variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => onReplaceAtAnchor(text)} disabled={!canInsert}>
                      Replace highlighted section
                    </Button>
                    <Button size="sm" className="h-7 px-2 text-xs" onClick={() => onInsertAfterAnchor(text)} disabled={!canInsert}>
                      Insert after highlight
                    </Button>
                    <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => onInsert(text)} disabled={!canInsert}>
                      Insert at cursor instead
                    </Button>
                  </>
                ) : (
                  <>
                    {result.hasSelection && (
                      <Button variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => onReplace(text)} disabled={!canInsert}>
                        Replace selection
                      </Button>
                    )}
                    <Button size="sm" className="h-7 px-2 text-xs" onClick={() => onInsert(text)} disabled={!canInsert}>
                      Insert (needs approval)
                    </Button>
                  </>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </RailSection>
  );
}
