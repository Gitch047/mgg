'use client';

// Version 6.42 — the shared draft inbox.
//
// Billing is the review desk for ARO: the calculator and the diary propose
// figures, and a manager corrects, resets, approves or rejects them here. The
// same component renders in the firm view (all clients) and inside a client
// ledger (that client only), so the two can never disagree.
//
// Rules kept visible on purpose:
//   • calculatedAmount is the rule estimate and is never edited.
//   • amount is the human proposal; RESET puts the estimate back.
//   • an adjustment needs a short reason.
//   • only approval posts a ClientExpense to the ledger.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Check, Loader2, Plus, Receipt, RotateCcw, Save, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  BILLING_EXPENSE_TYPES,
  createDraftCharge,
  fetchDraftCharges,
  patchDraftCharge,
  MmgApiError,
} from '@/lib/mmg-api';
import type { DraftChargeRow } from '@/lib/mmg-types';
import { chargeStage, isApprovableStage, stageLabel, stageTone } from '@/lib/billing-stage';

function kes(value: number): string {
  return `KES ${value.toLocaleString('en-KE', { maximumFractionDigits: Number.isInteger(value) ? 0 : 2 })}`;
}

function plainLabel(value: string): string {
  return value.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function shortDate(value: string | null | undefined): string {
  if (!value) return 'No date';
  return new Date(value).toLocaleDateString('en-GB', {
    timeZone: 'Africa/Nairobi',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function sourceLabel(source: string): string {
  if (source === 'ARO_CALENDAR') return 'ARO + calendar';
  if (source === 'ARO_CALCULATOR') return 'ARO calculator';
  if (source === 'MANUAL') return 'Manual';
  if (source === 'CALENDAR') return 'Calendar (legacy)';
  return plainLabel(source);
}

function rowTitle(draft: DraftChargeRow): string {
  return draft.costLine?.label ?? draft.calendarEvent?.title ?? draft.note ?? plainLabel(draft.expenseType);
}

function detailError(err: unknown, fallback: string): string {
  return err instanceof MmgApiError ? err.errorText : err instanceof Error ? err.message : fallback;
}

interface DraftChargesPanelProps {
  userId: string;
  // Fixed client mode: omit to show the firm-wide inbox.
  clientId?: string;
  clientName?: string;
  // Needed to add a manual item from the firm view.
  clients?: { id: string; name: string }[];
  // Called after a decision that changes the ledger (approval), so totals refetch.
  onChanged?: () => void;
}

type RowDraft = { amount: string; reason: string; receipt: string };

export function DraftChargesPanel({ userId, clientId, clientName, clients = [], onChanged }: DraftChargesPanelProps) {
  const [drafts, setDrafts] = useState<DraftChargeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rows, setRows] = useState<Record<string, RowDraft>>({});

  // Manual item form
  const [adding, setAdding] = useState(false);
  const [addClientId, setAddClientId] = useState(clientId ?? '');
  const [addCategory, setAddCategory] = useState('COURT_FILING');
  const [addCustomCategory, setAddCustomCategory] = useState('');
  const [addDescription, setAddDescription] = useState('');
  const [addAmount, setAddAmount] = useState('');
  const [addBusy, setAddBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetchDraftCharges(userId, clientId ? { clientId } : undefined);
      setDrafts(res.charges);
    } catch (err) {
      if (!(err instanceof MmgApiError) || err.status !== 403) {
        toast.error(detailError(err, 'Could not load the draft charges.'));
      }
    } finally {
      setLoading(false);
    }
  }, [userId, clientId]);

  useEffect(() => {
    // Intentional mount-fetch: the dialog remounts on every open.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const pending = drafts.filter((draft) => draft.status === 'PENDING');
  const resolved = drafts.filter((draft) => draft.status !== 'PENDING');
  const ordered = [...pending, ...resolved];

  const rowDraft = (draft: DraftChargeRow): RowDraft =>
    rows[draft.id] ?? {
      amount: String(draft.amount),
      reason: '',
      receipt: draft.receiptAmount === null ? '' : String(draft.receiptAmount),
    };

  const setRow = (id: string, patch: Partial<RowDraft>) =>
    setRows((current) => ({ ...current, [id]: { ...(current[id] ?? { amount: '', reason: '', receipt: '' }), ...patch } }));

  const replaceDraft = (charge: DraftChargeRow) => {
    setDrafts((current) => current.map((row) => (row.id === charge.id ? charge : row)));
    setRows((current) => {
      const next = { ...current };
      delete next[charge.id];
      return next;
    });
  };

  const save = async (draft: DraftChargeRow) => {
    const draftRow = rowDraft(draft);
    const amount = Number(draftRow.amount);
    if (!Number.isFinite(amount) || amount < 0) {
      toast.error('Enter a valid amount in KES.');
      return;
    }
    if (amount !== draft.amount && !draftRow.reason.trim()) {
      toast.error('Give a short reason for changing the ARO figure.');
      return;
    }
    setBusyId(draft.id);
    try {
      const res = await patchDraftCharge(userId, {
        id: draft.id,
        action: 'UPDATE',
        amount,
        ...(draftRow.reason.trim() ? { reason: draftRow.reason.trim() } : {}),
        ...(draftRow.receipt.trim() ? { receiptAmount: Number(draftRow.receipt) } : {}),
      });
      replaceDraft(res.charge);
      toast.success('Proposal updated', { description: `Rule estimate stays at ${kes(draft.calculatedAmount ?? draft.amount)}.` });
    } catch (err) {
      toast.error(detailError(err, 'Could not update the proposal.'));
    } finally {
      setBusyId(null);
    }
  };

  const reset = async (draft: DraftChargeRow) => {
    setBusyId(draft.id);
    try {
      const res = await patchDraftCharge(userId, { id: draft.id, action: 'RESET' });
      replaceDraft(res.charge);
      toast.success('Reset to the ARO estimate', {
        description: `Amount restored to ${kes(res.charge.calculatedAmount ?? res.charge.amount)}.`,
      });
    } catch (err) {
      toast.error(detailError(err, 'Could not reset the proposal.'));
    } finally {
      setBusyId(null);
    }
  };

  const decide = async (draft: DraftChargeRow, action: 'APPROVE' | 'REJECT') => {
    const draftRow = rowDraft(draft);
    const receipt = draftRow.receipt.trim();
    if (receipt) {
      const parsed = Number(receipt);
      if (!Number.isFinite(parsed) || parsed < 0) {
        toast.error('Enter a valid receipt amount, or leave it empty.');
        return;
      }
    }
    setBusyId(draft.id);
    try {
      const res = await patchDraftCharge(userId, {
        id: draft.id,
        action,
        ...(action === 'APPROVE' && receipt ? { receiptAmount: Number(receipt) } : {}),
      });
      replaceDraft(res.charge);
      toast.success(action === 'APPROVE' ? 'Approved and posted to the client ledger' : 'Draft rejected', {
        description: `${rowTitle(draft)}${draft.client ? ` — ${draft.client.name}` : ''}.`,
      });
      if (action === 'APPROVE') onChanged?.();
    } catch (err) {
      toast.error(detailError(err, 'Could not decide the draft.'));
    } finally {
      setBusyId(null);
    }
  };

  const addItem = async () => {
    const targetClient = clientId ?? addClientId;
    if (!targetClient) {
      toast.error('Choose the client for this billing item.');
      return;
    }
    const category = addCategory === 'CUSTOM' ? addCustomCategory : addCategory;
    if (!category.trim()) {
      toast.error('Type the billing category.');
      return;
    }
    const amount = Number(addAmount);
    if (!Number.isFinite(amount) || amount < 0) {
      toast.error('Enter a valid amount in KES.');
      return;
    }
    setAddBusy(true);
    try {
      const res = await createDraftCharge(userId, {
        clientId: targetClient,
        expenseType: category.trim(),
        amount,
        note: addDescription.trim() || null,
      });
      setDrafts((current) => [res.charge, ...current]);
      setAdding(false);
      setAddAmount('');
      setAddDescription('');
      setAddCustomCategory('');
      setAddCategory('COURT_FILING');
      toast.success('Billing item added', { description: 'It waits for approval like every other draft.' });
    } catch (err) {
      toast.error(detailError(err, 'Could not add the billing item.'));
    } finally {
      setAddBusy(false);
    }
  };

  const clientOptions = useMemo(() => {
    if (clientId) return [];
    const seen = new Map<string, string>();
    for (const client of clients) seen.set(client.id, client.name);
    for (const draft of drafts) if (draft.client) seen.set(draft.client.id, draft.client.name);
    return [...seen.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [clientId, clients, drafts]);

  return (
    <Card className="border-primary/25">
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Receipt className="h-4 w-4 text-primary" />
          <h3 className="text-sm font-semibold">Billing drafts{clientName ? ` — ${clientName}` : ''}</h3>
          <Badge variant="secondary">{pending.length} pending</Badge>
          <Button
            size="sm"
            variant="outline"
            className="ml-auto h-8 gap-1"
            onClick={() => setAdding((open) => !open)}
          >
            {adding ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            {adding ? 'Close' : 'Add billing item'}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Proposed by the ARO rules when a diary date is added or completed. Nothing becomes a real charge until a manager
          approves it. Correct a figure, or reset it to the ARO estimate.
        </p>

        {adding && (
          <div className="space-y-2 rounded-md border border-dashed bg-muted/30 p-3">
            <div className="grid gap-2 sm:grid-cols-2">
              {!clientId && (
                <div className="space-y-1">
                  <Label className="text-[10px]">Client</Label>
                  <Select value={addClientId} onValueChange={setAddClientId}>
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue placeholder="Choose a client" />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      {clientOptions.map((client) => (
                        <SelectItem key={client.id} value={client.id}>
                          {client.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="space-y-1">
                <Label className="text-[10px]">Category</Label>
                <Select value={addCategory} onValueChange={setAddCategory}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {BILLING_EXPENSE_TYPES.map((type) => (
                      <SelectItem key={type.value} value={type.value}>
                        {type.label}
                      </SelectItem>
                    ))}
                    <SelectItem value="CUSTOM">Custom category…</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {addCategory === 'CUSTOM' && (
                <div className="space-y-1">
                  <Label className="text-[10px]">Custom category</Label>
                  <Input
                    className="h-8 text-xs"
                    value={addCustomCategory}
                    onChange={(event) => setAddCustomCategory(event.target.value)}
                    placeholder="e.g. Expert witness"
                    maxLength={40}
                  />
                </div>
              )}
              <div className="space-y-1">
                <Label className="text-[10px]">Amount (KES)</Label>
                <Input
                  className="h-8 text-xs"
                  type="number"
                  min="0"
                  step="0.01"
                  value={addAmount}
                  onChange={(event) => setAddAmount(event.target.value)}
                  placeholder="e.g. 8500"
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-[10px]">Description (optional)</Label>
                <Input
                  className="h-8 text-xs"
                  value={addDescription}
                  onChange={(event) => setAddDescription(event.target.value)}
                  placeholder="What this charge covers"
                  maxLength={300}
                />
              </div>
            </div>
            <Button size="sm" className="gap-1" disabled={addBusy} onClick={() => void addItem()}>
              {addBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              Add to drafts
            </Button>
          </div>
        )}

        {loading ? (
          <div className="flex justify-center py-4">
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          </div>
        ) : ordered.length === 0 ? (
          <p className="rounded-md border border-dashed px-3 py-4 text-xs text-muted-foreground">
            No drafts yet. Adding a diary date on a client or matter creates one automatically; the ARO rules price it.
          </p>
        ) : (
          <ul className="max-h-96 space-y-2 overflow-y-auto mmg-scroll">
            {ordered.map((draft) => {
              const isPending = draft.status === 'PENDING';
              const working = busyId === draft.id;
              const draftRow = rowDraft(draft);
              const estimate = draft.calculatedAmount;
              const stage = chargeStage(draft);
              const approvable = isApprovableStage(stage);
              const adjusted =
                draft.adjustedAt !== null ||
                (estimate !== null && Math.abs(draft.amount - estimate) > 0.004);
              return (
                <li key={draft.id} className="rounded-md border bg-card p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{rowTitle(draft)}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {draft.client?.name ?? clientName ?? 'Client'}
                        {draft.matter ? ` · ${draft.matter.reference}` : ''}
                        {draft.calendarEvent ? ` · ${shortDate(draft.calendarEvent.date)}` : ''}
                        {` · ${plainLabel(draft.expenseType)}`}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-semibold tabular-nums">{kes(draft.amount)}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {estimate !== null ? `ARO ${kes(estimate)}` : 'No rule estimate'}
                        {draft.receiptAmount !== null ? ` · receipt ${kes(draft.receiptAmount)}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline" className="text-[10px] font-normal">{sourceLabel(draft.source)}</Badge>
                    <Badge variant={isPending ? 'outline' : 'secondary'} className="text-[10px]">
                      {plainLabel(draft.status)}
                    </Badge>
                    <Badge variant="outline" className={`text-[10px] ${stageTone(stage)}`}>
                      {stageLabel(stage)}
                    </Badge>
                    {adjusted && (
                      <Badge variant="outline" className="border-amber-300 bg-amber-100 text-[10px] text-amber-800">
                        Corrected{estimate !== null ? ` · rule ${kes(estimate)}` : ''}
                      </Badge>
                    )}
                    {isPending && draft.source === 'ARO_CALENDAR' && (estimate === null || estimate === 0) && (
                      <Badge variant="outline" className="border-amber-300 bg-amber-100 text-[10px] text-amber-800">
                        Needs pricing
                      </Badge>
                    )}
                  </div>

                  {adjusted && draft.adjustmentReason && (
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      {draft.adjustedBy ?? 'A manager'}: {draft.adjustmentReason}
                    </p>
                  )}

                  {isPending && !approvable && (
                    <p className="mt-1 rounded bg-muted/50 px-2 py-1.5 text-[11px] text-muted-foreground">
                      {stage === 'AWAITING_CONFIRMATION'
                        ? draft.calendarEvent?.completionProposedAt
                          ? `Completion was proposed by ${draft.calendarEvent.completionProposedBy ?? 'the assignee'}; an Owner/Admin must confirm it before approval.`
                          : 'Mark the calendar date completed first, then an Owner/Admin confirms the completion before this charge can be approved.'
                        : stage === 'FORECAST' || stage === 'OVERDUE_FORECAST'
                          ? 'This is a forecast. It becomes incurred only when the calendar date is marked completed and confirmed.'
                          : 'This item is not in a stage that can be posted.'}
                    </p>
                  )}

                  {isPending ? (
                    <div className="mt-2 space-y-2">
                      <div className="grid gap-2 sm:grid-cols-[120px_1fr]">
                        <div className="space-y-1">
                          <Label className="text-[10px]" htmlFor={`draft-amount-${draft.id}`}>Amount (KES)</Label>
                          <Input
                            id={`draft-amount-${draft.id}`}
                            type="number"
                            min="0"
                            step="0.01"
                            className="h-8 text-xs"
                            value={draftRow.amount}
                            disabled={working}
                            onChange={(event) => setRow(draft.id, { amount: event.target.value })}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[10px]" htmlFor={`draft-reason-${draft.id}`}>Reason when changed</Label>
                          <Input
                            id={`draft-reason-${draft.id}`}
                            className="h-8 text-xs"
                            value={draftRow.reason}
                            disabled={working}
                            onChange={(event) => setRow(draft.id, { reason: event.target.value })}
                            placeholder="Why the ARO figure changed"
                          />
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button size="sm" className="h-8 gap-1" disabled={working} onClick={() => void save(draft)}>
                          {working ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                          Save figure
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1"
                          disabled={working || estimate === null || (!adjusted && draft.amount === estimate)}
                          onClick={() => void reset(draft)}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Reset to ARO
                        </Button>
                        <Input
                          type="number"
                          min="0"
                          step="0.01"
                          value={draftRow.receipt}
                          onChange={(event) => setRow(draft.id, { receipt: event.target.value })}
                          placeholder="Receipt amount (optional)"
                          aria-label={`Receipt amount for ${rowTitle(draft)}`}
                          className="h-8 w-44 text-xs"
                          disabled={working}
                        />
                        <Button
                          size="sm"
                          className="h-8 gap-1"
                          disabled={working || !approvable}
                          title={approvable ? 'Approve and post this charge to the client ledger' : 'Only a confirmed, incurred charge can be approved'}
                          onClick={() => void decide(draft, 'APPROVE')}
                        >
                          <Check className="h-3.5 w-3.5" />
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1"
                          disabled={working}
                          onClick={() => void decide(draft, 'REJECT')}
                        >
                          <X className="h-3.5 w-3.5" />
                          Reject
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-2 text-[11px] text-muted-foreground">
                      {draft.status === 'APPROVED' ? 'Posted to the client ledger' : 'Rejected'}
                      {draft.resolvedBy ? ` by ${draft.resolvedBy}` : ''}
                      {draft.resolvedAt ? ` on ${shortDate(draft.resolvedAt)}` : ''}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
