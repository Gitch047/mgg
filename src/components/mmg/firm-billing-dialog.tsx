'use client';

// FIRM BILLING DIALOG — Version 6.20, reworked in 6.22. The main-page
// Billing button opens a wide centered DIALOG with two views inside one
// surface:
//
//   View 1 (firm)  — live firm totals, proposed draft charges from the diary,
//                    then the boss's v6.22 rule: the ONLY list is the user's
//                    RECENT CLIENTS (the three client folders they stood in
//                    most recently — the drive stamps a ClientVisit on
//                    arrival, root or subfolder alike). A search box above
//                    the strip reaches every other client: typing swaps the
//                    recents for matching rows; clearing it brings the
//                    recents back. No full client list anywhere.
//   View 2 (client)— the client's whole ledger via ClientBillingBody — the
//                    exact same component the client-card sheet mounts — so
//                    the breakdown is the full editor: set the rate, log
//                    hours, add costs, edit or remove rows. A "← All
//                    clients" link walks back without leaving the page.
//
//   v6.22 CONTEXT DOOR: standing INSIDE a client's folder, the Billing
//   button opens this dialog STRAIGHT on that client's ledger (the drive
//   passes initialClientId/Name from its breadcrumb) — no list, no search
//   step. At the top of the drive it still opens on the firm view.
//
// Gates: the button is manager-and-up (canSeeBilling); all three endpoints
// (GET /api/billing, GET /api/billing/recent, GET /api/clients/[id]/billing)
// re-check server-side. Draft charges are also manager-and-up and re-checked
// by /api/billing/draft-charges. No schema change beyond the visit stamps
// this dialog reads; the money figures still come from exactly one place,
// /api/billing — the recent answer carries ids to map onto its rows.
import { useCallback, useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Check, ChevronLeft, ChevronRight, CircleDollarSign, Clock, Loader2, Receipt, Search, X } from 'lucide-react';
import { formatDistanceToNowStrict } from 'date-fns';
import { toast } from 'sonner';
import { fetchBillingSummary, fetchRecentBillingClients, MmgApiError } from '@/lib/mmg-api';
import type { BillingSummaryData, BillingSummaryRow, RecentBillingClientsData } from '@/lib/mmg-types';
import { canSeeBilling, MANAGER } from '@/lib/acl';
import { ClientBillingBody, formatKes } from '@/components/mmg/client-billing-sheet';

// Which view the dialog shows. Re-initialized from the initialClient props
// on every open (v6.22: the drive hands over the client you're standing in).
type BillingView = { kind: 'firm' } | { kind: 'client'; id: string; name: string };

// One proposed charge, read from GET /api/billing/draft-charges. The route
// owns the numbers; this view only renders them and sends the decision back.
type DraftChargeView = {
  id: string;
  status: string;
  eventTitle: string;
  clientName: string;
  departmentName: string;
  expenseType: string;
  amount: number;
  receiptAmount: number | null;
};

function readDrafts(payload: unknown): DraftChargeView[] {
  // The feed is new; accept the obvious envelope names so a small server-side
  // shape choice can never blank this inbox out.
  const body = payload as {
    drafts?: unknown; charges?: unknown; items?: unknown; rows?: unknown;
    data?: unknown; draftCharges?: unknown;
  } | null;
  const candidates = [body?.drafts, body?.draftCharges, body?.charges, body?.rows, body?.data, body?.items, payload];
  const rows = candidates.find((candidate) => Array.isArray(candidate));
  if (!Array.isArray(rows)) return [];
  return rows
    .map((row: any) => ({
      id: typeof row?.id === 'string' ? row.id : '',
      status: typeof row?.status === 'string' ? row.status : 'PENDING',
      eventTitle: row?.calendarEvent?.title ?? row?.eventTitle ?? row?.event?.title ?? row?.title ?? 'Calendar date',
      clientName: typeof row?.client === 'string'
        ? row.client
        : row?.client?.name ?? row?.clientName ?? 'Client',
      departmentName: typeof row?.department === 'string'
        ? row.department
        : row?.department?.name ?? row?.departmentName ?? 'No department',
      expenseType: typeof row?.expenseType === 'string' ? row.expenseType : 'OTHER',
      amount: typeof row?.amount === 'number'
        ? row.amount
        : Number(row?.amount ?? row?.defaultAmount ?? 0),
      receiptAmount: row?.receiptAmount === null || row?.receiptAmount === undefined ? null : Number(row.receiptAmount),
    }))
    .filter((row) => row.id.length > 0);
}

