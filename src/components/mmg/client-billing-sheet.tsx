'use client';

// CLIENT BILLING SHEET — Version 6.19, refactored in 6.20. The per-client
// ledger that opens from a client card's three-dot menu: the hourly rate
// (editable in place), the hours the team logged, the disbursements charged
// through (court filings, land registry fees, administrative costs, travel),
// and the four numbers a partner actually cares about: hours, fees, costs,
// billable total.
//
// Money doors: the whole sheet is manager-and-up (canSeeBilling gates the
// menu item that opens it; the server re-checks every call). Each entry
// bills at the rate of the day it was logged — the rate editor below never
// rewrites history, it only sets the price of hours logged from now on.
//
// Version 6.20 split: the LEDGER BODY (fetch, rate editor, both forms, both
// ledgers) now lives in ClientBillingBody, a self-contained component the
// Sheet renders only while open. The firm-billing dialog's drill-down
// (firm-billing-dialog.tsx) mounts the exact same body, so the client-card
// sheet and the main-page breakdown can never drift apart.
//
// Version 6.21: every ledger row gains a pencil — edit in place (date,
// hours/description for time rows; type/amount/date/description for costs)
// instead of delete-and-retype, which loses attribution and re-snapshots
// the rate. One row edits at a time; the server writes BILLING_ENTRY_EDITED
// audit lines; rateAtEntry is immutable.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  CircleDollarSign,
  Clock,
  Loader2,
  Pencil,
  Plus,
  Receipt,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  addClientExpense,
  BILLING_EXPENSE_TYPES,
  deleteBillingEntry,
  editBillingEntry,
  fetchClientBilling,
  logHours,
  MmgApiError,
  setClientRate,
} from '@/lib/mmg-api';
import type { ClientBillingData } from '@/lib/mmg-types';

// KES formatting — whole shillings unless the number actually has cents.
export function formatKes(n: number): string {
  return `KES ${n.toLocaleString('en-KE', { maximumFractionDigits: Number.isInteger(n) ? 0 : 2 })}`;
}

function shortDay(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { timeZone: 'Africa/Nairobi', day: 'numeric', month: 'short', year: 'numeric' });
}

const todayIso = () => new Date().toISOString().slice(0, 10);

