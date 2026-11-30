'use client';

// v6.31 — CITED DEADLINE PROPOSALS.
//
// The provider never writes to the diary. Every row here is a proposal with a
// citation the server whitelisted against the exact passages it sent. Only an
// advocate's explicit checkbox + "Add to diary" confirmation calls the same
// audited /api/calendar-events route used by the manual diary dialog.
import { useEffect, useState } from 'react';
import { AlertTriangle, ArrowUpRight, CalendarClock, Check, FileText, ShieldQuestion } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { computeRelativeDeadline } from '@/lib/ai-deadline-date';
import { groundingBadgeClass, groundingLabel } from '@/lib/ai-grounding';
import { createCalendarEvent, fetchCalendarEvents, MmgApiError, type AiDeadlineProposal, type AiDeadlinesResult, type AiReviewCitation } from '@/lib/mmg-api';
import type { CalendarEventRow } from '@/lib/mmg-types';

type Draft = {
  selected: boolean;
  title: string;
  date: string;
  triggerDate: string;
  open: boolean;
};

function initialDrafts(proposals: AiDeadlineProposal[]): Record<string, Draft> {
  return Object.fromEntries(
    proposals.map((p) => [
      p.id,
      {
        // Absolute dates are preselected for convenience; a relative limit
        // stays unselected until a lawyer supplies the trigger date.
        selected: Boolean(p.statedDate),
        title: p.title,
        date: p.statedDate ?? '',
        triggerDate: '',
        open: false,
      },
    ])
  );
}

function realDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function confidenceClass(confidence: AiDeadlineProposal['confidence']): string {
  if (confidence === 'High') return 'bg-emerald-100 text-emerald-800 hover:bg-emerald-100';
  if (confidence === 'Medium') return 'bg-amber-100 text-amber-900 hover:bg-amber-100';
  return 'bg-muted text-muted-foreground hover:bg-muted';
}