function plainLabel(value: string): string {
  return value
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

// Manager-and-up inbox for the "propose first, confirm second" billing rule.
// A draft becomes a real charge ONLY through the PATCH below.
function DraftChargesSection({ userId }: { userId: string }) {
  const [drafts, setDrafts] = useState<DraftChargeView[]>([]);
  const [receipts, setReceipts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch('/api/billing/draft-charges', { headers: { 'content-type': 'application/json' } });
        if (!res.ok) return; // a quiet empty state beats shouting about a missing feed
        const body = await res.json().catch(() => null);
        if (alive) setDrafts(readDrafts(body));
      } catch {
        // The billing dialog keeps working if the draft feed is unavailable.
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [userId]);

  const resolve = async (draft: DraftChargeView, action: 'APPROVE' | 'REJECT') => {
    let receiptAmount: number | undefined;
    if (action === 'APPROVE' && receipts[draft.id]?.trim()) {
      const parsed = Number(receipts[draft.id]);
      if (!Number.isFinite(parsed) || parsed < 0) {
        toast.error('Enter a valid receipt amount, or leave the box empty.');
        return;
      }
      receiptAmount = parsed;
    }
    setBusyId(draft.id);
    try {
      const res = await fetch('/api/billing/draft-charges', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: draft.id, action, ...(receiptAmount !== undefined ? { receiptAmount } : {}) }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(typeof body?.error === 'string' ? body.error : 'Could not update the draft charge.');
      }
      const body = await res.json().catch(() => null);
      const updated = readDrafts({ drafts: [body?.draft ?? body?.charge ?? { ...draft, status: action === 'APPROVE' ? 'APPROVED' : 'REJECTED' }] })[0];
      if (updated) setDrafts((current) => current.map((row) => (row.id === draft.id ? updated : row)));
      toast.success(action === 'APPROVE' ? 'Draft charge approved' : 'Draft charge rejected', {
        description: `"${draft.eventTitle}" — ${draft.clientName}.`,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not update the draft charge.');
    } finally {
      setBusyId(null);
    }
  };

  const pending = drafts.filter((d) => d.status === 'PENDING').length;

  return (
    <Card className="border-primary/25">
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Receipt className="h-4 w-4 text-primary" />
          <h3 className="text-sm font-semibold">Draft charges from calendar</h3>
          <Badge variant="secondary">{pending} pending</Badge>
        </div>
        <p className="text-xs text-muted-foreground">
          Proposed from completed diary dates. Nothing becomes a real charge until a manager approves it. An actual receipt
          amount overrides the default when you approve.
        </p>
        {loading ? (
          <div className="flex justify-center py-4"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>
        ) : drafts.length === 0 ? (
          <p className="rounded-md border border-dashed px-3 py-4 text-xs text-muted-foreground">
            No draft charges yet. Completed calendar dates with a billing rule appear here first.
          </p>
        ) : (
          <ul className="max-h-72 space-y-2 overflow-y-auto mmg-scroll">
            {drafts.map((draft) => {
              const isPending = draft.status === 'PENDING';
              const working = busyId === draft.id;
              return (
                <li key={draft.id} className="rounded-md border bg-card p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{draft.eventTitle}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {draft.clientName} · {draft.departmentName} · {plainLabel(draft.expenseType)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-semibold tabular-nums">{formatKes(draft.receiptAmount ?? draft.amount)}</p>
                      <p className="text-[11px] text-muted-foreground">
                        draft {formatKes(draft.amount)}
                        {draft.receiptAmount !== null ? ` · receipt ${formatKes(draft.receiptAmount)}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Badge variant={isPending ? 'outline' : 'secondary'}>{plainLabel(draft.status)}</Badge>
                    {isPending && (
                      <>
                        <Input
                          type="number"
                          min="0"
                          step="0.01"
                          value={receipts[draft.id] ?? ''}
                          onChange={(e) => setReceipts((current) => ({ ...current, [draft.id]: e.target.value }))}
                          placeholder="Receipt amount (optional)"
                          aria-label={`Receipt amount for ${draft.eventTitle}`}
                          className="h-8 w-44 text-xs"
                          disabled={working}
                        />
                        <Button size="sm" className="h-8 gap-1" disabled={working} onClick={() => void resolve(draft, 'APPROVE')}>
                          {working ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                          Approve
                        </Button>
                        <Button size="sm" variant="outline" className="h-8 gap-1" disabled={working} onClick={() => void resolve(draft, 'REJECT')}>
                          <X className="h-3.5 w-3.5" />
                          Reject
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

// One clickable client row — the v6.20 drill-in button, now shared by the
// recent strip and the search results so the two lists can never drift.
function ClientRow({ row, onOpenClient }: { row: BillingSummaryRow; onOpenClient: (id: string, name: string) => void }) {
  return (
    <button
      type="button"
      className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-accent/60"
      onClick={() => onOpenClient(row.id, row.name)}
    >
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{row.name}</p>
        <p className="text-xs text-muted-foreground">
          {row.hours.toLocaleString('en-KE')}h
          {row.hourlyRate !== null ? <> · {formatKes(row.hourlyRate)}/hr</> : ' · no rate set'}
          {row.costs > 0 ? <> · costs {formatKes(row.costs)}</> : null}
        </p>
      </div>
      <span className="shrink-0 text-sm font-semibold tabular-nums">{formatKes(row.total)}</span>
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

// The firm overview — drafts card + totals card + the v6.22 recent/search section.
function FirmBillingPanel({
  userId,
  canManageDrafts,
  onOpenClient,
}: {
  userId: string;
  canManageDrafts: boolean;
  onOpenClient: (id: string, name: string) => void;
}) {
  const [data, setData] = useState<BillingSummaryData | null>(null);
  const [recent, setRecent] = useState<RecentBillingClientsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');

  // Mount-fetch: the dialog renders this panel only while open, so each open
  // re-reads the live totals AND the caller's fresh recents. The two fetches
  // are independent on purpose — a recents hiccup must not kill the totals.
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetchBillingSummary(userId);
        if (alive) setData(res);
      } catch (err) {
        if (!(err instanceof MmgApiError) || err.status !== 403) {
          toast.error('Could not load the billing snapshot.');
        }
      } finally {
        if (alive) setLoading(false);
      }
    })();
    void (async () => {
      try {
        const res = await fetchRecentBillingClients(userId);
        if (alive) setRecent(res);
      } catch (err) {
        // Managers-and-up always pass the gate; anything else is a hiccup —
        // the strip simply renders its empty state, search still works.
        if (!(err instanceof MmgApiError) || err.status !== 403) {
          if (alive) setRecent({ clients: [] });
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [userId]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-10">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!data) {
    return <p className="py-6 text-center text-sm text-muted-foreground">The billing snapshot could not be loaded.</p>;
  }

  // Search narrows the FULL live-client set; recents are the boss's v6.22
  // "only list" for the empty box. Both render the same ClientRow.
  const needle = query.trim().toLowerCase();
  const searching = needle.length > 0;
  const matches = searching
    ? data.clients.filter((c) => c.name.toLowerCase().includes(needle))
    : [];
  const recentRows = recent
    ? recent.clients
        .map((r) => data.clients.find((c) => c.id === r.id))
        .filter((row): row is BillingSummaryRow => Boolean(row))
        .slice(0, 3)
    : [];

  return (
    <div className="space-y-5">
      {canManageDrafts && <DraftChargesSection userId={userId} />}

      <Card className="border-primary/25 bg-accent/40">
        <CardContent className="p-4">
          <div className="flex items-center gap-2">
            <Receipt className="h-4 w-4 text-primary" />
            <h3 className="text-sm font-semibold">Firm totals</h3>
            <span className="rounded border bg-card px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">live</span>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-md bg-card p-3 shadow-sm">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Clock className="h-3.5 w-3.5" /> Hours logged
              </div>
              <div className="mt-1 text-xl font-semibold tabular-nums">{data.totals.hours.toLocaleString('en-KE')}</div>
            </div>
            <div className="rounded-md bg-card p-3 shadow-sm">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <CircleDollarSign className="h-3.5 w-3.5" /> Fees earned
              </div>
              <div className="mt-1 text-xl font-semibold tabular-nums">{formatKes(data.totals.fees)}</div>
            </div>
            <div className="rounded-md bg-card p-3 shadow-sm">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Receipt className="h-3.5 w-3.5" /> Costs charged
              </div>
              <div className="mt-1 text-xl font-semibold tabular-nums">{formatKes(data.totals.costs)}</div>
            </div>
          </div>
          <p className="mt-3 text-sm">
            Billable across the firm: <span className="font-semibold tabular-nums text-primary">{formatKes(data.totals.total)}</span>
            <span className="text-muted-foreground"> — {data.totals.billedClients} of {data.totals.clients} {data.totals.clients === 1 ? 'client' : 'clients'} billed</span>
          </p>
        </CardContent>
      </Card>

      <div className="space-y-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search clients…"
            className="pl-9 pr-9"
            aria-label="Search clients"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear client search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-sm p-0.5 text-muted-foreground hover:text-foreground"
              onClick={() => setQuery('')}
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {searching ? (
          <>
            <h3 className="text-sm font-semibold">Matching clients — click one for the full breakdown</h3>
            {matches.length === 0 ? (
              <p className="rounded-md border border-dashed px-3 py-4 text-xs text-muted-foreground">
                No clients match “{query.trim()}”.
              </p>
            ) : (
              <Card className="max-h-80 overflow-y-auto p-0">
                <CardContent className="divide-y p-0">
                  {matches.map((row) => (
                    <ClientRow key={row.id} row={row} onOpenClient={onOpenClient} />
                  ))}
                </CardContent>
              </Card>
            )}
          </>
        ) : (
          <>
            <h3 className="text-sm font-semibold">Recent clients — click one for the full breakdown</h3>
            {recentRows.length === 0 ? (
              <p className="rounded-md border border-dashed px-3 py-4 text-xs text-muted-foreground">
                No recent clients yet — search above to find one.
              </p>
            ) : (
              <Card className="max-h-80 overflow-y-auto p-0">
                <CardContent className="divide-y p-0">
                  {recentRows.map((row) => {
                    const visit = recent?.clients.find((r) => r.id === row.id);
                    return (
                      <div key={row.id} className="relative">
                        <ClientRow row={row} onOpenClient={onOpenClient} />
                        {visit && (
                          <span className="pointer-events-none absolute right-9 top-1/2 flex -translate-y-1/2 items-center gap-1 rounded border bg-muted/60 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            <Clock className="h-3 w-3" />
                            {formatDistanceToNowStrict(new Date(visit.visitedAt))} ago
                          </span>
                        )}
                      </div>
                    );
                  })}
                </CardContent>
              </Card>
            )}
            <p className="text-xs text-muted-foreground">
              Your last-visited client folders. Use the search box to reach any other client.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

export function FirmBillingDialog({
  userId,
  userRole,
  open,
  onOpenChange,
  initialClientId = null,
  initialClientName = null,
}: {
  userId: string;
  // Optional: the drive already gates the Billing button by manager floor,
  // so an omitted role means "the caller passed the same gate".
  userRole?: number;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  // v6.22 — set by the drive when the user is standing inside a client's
  // folder: the dialog then opens straight on that client's ledger.
  initialClientId?: string | null;
  initialClientName?: string | null;
}) {
  // Every open re-initializes from the standing client: inside a folder →
  // that client's ledger immediately; at the top of the drive → the firm
  // overview with recents + search. The caller remounts this dialog with a
  // key whenever `open` or the standing client changes, so the initializer
  // below is the whole reset — no setState-in-effect cascade.
  const [view, setView] = useState<BillingView>(() =>
    initialClientId ? { kind: 'client', id: initialClientId, name: initialClientName ?? '' } : { kind: 'firm' }
  );
  const canManageDrafts = canSeeBilling(userRole ?? MANAGER);

  const handleOpenChange = useCallback(
    (o: boolean) => {
      onOpenChange(o);
    },
    [onOpenChange]
  );

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="flex max-h-[85vh] w-[calc(100vw-2rem)] flex-col gap-0 overflow-y-auto sm:max-w-2xl"
        // Consistency guard (v6.5.1 lesson): clicks inside never bubble to
        // whatever sits behind this layer.
        onClick={(e) => e.stopPropagation()}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Receipt className="h-4 w-4 text-primary" />
            {view.kind === 'firm' ? 'Firm billing' : `Billing — ${view.name}`}
          </DialogTitle>
          <DialogDescription>
            {view.kind === 'firm'
              ? 'Live totals across the firm. Search for a client or pick from your recent three. KES.'
              : 'Hours the team worked, costs charged through, and the billable total. KES.'}
          </DialogDescription>
        </DialogHeader>

        {view.kind === 'client' && (
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2 w-fit gap-1 text-muted-foreground"
            onClick={() => setView({ kind: 'firm' })}
          >
            <ChevronLeft className="h-4 w-4" /> All clients
          </Button>
        )}

        {view.kind === 'firm' ? (
          <FirmBillingPanel
            userId={userId}
            canManageDrafts={canManageDrafts}
            onOpenClient={(id, name) => setView({ kind: 'client', id, name })}
          />
        ) : (
          <ClientBillingBody userId={userId} clientId={view.id} clientName={view.name} />
        )}
      </DialogContent>
    </Dialog>
  );
}
