'use client';

// v6.34.1 — the ACCEPTED fact register, separated from the extraction result.
// It used to live only at the bottom of the facts answer, so closing the AI
// panel made accepted facts disappear. This component is mounted in its own
// collapsible rail section as well, and reads the same audited per-matter API.
import { useEffect, useState } from 'react';
import { ArrowUpRight, Tags, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { deleteMatterFact, fetchMatterFacts, MmgApiError, type AiFactType, type AiReviewCitation } from '@/lib/mmg-api';
import type { MatterFactRow } from '@/lib/mmg-types';

export function factTypeClass(type: AiFactType): string {
  switch (type) {
    case 'Monetary amount': return 'bg-emerald-100 text-emerald-800 hover:bg-emerald-100';
    case 'Location': return 'bg-blue-100 text-blue-900 hover:bg-blue-100';
    case 'Party': return 'bg-violet-100 text-violet-900 hover:bg-violet-100';
    case 'Reference': return 'bg-amber-100 text-amber-900 hover:bg-amber-100';
    default: return 'bg-muted text-muted-foreground hover:bg-muted';
  }
}

export function MatterFactRegister({
  userId,
  matterId,
  refreshSignal = 0,
  onOpenCitation,
  onChanged,
  canRemove = true,
}: {
  userId: string;
  matterId: string;
  refreshSignal?: number;
  onOpenCitation: (citation: AiReviewCitation) => void;
  onChanged?: () => void;
  canRemove?: boolean;
}) {
  const [accepted, setAccepted] = useState<MatterFactRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [localRefresh, setLocalRefresh] = useState(0);

  useEffect(() => {
    let live = true;
    fetchMatterFacts(userId, matterId)
      .then((res) => {
        if (live) setAccepted(res.facts ?? []);
      })
      .catch(() => {
        if (live) setAccepted([]);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [userId, matterId, refreshSignal, localRefresh]);

  const removeFact = async (fact: MatterFactRow) => {
    if (!window.confirm(`Remove “${fact.label}” from this matter's fact register?`)) return;
    try {
      await deleteMatterFact(userId, fact.id);
      toast.success('Fact removed.');
      setLocalRefresh((n) => n + 1);
      onChanged?.();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'The fact could not be removed.');
    }
  };

  return (
    <div className="space-y-2">
      <p className="flex items-center gap-1.5 px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        <Tags className="h-3.5 w-3.5" /> Accepted in this matter ({accepted.length})
      </p>
      {loading ? (
        <p className="px-1 text-[11px] text-muted-foreground">Loading this matter’s facts…</p>
      ) : accepted.length === 0 ? (
        <p className="px-1 text-[11px] text-muted-foreground">Nothing accepted yet.</p>
      ) : (
        accepted.map((fact) => (
          <div key={fact.id} className="flex items-start gap-2 rounded-md border bg-card px-2.5 py-2">
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <Badge variant="secondary" className={factTypeClass(fact.type as AiFactType)}>{fact.type}</Badge>
                <span className="font-medium text-foreground">{fact.label}</span>
                {fact.conflictWithValue && (
                  <Badge variant="destructive" className="text-[10px]" title={`Another accepted row says: ${fact.conflictWithValue}`}>
                    Conflicting value
                  </Badge>
                )}
              </p>
              <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{fact.normalizedValue || fact.rawValue}</p>
              {fact.conflictWithValue && (
                <p className="text-[10px] text-red-700">Another accepted row says: {fact.conflictWithValue}</p>
              )}
              <p className="text-[10px] text-muted-foreground">Accepted by {fact.acceptedBy}</p>
            </div>
            {fact.sourceDocumentId && (
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                title="Open source document"
                aria-label="Open source document"
                onClick={() => onOpenCitation({
                  passageId: fact.citationPassageId ?? '',
                  documentId: fact.sourceDocumentId ?? '',
                  documentTitle: fact.sourceDocument?.title ?? 'Source document',
                  folderLabel: '',
                  label: 'Accepted fact',
                  quote: fact.sourceQuote ?? fact.rawValue,
                })}
              >
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Button>
            )}
            {canRemove && (
              <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" title="Remove fact" aria-label="Remove fact" onClick={() => void removeFact(fact)}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        ))
      )}
    </div>
  );
}