// Version 6.20 — THE SHARED LEDGER BODY. Self-contained: fetches its own
// ledger on mount (parents render it only while visible, so every open
// re-reads live totals), owns the rate editor and both entry forms, and
// carries the v6.19 focus guards (busy buttons never disable mid-request;
// focus is pulled back to an input after each save so a Radix layer never
// reads "focus left the dialog" and slams shut).
export function ClientBillingBody({ userId, clientId, clientName }: { userId: string; clientId: string; clientName: string }) {
  const [data, setData] = useState<ClientBillingData | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  // Rate editor
  const [rateDraft, setRateDraft] = useState('');
  const [rateDirty, setRateDirty] = useState(false);
  // Mirror for load() so a refetch never overwrites a rate the user is
  // typing — and so load's identity doesn't move with every keystroke
  // (a state dependency here would refetch on every rate-field change).
  const rateDirtyRef = useRef(false);

  // Log-hours form
  const [hoursDate, setHoursDate] = useState(todayIso);
  const [hoursValue, setHoursValue] = useState('');
  const [hoursDesc, setHoursDesc] = useState('');

  // Add-cost form
  const [costType, setCostType] = useState<string>('COURT_FILING');
  const [costDate, setCostDate] = useState(todayIso);
  const [costAmount, setCostAmount] = useState('');
  const [costDesc, setCostDesc] = useState('');

  // Edit-in-place (v6.21): ONE row edits at a time; the drafts mirror the
  // add-forms so a corrected entry clears the same validation bounds. The
  // server refuses a rate here — rateAtEntry stays the rate of the day.
  const [editing, setEditing] = useState<{ kind: 'time' | 'expense'; id: string } | null>(null);
  const [editHoursDate, setEditHoursDate] = useState('');
  const [editHoursValue, setEditHoursValue] = useState('');
  const [editHoursDesc, setEditHoursDesc] = useState('');
  const [editCostType, setEditCostType] = useState('COURT_FILING');
  const [editCostDate, setEditCostDate] = useState('');
  const [editCostAmount, setEditCostAmount] = useState('');
  const [editCostDesc, setEditCostDesc] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchClientBilling(userId, clientId);
      setData(res);
      if (!rateDirtyRef.current) setRateDraft(res.client.hourlyRate === null ? '' : String(res.client.hourlyRate));
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not load the billing ledger.');
    } finally {
      setLoading(false);
    }
  }, [userId, clientId]);

  // Mount-fetch — the parent unmounts this body when hidden, so every open
  // starts a fresh fetch (the sheet's old [open] effect, made structural).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const saveRate = async (value: number | null) => {
    // The clicked button must NEVER go disabled mid-request: a disabled
    // focused button drops focus to <body>, and the Radix layer reads that
    // as "leave the dialog" — the sheet would slam shut while the save is
    // still in flight. So the buttons stay enabled and the guard lives here.
    if (busy) return;
    setBusy(true);
    try {
      const res = await setClientRate(userId, clientId, value);
      setRateDraft(res.hourlyRate === null ? '' : String(res.hourlyRate));
      rateDirtyRef.current = false;
      setRateDirty(false);
      toast.success(res.hourlyRate === null ? 'Hourly rate cleared.' : `Hourly rate set — ${formatKes(res.hourlyRate)}/hr.`);
      await load();
      // Keep focus inside the sheet: the Save button just went disabled, and
      // focus falling to <body> reads to Radix as "focus left the dialog",
      // which would slam the sheet shut right after a successful save.
      document.getElementById('billing-rate')?.focus();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not set the rate.');
    } finally {
      setBusy(false);
    }
  };

  const submitHours = async () => {
    if (busy) return;
    const hours = Number(hoursValue);
    if (!hoursDate) return toast.error('Pick the day you worked.');
    if (!Number.isFinite(hours) || hours <= 0) return toast.error('Hours must be a number, e.g. 1.5.');
    setBusy(true);
    try {
      const res = await logHours(userId, clientId, { date: hoursDate, hours, description: hoursDesc.trim() || undefined });
      toast.success(`Logged ${res.entry.hours}h for ${clientName} on ${shortDay(res.entry.date)}.`);
      setHoursValue('');
      setHoursDesc('');
      await load();
      document.getElementById('hours-value')?.focus();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not log the hours.');
    } finally {
      setBusy(false);
    }
  };

  const submitCost = async () => {
    if (busy) return;
    const amount = Number(costAmount);
    if (!costDate) return toast.error('Pick the cost date.');
    if (!Number.isFinite(amount) || amount <= 0) return toast.error('The amount must be a number, e.g. 5000.');
    setBusy(true);
    try {
      await addClientExpense(userId, clientId, { type: costType, amount, date: costDate, description: costDesc.trim() || undefined });
      toast.success(`Cost charged to ${clientName}.`);
      setCostAmount('');
      setCostDesc('');
      await load();
      document.getElementById('cost-amount')?.focus();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not add the cost.');
    } finally {
      setBusy(false);
    }
  };

  const removeRow = async (kind: 'time' | 'expense', id: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await deleteBillingEntry(userId, clientId, kind, id);
      toast.success('Row removed from the ledger.');
      await load();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not remove the row.');
    } finally {
      setBusy(false);
    }
  };

  // v6.21 — pencil opens the row as an inline form (one at a time).
  // Entries carry noon-UTC ISO; slicing the first 10 chars is the Nairobi day.
  const startEdit = (
    kind: 'time' | 'expense',
    row: { id: string; date: string; description: string | null; hours?: number; amount?: number; type?: string }
  ) => {
    const day = row.date.slice(0, 10);
    if (kind === 'time') {
      setEditHoursDate(day);
      setEditHoursValue(row.hours === undefined ? '' : String(row.hours));
      setEditHoursDesc(row.description ?? '');
    } else {
      setEditCostType(row.type ?? 'COURT_FILING');
      setEditCostDate(day);
      setEditCostAmount(row.amount === undefined ? '' : String(row.amount));
      setEditCostDesc(row.description ?? '');
    }
    setEditing({ kind, id: row.id });
  };

  const submitEdit = async () => {
    if (busy || !editing) return;
    if (editing.kind === 'time') {
      const hours = Number(editHoursValue);
      if (!editHoursDate) return toast.error('Pick the day you worked.');
      if (!Number.isFinite(hours) || hours <= 0) return toast.error('Hours must be a number, e.g. 1.5.');
      setBusy(true);
      try {
        const res = await editBillingEntry(userId, clientId, 'time', editing.id, {
          date: editHoursDate,
          hours,
          description: editHoursDesc.trim() || null,
        });
        setEditing(null);
        if (res.changed) toast.success('Hours updated — totals recomputed.');
        await load();
        // Keep focus inside the layer: the row renders back as display.
        requestAnimationFrame(() => document.getElementById(`billing-row-time-${editing.id}`)?.focus());
      } catch (err) {
        toast.error(err instanceof MmgApiError ? err.errorText : 'Could not update the hours.');
      } finally {
        setBusy(false);
      }
    } else {
      const amount = Number(editCostAmount);
      if (!editCostDate) return toast.error('Pick the cost date.');
      if (!Number.isFinite(amount) || amount <= 0) return toast.error('The amount must be a number, e.g. 5000.');
      setBusy(true);
      try {
        const res = await editBillingEntry(userId, clientId, 'expense', editing.id, {
          type: editCostType,
          date: editCostDate,
          amount,
          description: editCostDesc.trim() || null,
        });
        setEditing(null);
        if (res.changed) toast.success('Cost updated — totals recomputed.');
        await load();
        requestAnimationFrame(() => document.getElementById(`billing-row-expense-${editing.id}`)?.focus());
      } catch (err) {
        toast.error(err instanceof MmgApiError ? err.errorText : 'Could not update the cost.');
      } finally {
        setBusy(false);
      }
    }
  };

  const rateNumber = Number(rateDraft);

  if (loading && !data) {
    return (
      <div className="flex flex-1 items-center justify-center py-10">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (!data) {
    return <p className="py-10 text-center text-sm text-muted-foreground">The ledger could not be loaded.</p>;
  }

  return (
    <div className="space-y-5 pb-6">
      {/* Totals — the four numbers the partner reads first */}
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-md border bg-card p-3 shadow-sm">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Clock className="h-3.5 w-3.5" /> Hours logged
          </div>
          <div className="mt-1 text-xl font-semibold tabular-nums">{data.totals.hours.toLocaleString('en-KE')}</div>
        </div>
        <div className="rounded-md border bg-card p-3 shadow-sm">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <CircleDollarSign className="h-3.5 w-3.5" /> Fees (hours x rate)
          </div>
          <div className="mt-1 text-xl font-semibold tabular-nums">{formatKes(data.totals.fees)}</div>
        </div>
        <div className="rounded-md border bg-card p-3 shadow-sm">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Receipt className="h-3.5 w-3.5" /> Costs charged
          </div>
          <div className="mt-1 text-xl font-semibold tabular-nums">{formatKes(data.totals.costs)}</div>
        </div>
        <div className="rounded-md border border-primary/30 bg-primary/5 p-3 shadow-sm">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Receipt className="h-3.5 w-3.5" /> Billable total
          </div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-primary">{formatKes(data.totals.total)}</div>
        </div>
      </div>

      {/* Rate editor — sets the price of hours logged from now on */}
      <div className="space-y-2">
        <Label htmlFor="billing-rate">Hourly rate for this client (KES per hour)</Label>
        <div className="flex items-center gap-2">
          <Input
            id="billing-rate"
            type="number"
            min="1"
            step="0.5"
            inputMode="decimal"
            placeholder="e.g. 12500"
            value={rateDraft}
            onChange={(e) => {
              setRateDraft(e.target.value);
              rateDirtyRef.current = true;
              setRateDirty(true);
            }}
            className="max-w-44"
          />
          <Button size="sm" disabled={!rateDirty || !Number.isFinite(rateNumber) || rateNumber <= 0} onClick={() => void saveRate(rateNumber)}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save'}
          </Button>
          {data.client.hourlyRate !== null && (
            <Button variant="ghost" size="sm" className="gap-1" disabled={!rateDirty} onClick={() => void saveRate(null)}>
              <RotateCcw className="h-3.5 w-3.5" /> Clear
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          {data.client.hourlyRate === null
            ? 'No rate set yet — hours bill at zero until you set one. Entries keep the rate of their day, so changing this never rewrites old fees.'
            : `Current: ${formatKes(data.client.hourlyRate)}/hr. Existing entries keep the rate of their day.`}
        </p>
      </div>

      <Separator />

      {/* Log hours — the "hours worked on a particular day" form */}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Log hours worked</h3>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="hours-date">Day worked</Label>
            <Input id="hours-date" type="date" value={hoursDate} onChange={(e) => setHoursDate(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="hours-value">Hours (e.g. 1.5)</Label>
            <Input id="hours-value" type="number" min="0.25" step="0.25" inputMode="decimal" placeholder="1.5" value={hoursValue} onChange={(e) => setHoursValue(e.target.value)} />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="hours-desc">What was done (optional)</Label>
          <Input id="hours-desc" value={hoursDesc} onChange={(e) => setHoursDesc(e.target.value)} placeholder="e.g. Drafted the defence submissions" maxLength={300} />
        </div>
        <Button size="sm" className="gap-2" onClick={() => void submitHours()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
          Log hours
        </Button>
      </div>

      <Separator />

      {/* Add cost — court filings, land registry fees, admin costs */}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Add a related cost</h3>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="cost-type">Cost type</Label>
            <Select value={costType} onValueChange={setCostType}>
              <SelectTrigger id="cost-type" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BILLING_EXPENSE_TYPES.map((t) => (
                  <SelectItem key={t.value} value={t.value}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cost-date">Date</Label>
            <Input id="cost-date" type="date" value={costDate} onChange={(e) => setCostDate(e.target.value)} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="cost-amount">Amount (KES)</Label>
            <Input id="cost-amount" type="number" min="1" step="1" inputMode="decimal" placeholder="e.g. 5000" value={costAmount} onChange={(e) => setCostAmount(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cost-desc">Description (optional)</Label>
            <Input id="cost-desc" value={costDesc} onChange={(e) => setCostDesc(e.target.value)} placeholder="e.g. Mombasa ELC filing fee" maxLength={300} />
          </div>
        </div>
        <Button size="sm" variant="outline" className="gap-2" onClick={() => void submitCost()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
          Add cost
        </Button>
      </div>

      <Separator />

      {/* The ledger rows */}
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Hours logged ({data.entries.length})</h3>
        {data.entries.length === 0 ? (
          <p className="rounded-md border border-dashed px-3 py-3 text-xs text-muted-foreground">No hours logged yet for this client.</p>
        ) : (
          <Card className="max-h-64 overflow-y-auto p-0">
            <CardContent className="divide-y p-0">
              {data.entries.map((e) =>
                editing?.kind === 'time' && editing.id === e.id ? (
                  // v6.21 — inline edit form, same bounds as the add form.
                  <div key={e.id} className="space-y-2 px-3 py-2">
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label htmlFor="edit-hours-date">Day worked</Label>
                        <Input id="edit-hours-date" type="date" value={editHoursDate} onChange={(ev) => setEditHoursDate(ev.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="edit-hours-value">Hours (e.g. 1.5)</Label>
                        <Input id="edit-hours-value" type="number" min="0.25" step="0.25" inputMode="decimal" value={editHoursValue} onChange={(ev) => setEditHoursValue(ev.target.value)} />
                      </div>
                    </div>
                    <Input
                      id="edit-hours-desc"
                      value={editHoursDesc}
                      onChange={(ev) => setEditHoursDesc(ev.target.value)}
                      placeholder="What was done (optional)"
                      maxLength={300}
                    />
                    <p className="text-[11px] text-muted-foreground">
                      The entry keeps the rate of its day — a corrected fee comes from corrected hours, never a new rate.
                    </p>
                    <div className="flex items-center gap-2">
                      <Button size="sm" onClick={() => void submitEdit()}>
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save changes'}
                      </Button>
                      <Button size="sm" variant="ghost" className="gap-1" onClick={() => setEditing(null)}>
                        <X className="h-3.5 w-3.5" /> Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div key={e.id} id={`billing-row-time-${e.id}`} tabIndex={-1} className="flex items-center gap-2 px-3 py-2 focus:outline-none">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">
                        <span className="font-semibold tabular-nums">{e.hours}h</span>
                        {e.description ? <span className="text-muted-foreground"> — {e.description}</span> : null}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {shortDay(e.date)} · {e.loggedBy}
                        {e.rateAtEntry ? <> · {formatKes(e.hours * e.rateAtEntry)} at {formatKes(e.rateAtEntry)}/hr</> : ' · no rate that day'}
                      </p>
                    </div>
                    <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground" aria-label="Edit this entry" onClick={() => startEdit('time', e)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive" aria-label="Remove this entry" onClick={() => void removeRow('time', e.id)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                )
              )}
            </CardContent>
          </Card>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Costs charged ({data.expenses.length})</h3>
        {data.expenses.length === 0 ? (
          <p className="rounded-md border border-dashed px-3 py-3 text-xs text-muted-foreground">No costs charged yet for this client.</p>
        ) : (
          <Card className="max-h-64 overflow-y-auto p-0">
            <CardContent className="divide-y p-0">
              {data.expenses.map((e) =>
                editing?.kind === 'expense' && editing.id === e.id ? (
                  // v6.21 — inline edit form, same bounds as the add form.
                  <div key={e.id} className="space-y-2 px-3 py-2">
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label htmlFor="edit-cost-type">Cost type</Label>
                        <Select value={editCostType} onValueChange={setEditCostType}>
                          <SelectTrigger id="edit-cost-type" className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {BILLING_EXPENSE_TYPES.map((t) => (
                              <SelectItem key={t.value} value={t.value}>
                                {t.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="edit-cost-date">Date</Label>
                        <Input id="edit-cost-date" type="date" value={editCostDate} onChange={(ev) => setEditCostDate(ev.target.value)} />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label htmlFor="edit-cost-amount">Amount (KES)</Label>
                        <Input id="edit-cost-amount" type="number" min="1" step="1" inputMode="decimal" value={editCostAmount} onChange={(ev) => setEditCostAmount(ev.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="edit-cost-desc">Description (optional)</Label>
                        <Input id="edit-cost-desc" value={editCostDesc} onChange={(ev) => setEditCostDesc(ev.target.value)} maxLength={300} />
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button size="sm" variant="outline" onClick={() => void submitEdit()}>
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save changes'}
                      </Button>
                      <Button size="sm" variant="ghost" className="gap-1" onClick={() => setEditing(null)}>
                        <X className="h-3.5 w-3.5" /> Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div key={e.id} id={`billing-row-expense-${e.id}`} tabIndex={-1} className="flex items-center gap-2 px-3 py-2 focus:outline-none">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">
                        <Badge variant="outline" className="mr-1.5 text-[10px] font-normal">
                          {BILLING_EXPENSE_TYPES.find((t) => t.value === e.type)?.label ?? e.type}
                        </Badge>
                        {e.description ?? ''}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatKes(e.amount)} · {shortDay(e.date)} · added by {e.addedBy}
                      </p>
                    </div>
                    <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground" aria-label="Edit this cost" onClick={() => startEdit('expense', e)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive" aria-label="Remove this cost" onClick={() => void removeRow('expense', e.id)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                )
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}

// The client-card entry point: a right-edge sheet wrapping the shared body.
// Controlled mode (open/onOpenChange) like the other menu dialogs — no
// trigger of its own, the menu item is the trigger. The body mounts only
// while open, so its state (rate draft, forms) resets on every close.
export function ClientBillingSheet({
  userId,
  clientId,
  clientName,
  open,
  onOpenChange,
}: {
  userId: string;
  clientId: string;
  clientName: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        className="flex w-full flex-col gap-0 overflow-y-auto sm:max-w-lg"
        // The sheet is a React CHILD of the client card (it mounts inside
        // ClientFolderActionsMenu, which the card renders). Without stopping
        // propagation, a click anywhere inside the sheet bubbles through the
        // React tree to the card's onClick — the drive navigates INTO the
        // folder, the wall re-renders, and this sheet unmounts mid-form.
        // Same lesson as the v6.5.1 dialog fix.
        onClick={(e) => e.stopPropagation()}
      >
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <Receipt className="h-4 w-4 text-primary" />
            Billing — {clientName}
          </SheetTitle>
          <SheetDescription>Hours the team worked, costs charged through, and the billable total. KES.</SheetDescription>
        </SheetHeader>

        {open && <ClientBillingBody userId={userId} clientId={clientId} clientName={clientName} />}
      </SheetContent>
    </Sheet>
  );
}
