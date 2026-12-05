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
  ArrowDownToLine,
  Ban,
  Banknote,
  CheckCircle2,
  CircleDollarSign,
  Clock,
  Download,
  FileText,
  Loader2,
  Pencil,
  Plus,
  Receipt,
  RotateCcw,
  Send,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  addClientExpense,
  applyDeposit,
  BILLING_EXPENSE_TYPES,
  correctClientDeposit,
  createClientDeposit,
  createInvoice,
  deleteBillingEntry,
  deleteClientDeposit,
  downloadClientProposal,
  downloadClientStatement,
  downloadDepositReceipt,
  downloadInvoicePdf,
  editBillingEntry,
  fetchClientBilling,
  logHours,
  MmgApiError,
  patchInvoice,
  setClientRate,
  unapplyDeposit,
} from '@/lib/mmg-api';
import type { ClientBillingData, ClientDepositRow, ClientExpenseRow } from '@/lib/mmg-types';
import { canManageDeposits } from '@/lib/acl';
import { DraftChargesPanel } from '@/components/mmg/draft-charges-panel';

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
export function ClientBillingBody({
  userId,
  clientId,
  clientName,
  userRole,
  initialInvoiceId,
}: {
  userId: string;
  clientId: string;
  clientName: string;
  // Version 6.43 — Owner/Admin may record, correct, apply, reverse and refund
  // client money. Managers see the same balances read-only (the server also
  // re-checks every call).
  userRole?: number;
  // A notification can open the ledger straight on one invoice.
  initialInvoiceId?: string | null;
}) {
  const canManageMoney = canManageDeposits(userRole ?? 0);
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
  const [hoursMinutes, setHoursMinutes] = useState('');
  const [hoursDesc, setHoursDesc] = useState('');
  // Version 6.45 — attribute the time to a matter and, on a Schedule 5 Part I
  // file, to the exact rate in the written agreement.
  const [hoursMatterId, setHoursMatterId] = useState('none');
  const [hoursRateId, setHoursRateId] = useState('');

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
  const [editHoursMinutes, setEditHoursMinutes] = useState('');
  const [editHoursDesc, setEditHoursDesc] = useState('');
  const [editCostType, setEditCostType] = useState('COURT_FILING');
  const [editCostDate, setEditCostDate] = useState('');
  const [editCostAmount, setEditCostAmount] = useState('');
  const [editCostDesc, setEditCostDesc] = useState('');

  // Version 6.43 — the four Billing document doors.
  const [docPanel, setDocPanel] = useState<'proposal' | 'invoice' | 'deposit' | 'statement' | null>(
    initialInvoiceId ? 'invoice' : null
  );
  const [docBusy, setDocBusy] = useState(false);
  // Version 6.42 — the downloadable statement period and its own busy flag.
  const [statementFrom, setStatementFrom] = useState(`${new Date().getFullYear()}-01-01`);
  const [statementTo, setStatementTo] = useState(todayIso);
  const [statementBusy, setStatementBusy] = useState(false);

  // Invoice desk
  const [invoiceFrom, setInvoiceFrom] = useState(`${new Date().getFullYear()}-01-01`);
  const [invoiceTo, setInvoiceTo] = useState(todayIso);
  const [invoiceMatter, setInvoiceMatter] = useState('none');
  const [invoiceNotes, setInvoiceNotes] = useState('');
  const [invoiceBusy, setInvoiceBusy] = useState(false);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(initialInvoiceId ?? null);

  // Payment/Deposit desk. The same form records a deposit or a refund, and
  // doubles as the correction editor so a mistyped amount is fixed, not hidden.
  const [depositFormOpen, setDepositFormOpen] = useState(false);
  const [depositEditingId, setDepositEditingId] = useState<string | null>(null);
  const [depositKind, setDepositKind] = useState<'deposit' | 'refund'>('deposit');
  const [depositAmount, setDepositAmount] = useState('');
  const [depositDate, setDepositDate] = useState(todayIso);
  const [depositMethod, setDepositMethod] = useState('BANK');
  const [depositReference, setDepositReference] = useState('');
  const [depositNotes, setDepositNotes] = useState('');
  const [depositMatter, setDepositMatter] = useState('none');
  const [depositBusy, setDepositBusy] = useState(false);

  // Explicit deposit application to one posted charge.
  const [applyFor, setApplyFor] = useState<string | null>(null);
  const [applyDepositId, setApplyDepositId] = useState('');
  const [applyAmount, setApplyAmount] = useState('');
  const [applyBusy, setApplyBusy] = useState(false);

  const downloadStatement = async () => {
    setStatementBusy(true);
    try {
      await downloadClientStatement(userId, clientId, { from: statementFrom, to: statementTo });
      toast.success('Statement downloaded', { description: 'Posted charges, deposits and credits only.' });
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not build the statement.');
    } finally {
      setStatementBusy(false);
    }
  };

  const downloadDocument = async () => {
    setDocBusy(true);
    try {
      await downloadClientProposal(userId, clientId);
      toast.success('Proposal/Forecast Sheet downloaded', {
        description: 'Marked draft — not an invoice. It shows forecast and incurred stages.',
      });
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not build the proposal sheet.');
    } finally {
      setDocBusy(false);
    }
  };

  const openDepositForm = (deposit?: ClientDepositRow) => {
    if (deposit) {
      setDepositEditingId(deposit.id);
      setDepositKind(deposit.amount < 0 ? 'refund' : 'deposit');
      setDepositAmount(String(Math.abs(deposit.amount)));
      setDepositDate(deposit.receivedAt.slice(0, 10));
      setDepositMethod(deposit.method ?? 'BANK');
      setDepositReference(deposit.reference ?? '');
      setDepositNotes(deposit.notes ?? '');
      setDepositMatter(deposit.matterId ?? 'none');
    } else {
      setDepositEditingId(null);
      setDepositKind('deposit');
      setDepositAmount('');
      setDepositDate(todayIso());
      setDepositMethod('BANK');
      setDepositReference('');
      setDepositNotes('');
      setDepositMatter('none');
    }
    setDepositFormOpen(true);
  };

  const submitDeposit = async () => {
    if (depositBusy) return;
    const amount = Number(depositAmount);
    if (!Number.isFinite(amount) || amount <= 0) return toast.error('Enter an amount greater than zero.');
    if (depositKind === 'refund' && !depositNotes.trim()) return toast.error('Give a short reason for the refund.');
    setDepositBusy(true);
    try {
      if (depositEditingId) {
        const editing = data?.deposits.find((deposit) => deposit.id === depositEditingId) ?? null;
        const res = await correctClientDeposit(userId, clientId, depositEditingId, {
          ...(editing && editing.amount >= 0 ? { amount } : {}),
          receivedAt: depositDate,
          method: depositMethod,
          reference: depositReference.trim() || null,
          notes: depositNotes.trim() || null,
          matterId: depositMatter === 'none' ? null : depositMatter,
        });
        toast.success(res.changed ? 'Payment/Deposit corrected' : 'No change was needed', {
          description: res.changed ? 'The correction is in the audit trail.' : undefined,
        });
      } else {
        await createClientDeposit(userId, clientId, {
          amount,
          receivedAt: depositDate,
          method: depositMethod,
          reference: depositReference.trim() || null,
          notes: depositNotes.trim() || null,
          matterId: depositMatter === 'none' ? null : depositMatter,
          kind: depositKind,
        });
        toast.success(depositKind === 'refund' ? 'Refund recorded' : 'Payment/Deposit recorded');
      }
      setDepositFormOpen(false);
      setDepositEditingId(null);
      await load();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not save the payment/deposit.');
    } finally {
      setDepositBusy(false);
    }
  };

  const removeDeposit = async (deposit: ClientDepositRow) => {
    if (depositBusy) return;
    setDepositBusy(true);
    try {
      await deleteClientDeposit(userId, clientId, deposit.id);
      toast.success('Unapplied payment/deposit removed');
      await load();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not remove the payment/deposit.');
    } finally {
      setDepositBusy(false);
    }
  };

  const startApply = (expense: ClientExpenseRow) => {
    const options = (data?.deposits ?? []).filter(
      (deposit) =>
        deposit.amount > 0 &&
        deposit.available > 0 &&
        (!deposit.matterId || deposit.matterId === expense.matterId)
    );
    const first = options[0];
    setApplyFor(expense.id);
    setApplyDepositId(first?.id ?? '');
    setApplyAmount(first ? String(Math.min(first.available, expense.balance)) : '');
  };

  const submitApply = async (expense: ClientExpenseRow) => {
    if (applyBusy) return;
    if (!applyDepositId) return toast.error('Choose a deposit with money available.');
    const amount = Number(applyAmount);
    if (!Number.isFinite(amount) || amount <= 0) return toast.error('Enter an amount greater than zero.');
    setApplyBusy(true);
    try {
      await applyDeposit(userId, {
        depositId: applyDepositId,
        clientExpenseId: expense.id,
        amount,
      });
      toast.success('Deposit applied', { description: 'The charge balance and deposit balance both moved.' });
      setApplyFor(null);
      await load();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not apply the deposit.');
    } finally {
      setApplyBusy(false);
    }
  };

  const reverseApply = async (applicationId: string) => {
    setApplyBusy(true);
    try {
      await unapplyDeposit(userId, applicationId, 'Reversed from Billing');
      toast.success('Deposit application reversed', { description: 'The money is available on account again.' });
      await load();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not reverse the application.');
    } finally {
      setApplyBusy(false);
    }
  };

  const submitInvoice = async () => {
    if (invoiceBusy) return;
    if (!invoiceFrom || !invoiceTo) return toast.error('Pick the invoice period.');
    setInvoiceBusy(true);
    try {
      const res = await createInvoice(userId, clientId, {
        from: invoiceFrom,
        to: invoiceTo,
        matterId: invoiceMatter === 'none' ? null : invoiceMatter,
        notes: invoiceNotes.trim() || null,
      });
      toast.success(`Invoice ${res.invoice.number} issued`, {
        description: `Amount due ${formatKes(res.invoice.amountDue)}.`,
      });
      setSelectedInvoiceId(res.invoice.id);
      setInvoiceNotes('');
      await load();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not issue the invoice.');
    } finally {
      setInvoiceBusy(false);
    }
  };

  const changeInvoice = async (invoiceId: string, action: 'SEND' | 'CANCEL') => {
    if (invoiceBusy) return;
    setInvoiceBusy(true);
    try {
      await patchInvoice(userId, invoiceId, action);
      toast.success(action === 'SEND' ? 'Invoice marked sent' : 'Invoice cancelled', {
        description: action === 'CANCEL' ? 'Its charges returned to the unbilled queue.' : undefined,
      });
      await load();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not update the invoice.');
    } finally {
      setInvoiceBusy(false);
    }
  };

  const downloadReceipt = async (depositId: string) => {
    setDocBusy(true);
    try {
      await downloadDepositReceipt(userId, depositId);
      toast.success('Deposit Receipt downloaded');
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not build the receipt.');
    } finally {
      setDocBusy(false);
    }
  };

  const downloadInvoice = async (invoiceId: string) => {
    setDocBusy(true);
    try {
      await downloadInvoicePdf(userId, invoiceId);
      toast.success('Invoice PDF downloaded');
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not build the invoice.');
    } finally {
      setDocBusy(false);
    }
  };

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
    const whole = Number(hoursValue || '0');
    const mins = hoursMinutes.trim() === '' ? null : Number(hoursMinutes);
    const hours = whole + (mins === null ? 0 : mins / 60);
    if (!hoursDate) return toast.error('Pick the day you worked.');
    if (!Number.isFinite(whole) || whole < 0) return toast.error('Hours must be a number, e.g. 1.');
    if (mins !== null && (!Number.isInteger(mins) || mins < 0 || mins > 59)) {
      return toast.error('Minutes must be a whole number between 0 and 59.');
    }
    if (!Number.isFinite(hours) || hours <= 0) return toast.error('Enter the time worked, e.g. 1 hour 30 minutes.');
    if (hours > 24) return toast.error('A single time entry cannot exceed 24 hours.');

    const matterId = hoursMatterId === 'none' ? null : hoursMatterId;
    const matter = matterId ? data?.matters.find((row) => row.id === matterId) ?? null : null;
    if (matterId && !matter) {
      return toast.error('That matter is no longer available. Refresh and choose it again.');
    }
    const partOne = matter?.feeProfile?.billingBasis === 'SCHEDULE_5_PART_I';
    const scheduleFive = matter?.feeProfile?.schedule === 'Schedule 5';
    if (scheduleFive && !partOne) {
      return toast.error('This Schedule 5 matter is on the Part II assessment; log hours only after switching it to Part I.');
    }
    const selectedAgreement = partOne
      ? matter?.hourlyAgreements.find((row) => row.rates.some((rate) => rate.id === hoursRateId)) ??
        matter?.hourlyAgreements[0] ??
        null
      : null;
    if (partOne && !selectedAgreement) {
      return toast.error('This matter bills by Schedule 5 Part I but has no written agreement. Record it under Fees / Estimate first.');
    }

    setBusy(true);
    try {
      const res = await logHours(userId, clientId, {
        date: hoursDate,
        hours: whole,
        ...(mins !== null ? { minutes: mins } : {}),
        description: hoursDesc.trim() || undefined,
        matterId,
        hourlyAgreementId: selectedAgreement?.id ?? null,
        hourlyRateId: partOne ? hoursRateId || null : null,
      });
      toast.success(
        `Logged ${res.entry.hours}h for ${clientName} on ${shortDay(res.entry.date)}${matter ? ` · ${matter.reference}` : ''}.`
      );
      setHoursValue('');
      setHoursMinutes('');
      setHoursDesc('');
      setHoursRateId('');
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
    row: { id: string; date: string; description: string | null; hours?: number; minutes?: number | null; amount?: number; type?: string }
  ) => {
    const day = row.date.slice(0, 10);
    if (kind === 'time') {
      setEditHoursDate(day);
      const totalMinutes = row.minutes ?? (row.hours === undefined ? null : Math.round(row.hours * 60));
      setEditHoursValue(totalMinutes === null ? '' : String(Math.floor(totalMinutes / 60)));
      setEditHoursMinutes(totalMinutes === null ? '' : String(totalMinutes % 60));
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
      const whole = Number(editHoursValue || '0');
      const mins = editHoursMinutes.trim() === '' ? null : Number(editHoursMinutes);
      const hours = whole + (mins === null ? 0 : mins / 60);
      if (!editHoursDate) return toast.error('Pick the day you worked.');
      if (!Number.isFinite(whole) || whole < 0) return toast.error('Hours must be a whole number.');
      if (mins !== null && (!Number.isInteger(mins) || mins < 0 || mins > 59)) {
        return toast.error('Minutes must be a whole number between 0 and 59.');
      }
      if (!Number.isFinite(hours) || hours <= 0) return toast.error('Enter the time worked, e.g. 1 hour 30 minutes.');
      setBusy(true);
      try {
        const res = await editBillingEntry(userId, clientId, 'time', editing.id, {
          date: editHoursDate,
          ...(mins !== null ? { hours: whole, minutes: mins } : { hours }),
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
  const liveApplicationsFor = (expense: ClientExpenseRow) =>
    expense.depositApplications.filter((application) => !application.reversedAt);
  const availableDepositsFor = (expense: ClientExpenseRow) =>
    (data?.deposits ?? []).filter(
      (deposit) =>
        deposit.amount > 0 &&
        deposit.available > 0 &&
        (!deposit.matterId || deposit.matterId === expense.matterId)
    );

  // Version 6.45 — what the log-hours form should offer for the chosen matter.
  const hoursMatter = hoursMatterId === 'none' ? null : data?.matters.find((row) => row.id === hoursMatterId) ?? null;
  const hoursPartOne = hoursMatter?.feeProfile?.billingBasis === 'SCHEDULE_5_PART_I';
  const hoursScheduleFive = hoursMatter?.feeProfile?.schedule === 'Schedule 5';
  const dayCovers = (from: string, to: string | null, day: string) =>
    from.slice(0, 10) <= day && (!to || to.slice(0, 10) >= day);
  const hoursRateChoices = hoursPartOne && hoursMatter
    ? hoursMatter.hourlyAgreements.flatMap((agreement) =>
        agreement.rates
          .filter((rate) => dayCovers(rate.effectiveFrom, rate.effectiveTo, hoursDate))
          .map((rate) => ({ agreement, rate }))
      )
    : [];
  const hoursWorkedPreview =
    (Number(hoursValue || '0') || 0) + (hoursMinutes.trim() === '' ? 0 : (Number(hoursMinutes) || 0) / 60);
  const hoursSelectedRate = hoursRateChoices.find((row) => row.rate.id === hoursRateId)?.rate ?? hoursRateChoices[0]?.rate ?? null;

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

      {/* Version 6.43 — the four Billing document doors. The labels are fixed:
          Proposal/Forecast Sheet, Invoice, Deposit Receipt, Statement. */}
      <div className="rounded-md border bg-card p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Billing documents</h3>
            <p className="text-[11px] text-muted-foreground">
              Each button opens its own desk. A forecast is not an invoice until the charge is approved and posted.
            </p>
          </div>
          {data.unbilled.count > 0 && (
            <Badge variant="outline" className="border-amber-400 bg-amber-50 text-[10px] text-amber-900">
              {data.unbilled.count} charge{data.unbilled.count === 1 ? '' : 's'} unbilled · {formatKes(data.unbilled.amount)}
            </Badge>
          )}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Button
            size="sm"
            variant={docPanel === 'proposal' ? 'default' : 'outline'}
            className="h-9 gap-1.5 px-2 text-xs"
            onClick={() => setDocPanel((panel) => (panel === 'proposal' ? null : 'proposal'))}
          >
            <FileText className="h-3.5 w-3.5" />
            Proposal/Forecast Sheet
          </Button>
          <Button
            size="sm"
            variant={docPanel === 'invoice' ? 'default' : 'outline'}
            className="h-9 gap-1.5 px-2 text-xs"
            onClick={() => setDocPanel((panel) => (panel === 'invoice' ? null : 'invoice'))}
          >
            <Receipt className="h-3.5 w-3.5" />
            Invoice
          </Button>
          <Button
            size="sm"
            variant={docPanel === 'deposit' ? 'default' : 'outline'}
            className="h-9 gap-1.5 px-2 text-xs"
            onClick={() => setDocPanel((panel) => (panel === 'deposit' ? null : 'deposit'))}
          >
            <Wallet className="h-3.5 w-3.5" />
            Deposit Receipt
          </Button>
          <Button
            size="sm"
            variant={docPanel === 'statement' ? 'default' : 'outline'}
            className="h-9 gap-1.5 px-2 text-xs"
            onClick={() => setDocPanel((panel) => (panel === 'statement' ? null : 'statement'))}
          >
            <Download className="h-3.5 w-3.5" />
            Statement
          </Button>
        </div>
      </div>

      {/* Stage summary — forecast and incurred money is shown beside posted money,
          never mixed into the amount due. */}
      <div className="rounded-md border bg-card p-3">
        <div className="flex items-center gap-2">
          <ArrowDownToLine className="h-4 w-4 text-primary" />
          <h3 className="text-sm font-semibold">Stage summary</h3>
          <span className="rounded border bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">derived from the diary</span>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
          <div className="rounded bg-sky-50 p-2 text-sky-900">
            <p className="text-[10px] font-medium">Forecast — Scheduled</p>
            <p className="mt-0.5 font-semibold tabular-nums">{formatKes(data.draftSummary.forecast)}</p>
          </div>
          <div className="rounded bg-amber-50 p-2 text-amber-900">
            <p className="text-[10px] font-medium">Overdue Forecast</p>
            <p className="mt-0.5 font-semibold tabular-nums">{formatKes(data.draftSummary.overdueForecast)}</p>
          </div>
          <div className="rounded bg-amber-50 p-2 text-amber-900">
            <p className="text-[10px] font-medium">Incurred — Awaiting Confirmation</p>
            <p className="mt-0.5 font-semibold tabular-nums">{formatKes(data.draftSummary.awaitingConfirmation)}</p>
          </div>
          <div className="rounded bg-emerald-50 p-2 text-emerald-900">
            <p className="text-[10px] font-medium">Incurred — Ready to Approve</p>
            <p className="mt-0.5 font-semibold tabular-nums">{formatKes(data.draftSummary.readyToApprove)}</p>
          </div>
          <div className="rounded bg-violet-50 p-2 text-violet-900">
            <p className="text-[10px] font-medium">Manual Proposal</p>
            <p className="mt-0.5 font-semibold tabular-nums">{formatKes(data.draftSummary.manualProposal)}</p>
          </div>
          <div className="rounded bg-rose-50 p-2 text-rose-900">
            <p className="text-[10px] font-medium">Not Billable</p>
            <p className="mt-0.5 font-semibold tabular-nums">{formatKes(data.draftSummary.notBillable)}</p>
          </div>
          <div className="rounded bg-slate-100 p-2 text-slate-800">
            <p className="text-[10px] font-medium">Posted</p>
            <p className="mt-0.5 font-semibold tabular-nums">{formatKes(data.draftSummary.posted)}</p>
          </div>
          <div className="rounded border border-primary/30 bg-primary/5 p-2 text-primary">
            <p className="text-[10px] font-medium">Amount due</p>
            <p className="mt-0.5 font-semibold tabular-nums">{formatKes(data.totals.amountDue)}</p>
          </div>
        </div>
      </div>

      {docPanel === 'proposal' && (
        <div className="space-y-3 rounded-md border border-violet-300 bg-violet-50/60 p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-violet-950">Proposal/Forecast Sheet</h3>
              <p className="text-[11px] text-violet-900">
                <strong>Draft — not an invoice.</strong> It groups every ARO proposal by stage: forecast, incurred and awaiting confirmation, ready to approve, and posted.
              </p>
            </div>
            <Button size="sm" className="h-8 gap-1.5" disabled={docBusy} onClick={() => void downloadDocument()}>
              {docBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              Download proposal PDF
            </Button>
          </div>
          <p className="text-[11px] text-violet-900">
            Client-facing use: this sheet explains what is planned and what has been incurred. Send an Invoice only for approved, posted charges.
          </p>
        </div>
      )}

      {docPanel === 'invoice' && (
        <div className="space-y-3 rounded-md border bg-card p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">Invoice desk</h3>
              <p className="text-[11px] text-muted-foreground">
                An invoice freezes posted charges and logged hours for its period. Deposits reduce the amount due only where they were explicitly applied first.
              </p>
            </div>
            <Badge variant="outline" className="text-[10px]">
              Unbilled: {data.unbilled.count} · {formatKes(data.unbilled.amount)}
            </Badge>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="invoice-from" className="text-[10px]">Invoice from</Label>
              <Input id="invoice-from" type="date" className="h-8 text-xs" value={invoiceFrom} onChange={(event) => setInvoiceFrom(event.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="invoice-to" className="text-[10px]">to</Label>
              <Input id="invoice-to" type="date" className="h-8 text-xs" value={invoiceTo} onChange={(event) => setInvoiceTo(event.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="invoice-matter" className="text-[10px]">Matter (optional)</Label>
              <Select value={invoiceMatter} onValueChange={setInvoiceMatter}>
                <SelectTrigger id="invoice-matter" className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent className="max-h-64">
                  <SelectItem value="none">All matters</SelectItem>
                  {data.matters.map((matter) => (
                    <SelectItem key={matter.id} value={matter.id}>{matter.reference} — {matter.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="invoice-notes" className="text-[10px]">Invoice note (optional)</Label>
              <Input id="invoice-notes" className="h-8 text-xs" value={invoiceNotes} onChange={(event) => setInvoiceNotes(event.target.value)} placeholder="e.g. Professional fees and disbursements" maxLength={300} />
            </div>
          </div>
          <Button size="sm" className="h-8 gap-1.5" disabled={invoiceBusy || data.unbilled.count === 0} onClick={() => void submitInvoice()}>
            {invoiceBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Receipt className="h-3.5 w-3.5" />}
            Issue invoice from unbilled charges
          </Button>
          {data.unbilled.count === 0 && (
            <p className="text-[11px] text-muted-foreground">No unbilled posted charges yet. Approve a draft to post one.</p>
          )}

          <div className="space-y-2">
            <h4 className="text-xs font-semibold">Invoice records</h4>
            {data.invoices.length === 0 ? (
              <p className="rounded border border-dashed px-3 py-3 text-xs text-muted-foreground">No invoices have been issued for this client.</p>
            ) : (
              <ul className="max-h-64 space-y-1.5 overflow-y-auto mmg-scroll">
                {data.invoices.map((invoice) => (
                  <li key={invoice.id} className="rounded border bg-muted/20 px-2.5 py-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{invoice.number}</span>
                      <Badge variant="outline" className="text-[10px]">{invoice.status}</Badge>
                      <span className="text-muted-foreground">
                        {shortDay(invoice.from)} to {shortDay(invoice.to)}
                      </span>
                      <span className="ml-auto font-semibold tabular-nums">{formatKes(invoice.amountDue)} due</span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      Fees {formatKes(invoice.totalFees)} · costs {formatKes(invoice.totalCosts)} · deposits applied {formatKes(invoice.depositApplied)}
                      {invoice.sentAt ? ` · sent ${shortDay(invoice.sentAt)}${invoice.sentBy ? ` by ${invoice.sentBy}` : ''}` : ' · not sent yet'}
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-[11px]" disabled={docBusy} onClick={() => void downloadInvoice(invoice.id)}>
                        <Download className="h-3 w-3" /> PDF
                      </Button>
                      {invoice.status !== 'CANCELLED' && (
                        <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-[11px]" disabled={invoiceBusy} onClick={() => void changeInvoice(invoice.id, 'SEND')}>
                          <Send className="h-3 w-3" /> Mark sent
                        </Button>
                      )}
                      {invoice.status !== 'CANCELLED' && (
                        <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-[11px] text-destructive" disabled={invoiceBusy} onClick={() => void changeInvoice(invoice.id, 'CANCEL')}>
                          <Ban className="h-3 w-3" /> Cancel
                        </Button>
                      )}
                      {selectedInvoiceId === invoice.id && <span className="text-[10px] text-primary">just issued</span>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {docPanel === 'deposit' && (
        <div className="space-y-3 rounded-md border bg-card p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">Payment/Deposit desk</h3>
              <p className="text-[11px] text-muted-foreground">
                Money received but not yet applied stays available. Applying it to a posted charge is a separate, audited decision.
              </p>
            </div>
            {canManageMoney ? (
              <Button size="sm" className="h-8 gap-1.5" onClick={() => openDepositForm()}>
                <Plus className="h-3.5 w-3.5" /> Record Payment/Deposit
              </Button>
            ) : (
              <Badge variant="outline" className="text-[10px]">Read-only — Owner/Admin records money</Badge>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2 text-xs">
            <div className="rounded bg-emerald-50 p-2 text-emerald-900">
              <p className="text-[10px]">Deposits received</p>
              <p className="font-semibold tabular-nums">{formatKes(data.deposits.reduce((sum, deposit) => sum + deposit.amount, 0))}</p>
            </div>
            <div className="rounded bg-sky-50 p-2 text-sky-900">
              <p className="text-[10px]">Applied to charges</p>
              <p className="font-semibold tabular-nums">{formatKes(data.totals.depositApplied)}</p>
            </div>
            <div className="rounded bg-amber-50 p-2 text-amber-900">
              <p className="text-[10px]">Available on account</p>
              <p className="font-semibold tabular-nums">{formatKes(data.totals.depositAvailable)}</p>
            </div>
          </div>

          {depositFormOpen && (
            <div className="space-y-2 rounded-md border border-dashed bg-muted/30 p-3">
              <p className="text-xs font-semibold">{depositEditingId ? 'Correct Payment/Deposit' : depositKind === 'refund' ? 'Record refund' : 'Record Payment/Deposit'}</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {!depositEditingId && (
                  <div className="space-y-1">
                    <Label className="text-[10px]">Entry type</Label>
                    <Select value={depositKind} onValueChange={(value) => setDepositKind(value as 'deposit' | 'refund')}>
                      <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="deposit">Payment/Deposit received</SelectItem>
                        <SelectItem value="refund">Refund paid out</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <div className="space-y-1">
                  <Label className="text-[10px]">Amount (KES)</Label>
                  <Input type="number" min="0.01" step="0.01" className="h-8 text-xs" value={depositAmount} onChange={(event) => setDepositAmount(event.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px]">Received / paid date</Label>
                  <Input type="date" className="h-8 text-xs" value={depositDate} onChange={(event) => setDepositDate(event.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px]">Method</Label>
                  <Select value={depositMethod} onValueChange={setDepositMethod}>
                    <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="BANK">Bank transfer</SelectItem>
                      <SelectItem value="MPESA">M-Pesa</SelectItem>
                      <SelectItem value="CASH">Cash</SelectItem>
                      <SelectItem value="CHEQUE">Cheque</SelectItem>
                      <SelectItem value="OTHER">Other</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px]">Reference</Label>
                  <Input className="h-8 text-xs" value={depositReference} onChange={(event) => setDepositReference(event.target.value)} placeholder="Bank/M-Pesa reference" maxLength={80} />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px]">Matter (optional)</Label>
                  <Select value={depositMatter} onValueChange={setDepositMatter}>
                    <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent className="max-h-64">
                      <SelectItem value="none">Client account</SelectItem>
                      {data.matters.map((matter) => (
                        <SelectItem key={matter.id} value={matter.id}>{matter.reference} — {matter.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label className="text-[10px]">Notes {depositKind === 'refund' ? '(required for a refund)' : '(optional)'}</Label>
                  <Input className="h-8 text-xs" value={depositNotes} onChange={(event) => setDepositNotes(event.target.value)} placeholder="Reason or note for the record" maxLength={300} />
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" className="h-8 gap-1.5" disabled={depositBusy} onClick={() => void submitDeposit()}>
                  {depositBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Banknote className="h-3.5 w-3.5" />}
                  {depositEditingId ? 'Save correction' : 'Save Payment/Deposit'}
                </Button>
                <Button size="sm" variant="ghost" className="h-8" onClick={() => { setDepositFormOpen(false); setDepositEditingId(null); }}>
                  Cancel
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Corrections keep the original entry and write an audit line. A refund is a negative entry; it never edits the money already received.
              </p>
            </div>
          )}

          <div className="space-y-2">
            <h4 className="text-xs font-semibold">Payment/Deposit ledger</h4>
            {data.deposits.length === 0 ? (
              <p className="rounded border border-dashed px-3 py-3 text-xs text-muted-foreground">No payments or deposits recorded for this client.</p>
            ) : (
              <ul className="max-h-72 space-y-1.5 overflow-y-auto mmg-scroll">
                {data.deposits.map((deposit) => {
                  const liveApplications = deposit.applications.filter((application) => !application.reversedAt);
                  return (
                    <li key={deposit.id} className="rounded border bg-muted/20 px-2.5 py-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold tabular-nums">{formatKes(deposit.amount)}</span>
                        <Badge variant="outline" className="text-[10px]">{deposit.amount < 0 ? 'Refund' : 'Payment/Deposit'}</Badge>
                        <span className="text-muted-foreground">{shortDay(deposit.receivedAt)}</span>
                        {deposit.matter && <span className="text-muted-foreground">· {deposit.matter.reference}</span>}
                        <span className="ml-auto text-[11px] text-muted-foreground">
                          applied {formatKes(deposit.applied)} · available {formatKes(deposit.available)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {deposit.method ?? 'Method not recorded'}{deposit.reference ? ` · ref ${deposit.reference}` : ''}{deposit.notes ? ` · ${deposit.notes}` : ''}
                        {deposit.updatedBy ? ` · corrected by ${deposit.updatedBy}` : ''}
                      </p>
                      {liveApplications.length > 0 && (
                        <ul className="mt-1 space-y-0.5">
                          {liveApplications.map((application) => (
                            <li key={application.id} className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                              <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                              {formatKes(application.amount)} applied to {application.clientExpense?.description ?? 'a posted charge'}
                              <Button size="sm" variant="ghost" className="h-5 px-1 text-[10px] text-destructive" disabled={!canManageMoney || applyBusy} onClick={() => void reverseApply(application.id)}>
                                Unapply
                              </Button>
                            </li>
                          ))}
                        </ul>
                      )}
                      {deposit.amount > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-[11px]" disabled={docBusy} onClick={() => void downloadReceipt(deposit.id)}>
                            <Download className="h-3 w-3" /> Deposit Receipt
                          </Button>
                          {canManageMoney && (
                            <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-[11px]" onClick={() => openDepositForm(deposit)}>
                              <Pencil className="h-3 w-3" /> Correct
                            </Button>
                          )}
                          {canManageMoney && deposit.applications.length === 0 && (
                            <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-[11px] text-destructive" disabled={depositBusy} onClick={() => void removeDeposit(deposit)}>
                              <Trash2 className="h-3 w-3" /> Remove
                            </Button>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}

      {docPanel === 'statement' && (
        <div className="flex flex-wrap items-end gap-2 rounded-md border bg-card p-3">
          <div className="space-y-1">
            <Label htmlFor="statement-from" className="text-[10px]">Statement from</Label>
            <Input
              id="statement-from"
              type="date"
              className="h-8 w-36 text-xs"
              value={statementFrom}
              onChange={(event) => setStatementFrom(event.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="statement-to" className="text-[10px]">to</Label>
            <Input
              id="statement-to"
              type="date"
              className="h-8 w-36 text-xs"
              value={statementTo}
              onChange={(event) => setStatementTo(event.target.value)}
            />
          </div>
          <Button
            size="sm"
            variant="outline"
            className="h-8 gap-1.5"
            disabled={statementBusy}
            onClick={() => void downloadStatement()}
          >
            {statementBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            Download PDF statement
          </Button>
          <p className="w-full text-[11px] text-muted-foreground">
            A statement is a posted-ledger record: charges, invoices, deposits received and credits applied. Forecasts and pending drafts are excluded.
          </p>
        </div>
      )}

      {/* Version 6.42 — this client's ARO proposals, visible where the money is */}
      <DraftChargesPanel
        userId={userId}
        clientId={clientId}
        clientName={clientName}
        onChanged={() => void load()}
      />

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
            <Label htmlFor="hours-matter">Matter</Label>
            <select
              id="hours-matter"
              value={hoursMatterId}
              onChange={(e) => {
                setHoursMatterId(e.target.value);
                setHoursRateId('');
              }}
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
            >
              <option value="none">Client-level (no matter)</option>
              {data.matters.map((matter) => (
                <option key={matter.id} value={matter.id}>
                  {matter.reference} — {matter.name}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="hours-value">Hours</Label>
            <Input id="hours-value" type="number" min="0" max="24" step="1" inputMode="numeric" placeholder="1" value={hoursValue} onChange={(e) => setHoursValue(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="hours-minutes">Minutes</Label>
            <Input id="hours-minutes" type="number" min="0" max="59" step="1" inputMode="numeric" placeholder="30" value={hoursMinutes} onChange={(e) => setHoursMinutes(e.target.value)} />
          </div>
        </div>

        {hoursPartOne && (
          <div className="space-y-1.5 rounded-md border border-indigo-200 bg-indigo-50 p-2.5 text-xs text-indigo-950">
            <p className="font-semibold">Schedule 5 Part I — written hourly agreement</p>
            {hoursRateChoices.length === 0 ? (
              <p>
                No rate in an active written agreement covers this day. Record the agreement in Fees / Estimate, or pick
                the day the rate applies from.
              </p>
            ) : (
              <>
                <Label htmlFor="hours-rate">Rate of the day</Label>
                <select
                  id="hours-rate"
                  value={hoursRateId}
                  onChange={(e) => setHoursRateId(e.target.value)}
                  className="flex h-9 w-full rounded-md border border-indigo-300 bg-white px-3 py-1 text-sm text-slate-900"
                >
                  <option value="">Best applicable rate</option>
                  {hoursRateChoices.map(({ agreement, rate }) => (
                    <option key={rate.id} value={rate.id}>
                      {rate.label} · {formatKes(rate.hourlyRate)}/h · {agreement.agreementReference}
                      {rate.userId ? ` · ${rate.userId}` : ''}
                    </option>
                  ))}
                </select>
                {hoursSelectedRate && (
                  <p className="tabular-nums">
                    {hoursWorkedPreview.toFixed(2)}h × {formatKes(hoursSelectedRate.hourlyRate)} ={' '}
                    <strong>{formatKes(hoursWorkedPreview * hoursSelectedRate.hourlyRate)}</strong>
                    {' '}· worked time kept as {Math.round(hoursWorkedPreview * 60)} minutes.
                  </p>
                )}
              </>
            )}
          </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="hours-desc">What was done (optional)</Label>
          <Input id="hours-desc" value={hoursDesc} onChange={(e) => setHoursDesc(e.target.value)} placeholder="e.g. Drafted the defence submissions" maxLength={300} />
        </div>
        <Button size="sm" className="gap-2" onClick={() => void submitHours()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
          Log hours
        </Button>
        {hoursMatter && !hoursPartOne && (
          <p className={`text-[11px] ${hoursScheduleFive ? 'rounded-md border border-rose-200 bg-rose-50 p-2 text-rose-900' : 'text-muted-foreground'}`}>
            {hoursScheduleFive
              ? 'This Schedule 5 matter is on the Part II assessment. Part I and Part II are alternatives, so hours cannot be added to the assessed figures. Switch the matter to Part I in Fees / Estimate to log time.'
              : <>This matter does not bill by Schedule 5 Part I, so the hour is priced at the client rate in force and kept against {hoursMatter.reference}. Its ARO estimate is a separate proposal.</>}
          </p>
        )}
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
                    <div className="grid grid-cols-3 gap-2">
                      <div className="space-y-1">
                        <Label htmlFor="edit-hours-date">Day worked</Label>
                        <Input id="edit-hours-date" type="date" value={editHoursDate} onChange={(ev) => setEditHoursDate(ev.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="edit-hours-value">Hours</Label>
                        <Input id="edit-hours-value" type="number" min="0" max="24" step="1" inputMode="numeric" value={editHoursValue} onChange={(ev) => setEditHoursValue(ev.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="edit-hours-minutes">Minutes</Label>
                        <Input id="edit-hours-minutes" type="number" min="0" max="59" step="1" inputMode="numeric" value={editHoursMinutes} onChange={(ev) => setEditHoursMinutes(ev.target.value)} />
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
                        {e.minutes ? <span className="text-muted-foreground"> ({e.minutes} min)</span> : null}
                        {e.description ? <span className="text-muted-foreground"> — {e.description}</span> : null}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {shortDay(e.date)} · {e.loggedBy}
                        {e.rateAtEntry ? <> · {formatKes(e.hours * e.rateAtEntry)} at {formatKes(e.rateAtEntry)}/hr</> : ' · no rate that day'}
                      </p>
                      {(e.matter || e.hourlyAgreement) && (
                        <p className="text-[11px] text-muted-foreground">
                          {e.matter ? <>Matter {e.matter.reference}</> : null}
                          {e.hourlyAgreement ? <>{e.matter ? ' · ' : ''}Part I agreement {e.hourlyAgreement.agreementReference}</> : null}
                          {e.hourlyRate ? <> · {e.hourlyRate.label}</> : null}
                        </p>
                      )}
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
        <h3 className="text-sm font-semibold">Posted charges ({data.expenses.length})</h3>
        <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
          <div className="rounded bg-muted p-2">
            <p className="text-[10px] text-muted-foreground">Posted gross</p>
            <p className="font-semibold tabular-nums">{formatKes(data.postedCharges.amount)}</p>
          </div>
          <div className="rounded bg-muted p-2">
            <p className="text-[10px] text-muted-foreground">Deposit applied</p>
            <p className="font-semibold tabular-nums">{formatKes(data.totals.depositApplied)}</p>
          </div>
          <div className="rounded bg-muted p-2">
            <p className="text-[10px] text-muted-foreground">Charge balance</p>
            <p className="font-semibold tabular-nums">{formatKes(data.postedCharges.balance)}</p>
          </div>
          <div className="rounded bg-amber-50 p-2 text-amber-900">
            <p className="text-[10px]">Unbilled queue</p>
            <p className="font-semibold tabular-nums">{formatKes(data.unbilled.amount)}</p>
          </div>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Only approved, posted charges appear here. Apply a Payment/Deposit explicitly to a charge; the money is not applied automatically.
        </p>
        {data.expenses.length === 0 ? (
          <p className="rounded-md border border-dashed px-3 py-3 text-xs text-muted-foreground">No posted charges yet for this client.</p>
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
                  <div key={e.id} id={`billing-row-expense-${e.id}`} tabIndex={-1} className="space-y-1.5 px-3 py-2 focus:outline-none">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm">
                          <Badge variant="outline" className="mr-1.5 text-[10px] font-normal">
                            {BILLING_EXPENSE_TYPES.find((t) => t.value === e.type)?.label ?? e.type.replace(/_/g, ' ')}
                          </Badge>
                          {e.description ?? ''}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {formatKes(e.amount)} · {shortDay(e.date)} · added by {e.addedBy}
                          {e.matter ? ` · ${e.matter.reference}` : ''}
                          {e.invoiceNumber ? ` · invoice ${e.invoiceNumber}` : ' · unbilled'}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          Deposit applied {formatKes(e.depositApplied)} · balance {formatKes(e.balance)}
                        </p>
                      </div>
                      <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground" aria-label="Edit this cost" onClick={() => startEdit('expense', e)}>
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive" aria-label="Remove this cost" onClick={() => void removeRow('expense', e.id)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                    {liveApplicationsFor(e).map((application) => (
                      <p key={application.id} className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                        {formatKes(application.amount)} from a Payment/Deposit applied {shortDay(application.appliedAt)}
                        <Button size="sm" variant="ghost" className="h-5 px-1 text-[10px] text-destructive" disabled={!canManageMoney || applyBusy} onClick={() => void reverseApply(application.id)}>
                          Unapply
                        </Button>
                      </p>
                    ))}
                    {canManageMoney && e.balance > 0 && availableDepositsFor(e).length > 0 && (
                      applyFor === e.id ? (
                        <div className="space-y-1.5 rounded-md border border-dashed bg-muted/30 p-2">
                          <div className="grid gap-1.5 sm:grid-cols-2">
                            <div className="space-y-1">
                              <Label className="text-[10px]">Payment/Deposit to apply</Label>
                              <Select
                                value={applyDepositId}
                                onValueChange={(value) => {
                                  setApplyDepositId(value);
                                  const chosen = availableDepositsFor(e).find((deposit) => deposit.id === value);
                                  setApplyAmount(chosen ? String(Math.min(chosen.available, e.balance)) : '');
                                }}
                              >
                                <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Choose a deposit" /></SelectTrigger>
                                <SelectContent className="max-h-64">
                                  {availableDepositsFor(e).map((deposit) => (
                                    <SelectItem key={deposit.id} value={deposit.id}>
                                      {shortDay(deposit.receivedAt)} · {formatKes(deposit.available)} available
                                      {deposit.reference ? ` · ${deposit.reference}` : ''}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="space-y-1">
                              <Label className="text-[10px]">Amount to apply (KES)</Label>
                              <Input type="number" min="0.01" step="0.01" className="h-8 text-xs" value={applyAmount} onChange={(event) => setApplyAmount(event.target.value)} />
                            </div>
                          </div>
                          <p className="text-[11px] text-muted-foreground">
                            Suggested: {formatKes(Math.min(availableDepositsFor(e)[0]?.available ?? 0, e.balance))}. You choose the amount before it is applied.
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            <Button size="sm" className="h-7 gap-1 px-2 text-[11px]" disabled={applyBusy} onClick={() => void submitApply(e)}>
                              {applyBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <CheckCircle2 className="h-3 w-3" />}
                              Apply deposit
                            </Button>
                            <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px]" onClick={() => setApplyFor(null)}>
                              Cancel
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-[11px]" onClick={() => startApply(e)}>
                          <Wallet className="h-3 w-3" /> Apply Payment/Deposit
                        </Button>
                      )
                    )}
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
  userRole,
  open,
  onOpenChange,
}: {
  userId: string;
  clientId: string;
  clientName: string;
  userRole?: number;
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

        {open && <ClientBillingBody userId={userId} clientId={clientId} clientName={clientName} userRole={userRole} />}
      </SheetContent>
    </Sheet>
  );
}