export function AiDeadlineProposals({
  userId,
  deadlines,
  canAdd,
  onOpenCitation,
  openCount,
  onOpenCountChange,
}: {
  userId: string;
  deadlines: AiDeadlinesResult;
  canAdd: boolean;
  onOpenCitation: (citation: AiReviewCitation) => void;
  openCount: number;
  onOpenCountChange: (count: number) => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => initialDrafts(deadlines.proposals));
  const [events, setEvents] = useState<CalendarEventRow[]>([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  // A new answer replaces the previous proposal table wholesale.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDrafts(initialDrafts(deadlines.proposals));
    onOpenCountChange(0);
  }, [deadlines, onOpenCountChange]);

  useEffect(() => {
    let live = true;
    fetchCalendarEvents(userId)
      .then((res) => {
        if (live) setEvents(res.events ?? []);
      })
      .catch(() => undefined); // a failed refresh must never hide the proposals
    return () => {
      live = false;
    };
  }, [userId, confirmOpen]);

  const patch = (id: string, change: Partial<Draft>) => {
    setDrafts((current) => ({ ...current, [id]: { ...current[id], ...change } }));
  };

  const selected = deadlines.proposals.filter((p) => drafts[p.id]?.selected);
  const ready = selected.filter((p) => realDate(drafts[p.id]?.date ?? ''));
  const duplicateFor = (p: AiDeadlineProposal) => {
    const draft = drafts[p.id];
    if (!draft?.date || !realDate(draft.date)) return false;
    const documentId = p.citations[0]?.documentId;
    return events.some((e) => e.document?.id === documentId && e.date?.slice(0, 10) === draft.date);
  };

  const addToDiary = async () => {
    if (ready.length === 0) return;
    setSaving(true);
    let added = 0;
    for (const proposal of ready) {
      const draft = drafts[proposal.id];
      const documentId = proposal.citations[0]?.documentId;
      if (!documentId) continue;
      const notes = [
        draft.title === proposal.title ? `AI proposal ${proposal.id} — verified by advocate.` : `AI proposal ${proposal.id} (label edited by advocate).`,
        proposal.triggerRule ? `Rule: ${proposal.triggerRule}` : '',
        `Source: ${proposal.citations[0]?.documentTitle ?? 'matter document'}`,
        `Verify: ${proposal.verification}`,
      ].filter(Boolean).join('\n');
      try {
        await createCalendarEvent(userId, {
          title: draft.title.trim(),
          date: draft.date,
          notes,
          documentId,
          source: 'ai-deadline',
        });
        added += 1;
        patch(proposal.id, { selected: false });
      } catch (err) {
        const message = err instanceof MmgApiError ? err.errorText : 'The diary could not be reached.';
        toast.error(`“${draft.title}” was not added — ${message}`);
        break;
      }
    }
    setSaving(false);
    setConfirmOpen(false);
    if (added > 0) {
      toast.success(`${added} date${added === 1 ? '' : 's'} added to the diary.`, {
        description: 'Each was recorded as an AI proposal you confirmed.',
      });
      fetchCalendarEvents(userId)
        .then((res) => setEvents(res.events ?? []))
        .catch(() => undefined);
    }
  };

  if (deadlines.parseError) {
    return (
      <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
        The provider returned prose instead of structured dates. The raw answer is kept above; no proposal can be trusted in this form. Return to the AI legal workbench and run the task again.
      </div>
    );
  }

  if (deadlines.proposals.length === 0) {
    return (
      <div className="rounded-lg border bg-card p-3 text-xs leading-relaxed text-muted-foreground">
        No dates or time limits were found in the readable passages supplied. That is a valid result — it does not mean no deadline exists elsewhere.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-muted-foreground">
        <span>
          {deadlines.proposals.length} proposed date{deadlines.proposals.length === 1 ? '' : 's'} ·{' '}
          {deadlines.documentsReviewed} document{deadlines.documentsReviewed === 1 ? '' : 's'} reviewed
        </span>
        <button
          type="button"
          className="font-medium underline underline-offset-2"
          onClick={() => onOpenCountChange(openCount === deadlines.proposals.length ? 0 : deadlines.proposals.length)}
        >
          {openCount === deadlines.proposals.length ? 'Collapse all' : 'Expand all'}
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-[11px] text-violet-900">
        <span className="flex items-start gap-1.5">
          <ShieldQuestion className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>Proposals only. Nothing is written to the diary until you select rows and confirm.</span>
        </span>
        <Button
          size="sm"
          className="h-7 gap-1.5 px-2 text-xs"
          disabled={saving || ready.length === 0 || !canAdd}
          title={!canAdd ? 'Editing rights are required to add a diary date' : undefined}
          onClick={() => setConfirmOpen(true)}
        >
          <CalendarClock className="h-3.5 w-3.5" /> Add {ready.length || ''} selected to diary
        </Button>
      </div>

      {deadlines.omittedDocuments.length > 0 && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] leading-snug text-amber-900">
          {deadlines.omittedDocuments.length} document{deadlines.omittedDocuments.length === 1 ? '' : 's'} were excluded or truncated by the context cap — dates in those parts were not checked.
        </p>
      )}

      {deadlines.proposals.map((proposal, index) => {
        const draft = drafts[proposal.id];
        if (!draft) return null;
        const isOpen = openCount > index;
        const computed = proposal.triggerRule
          ? computeRelativeDeadline(proposal.triggerRule, draft.triggerDate)
          : null;
        const example = proposal.triggerRule
          ? computeRelativeDeadline(proposal.triggerRule, '2026-12-01')
          : null;
        const duplicate = duplicateFor(proposal);
        return (
          <div key={proposal.id} className="rounded-lg border bg-card">
            <div className="flex items-start gap-2 px-3 py-2.5">
              <input
                id={`deadline-${proposal.id}`}
                type="checkbox"
                className="mt-1 h-3.5 w-3.5 shrink-0 accent-violet-600"
                checked={draft.selected}
                disabled={!canAdd}
                onChange={(e) => patch(proposal.id, { selected: e.target.checked })}
                aria-label={`Select ${proposal.title}`}
              />
              <button
                type="button"
                className="min-w-0 flex-1 text-left"
                onClick={() => patch(proposal.id, { open: !isOpen })}
                aria-expanded={isOpen}
              >
                <span className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="secondary" className={confidenceClass(proposal.confidence)}>{proposal.confidence}</Badge>
                  <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{proposal.category}</span>
                  {proposal.anchorStatus === 'needs-anchor' && (
                    <span className="text-[10px] font-medium text-amber-700">Anchor needed</span>
                  )}
                  {proposal.claimGrounding && (
                    <Badge variant="outline" className={groundingBadgeClass(proposal.claimGrounding)}>
                      {groundingLabel(proposal.claimGrounding)}
                    </Badge>
                  )}
                </span>
                <span className="mt-1 block text-sm font-medium leading-snug">{proposal.title}</span>
                <span className="mt-0.5 block text-[11px] text-muted-foreground">
                  {draft.date || (proposal.triggerRule ? proposal.triggerRule : 'No date stated')}
                  {isOpen ? ' · hide detail' : ' · show detail'}
                </span>
              </button>
            </div>

            {isOpen && (
              <div className="space-y-2 border-t px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor={`date-${proposal.id}`} className="text-[10px] uppercase tracking-wide">Deadline to diarise</Label>
                    <Input
                      id={`date-${proposal.id}`}
                      type="date"
                      className="h-8 text-xs"
                      value={draft.date}
                      onChange={(e) => patch(proposal.id, { date: e.target.value })}
                    />
                    <p className="text-[10px] leading-snug text-muted-foreground">
                      This is the date that goes on the calendar. Edit it after checking the rule; the trigger date is never saved to the diary.
                    </p>
                  </div>
                  {proposal.triggerRule && (
                    <div className="space-y-1">
                      <Label htmlFor={`trigger-${proposal.id}`} className="text-[10px] uppercase tracking-wide">Trigger date — when the clock starts</Label>
                      <Input
                        id={`trigger-${proposal.id}`}
                        type="date"
                        className="h-8 text-xs"
                        value={draft.triggerDate}
                        onChange={(e) => patch(proposal.id, { triggerDate: e.target.value })}
                      />
                      <p className="text-[10px] leading-snug text-muted-foreground">
                        The real event date from your file — e.g. the date served, or the date notice was given. We use it only to calculate the deadline.
                      </p>
                    </div>
                  )}
                </div>

                {proposal.triggerRule && (
                  <div className="rounded-md border bg-muted/30 px-2.5 py-2">
                    <p className="text-[11px]"><span className="font-semibold text-foreground">Rule in the document:</span> {proposal.triggerRule}</p>
                    {example?.date && (
                      <p className="mt-1 text-[10px] leading-snug text-blue-800">
                        Example: if the trigger date were <strong>1 Dec 2026</strong>, the candidate deadline would be <strong>{example.date}</strong>.
                      </p>
                    )}
                    {computed?.date && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <span className="text-[11px]">Candidate: <strong className="text-foreground">{computed.date}</strong></span>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-6 px-2 text-[10px]"
                          onClick={() => patch(proposal.id, { date: computed.date ?? '', selected: true })}
                        >
                          Use candidate
                        </Button>
                      </div>
                    )}
                    {computed?.note && <p className="mt-1 text-[10px] leading-snug text-amber-800">{computed.note}</p>}
                  </div>
                )}

                {proposal.anchorNote && (
                  <p className="flex items-start gap-1.5 rounded-md bg-amber-50 px-2 py-1.5 text-[11px] leading-snug text-amber-900">
                    <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {proposal.anchorNote}
                  </p>
                )}
                {draft.date && !realDate(draft.date) && (
                  <p className="text-[11px] text-destructive">Enter a real calendar date before adding this to the diary.</p>
                )}
                {duplicate && (
                  <p className="flex items-start gap-1.5 rounded-md bg-amber-50 px-2 py-1.5 text-[11px] text-amber-900">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> This document already has a diary date on {draft.date}. Check before adding another.
                  </p>
                )}

                <div className="space-y-1.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Source passages</p>
                  {proposal.citations.map((citation) => (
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

                <p className="flex items-start gap-1.5 rounded-md bg-amber-50 px-2 py-1.5 text-[11px] text-amber-900">
                  <ShieldQuestion className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {proposal.verification}
                </p>
              </div>
            )}
          </div>
        );
      })}

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Add these dates to the diary?</DialogTitle>
            <DialogDescription>
              Each date will be attached to the cited document and recorded as an AI proposal you confirmed. Nothing else will be written.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-sm">
            {ready.map((p) => (
              <div key={p.id} className="flex items-start gap-2 rounded-md border px-2.5 py-2">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                <div className="min-w-0">
                  <p className="font-medium leading-snug">{drafts[p.id]?.title}</p>
                  <p className="text-[11px] text-muted-foreground">{drafts[p.id]?.date} · {p.citations[0]?.documentTitle}</p>
                  {duplicateFor(p) && <p className="text-[11px] text-amber-700">Possible duplicate date on this document.</p>}
                </div>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={saving}>Cancel</Button>
            <Button onClick={() => void addToDiary()} disabled={saving || ready.length === 0}>
              {saving ? 'Adding…' : `Add ${ready.length} date${ready.length === 1 ? '' : 's'}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
