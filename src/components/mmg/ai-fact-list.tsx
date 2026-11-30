'use client';

// v6.32 — TYPED MATTER FACTS.
// A proposal is not a record. The provider suggests money, places, parties,
// references and obligations from the same ACL-filtered corpus as review; the
// advocate accepts a row into a per-matter register through the audited API.
// No fact is shared across matters — this is not a clause or precedent bank.
import { useEffect, useState } from 'react';
import { AlertTriangle, ArrowUpRight, Check, FileText, ShieldQuestion } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { groundingBadgeClass, groundingLabel } from '@/lib/ai-grounding';
import { createMatterFact, MmgApiError, type AiFactType, type AiFactsResult, type AiReviewCitation } from '@/lib/mmg-api';
import { factTypeClass, MatterFactRegister } from '@/components/mmg/matter-fact-register';

type Filter = 'All' | AiFactType;
const FILTERS: Filter[] = ['All', 'Monetary amount', 'Location', 'Party', 'Reference', 'Obligation'];

export function AiFactList({
  userId,
  matterId,
  facts,
  canAccept,
  onOpenCitation,
  registerRefresh = 0,
  onFactsChanged,
}: {
  userId: string;
  matterId: string;
  facts: AiFactsResult;
  canAccept: boolean;
  onOpenCitation: (citation: AiReviewCitation) => void;
  /** v6.34.1 — shared refresh with the standalone rail register. */
  registerRefresh?: number;
  onFactsChanged?: () => void;
}) {
  const [filter, setFilter] = useState<Filter>('All');
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelected({});
    setFilter('All');
    setOpenIds(new Set());
  }, [facts]);

  const visible = facts.facts.filter((f) => filter === 'All' || f.type === filter);
  const chosen = facts.facts.filter((f) => selected[f.id]);

  const acceptSelected = async () => {
    if (chosen.length === 0) return;
    setSaving(true);
    let added = 0;
    for (const fact of chosen) {
      const citation = fact.citations[0];
      const body = {
        matterId,
        sourceDocumentId: citation?.documentId ?? null,
        type: fact.type,
        label: fact.label,
        rawValue: fact.rawValue,
        normalizedValue: fact.normalizedValue,
        currency: fact.currency,
        period: fact.period,
        confidence: fact.confidence,
        citationPassageId: citation?.passageId ?? null,
        sourceQuote: citation?.quote ?? null,
        verification: fact.verification,
        notes: fact.needsReview ? 'Marked needs review by the assistant.' : null,
      };
      try {
        await createMatterFact(userId, body);
        added += 1;
        setSelected((current) => ({ ...current, [fact.id]: false }));
      } catch (err) {
        // v6.37 — a conflict is a decision for the advocate, never for the AI.
        // The server writes an audit line when an override is confirmed.
        if (err instanceof MmgApiError && err.status === 409) {
          const proceed = window.confirm(
            `${err.errorText}\n\nNew value: ${fact.normalizedValue || fact.rawValue}\n\nAccept this value as the later, authoritative entry?`
          );
          if (proceed) {
            try {
              await createMatterFact(userId, { ...body, overrideConflict: true });
              added += 1;
              setSelected((current) => ({ ...current, [fact.id]: false }));
              continue;
            } catch (overrideErr) {
              toast.error(`“${fact.label}” was not accepted — ${overrideErr instanceof MmgApiError ? overrideErr.errorText : 'The register could not be reached.'}`);
              break;
            }
          }
        }
        toast.error(`“${fact.label}” was not accepted — ${err instanceof MmgApiError ? err.errorText : 'The register could not be reached.'}`);
        break;
      }
    }
    setSaving(false);
    setConfirmOpen(false);
    if (added > 0) {
      toast.success(`${added} fact${added === 1 ? '' : 's'} accepted into this matter.`);
      onFactsChanged?.();
    }
  };

  if (facts.parseError) {
    return (
      <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
        The provider returned prose instead of structured facts. The raw answer is kept above; no proposal can be trusted in this form. Return to the AI legal workbench and run the task again.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1 px-1">
        {FILTERS.map((f) => (
          <Button
            key={f}
            type="button"
            size="sm"
            variant={filter === f ? 'secondary' : 'ghost'}
            className="h-6 px-2 text-[10px]"
            onClick={() => setFilter(f)}
          >
            {f} {f === 'All' ? `(${facts.facts.length})` : `(${facts.facts.filter((x) => x.type === f).length})`}
          </Button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-[11px] text-violet-900">
        <span className="flex items-start gap-1.5">
          <ShieldQuestion className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>Proposals only. Accepting a row stores it in <strong>this matter</strong> — never a shared clause bank.</span>
        </span>
        <Button
          size="sm"
          className="h-7 gap-1.5 px-2 text-xs"
          disabled={saving || chosen.length === 0 || !canAccept}
          onClick={() => setConfirmOpen(true)}
        >
          <Check className="h-3.5 w-3.5" /> Accept {chosen.length || ''} selected
        </Button>
      </div>

      {facts.omittedDocuments.length > 0 && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] leading-snug text-amber-900">
          {facts.omittedDocuments.length} document{facts.omittedDocuments.length === 1 ? '' : 's'} were excluded or truncated by the context cap — facts in those parts were not checked.
        </p>
      )}

      {visible.length === 0 ? (
        <div className="rounded-lg border bg-card p-3 text-xs text-muted-foreground">
          No supported facts of this type were found.
        </div>
      ) : (
        visible.map((fact) => {
          const isOpen = openIds.has(fact.id);
          return (
            <div key={fact.id} className="rounded-lg border bg-card">
              <div className="flex items-start gap-2 px-3 py-2.5">
                <input
                  type="checkbox"
                  className="mt-1 h-3.5 w-3.5 shrink-0 accent-violet-600"
                  checked={Boolean(selected[fact.id])}
                  disabled={!canAccept}
                  onChange={(e) => setSelected((current) => ({ ...current, [fact.id]: e.target.checked }))}
                  aria-label={`Accept ${fact.label}`}
                />
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left"
                  onClick={() => setOpenIds((current) => {
                    const next = new Set(current);
                    if (next.has(fact.id)) next.delete(fact.id);
                    else next.add(fact.id);
                    return next;
                  })}
                  aria-expanded={isOpen}
                >
                  <span className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="secondary" className={factTypeClass(fact.type)}>{fact.type}</Badge>
                    <Badge variant="outline" className="px-1.5 py-0 text-[10px]">{fact.confidence}</Badge>
                    {fact.needsReview && <span className="text-[10px] text-amber-700">Needs review</span>}
                    {fact.claimGrounding && (
                      <Badge variant="outline" className={groundingBadgeClass(fact.claimGrounding)}>
                        {groundingLabel(fact.claimGrounding)}
                      </Badge>
                    )}
                  </span>
                  <span className="mt-1 block text-sm font-medium leading-snug">{fact.label}</span>
                  <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{fact.rawValue}</span>
                </button>
              </div>

              {isOpen && (
                <div className="space-y-2 border-t px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
                  <p className="rounded-md bg-muted/30 px-2.5 py-2 text-foreground/90">“{fact.rawValue}”</p>
                  {(fact.normalizedValue || fact.currency || fact.period) && (
                    <div className="flex flex-wrap gap-2 text-[11px]">
                      {fact.normalizedValue && <span><strong className="text-foreground">Normalized:</strong> {fact.normalizedValue}</span>}
                      {fact.currency && <span><strong className="text-foreground">Currency:</strong> {fact.currency}</span>}
                      {fact.period && <span><strong className="text-foreground">Period:</strong> {fact.period}</span>}
                    </div>
                  )}
                  {fact.needsReview && (
                    <p className="flex items-start gap-1.5 rounded-md bg-amber-50 px-2 py-1.5 text-[11px] text-amber-900">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Check the exact wording before accepting — no guess was made for you.
                    </p>
                  )}
                  <div className="space-y-1.5">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Source passages</p>
                    {fact.citations.map((citation) => (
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
                  <p className="flex items-start gap-1.5 rounded-md bg-amber-50 px-2 py-1.5 text-[11px] text-amber-900">
                    <ShieldQuestion className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {fact.verification}
                  </p>
                </div>
              )}
            </div>
          );
        })
      )}

      <div className="border-t pt-3">
        <MatterFactRegister
          userId={userId}
          matterId={matterId}
          refreshSignal={registerRefresh}
          onOpenCitation={onOpenCitation}
          onChanged={onFactsChanged}
          canRemove={canAccept}
        />
      </div>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Accept these facts?</DialogTitle>
            <DialogDescription>
              Each fact will be stored in this matter only, with its source wording and citation. Nothing is shared with other matters.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-sm">
            {chosen.map((fact) => (
              <div key={fact.id} className="rounded-md border px-2.5 py-2">
                <p className="font-medium leading-snug">{fact.label}</p>
                <p className="text-[11px] text-muted-foreground">{fact.type} · {fact.normalizedValue || fact.rawValue}</p>
                {fact.needsReview && <p className="text-[11px] text-amber-700">Marked needs review.</p>}
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={saving}>Cancel</Button>
            <Button onClick={() => void acceptSelected()} disabled={saving || chosen.length === 0}>
              {saving ? 'Accepting…' : `Accept ${chosen.length} fact${chosen.length === 1 ? '' : 's'}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
