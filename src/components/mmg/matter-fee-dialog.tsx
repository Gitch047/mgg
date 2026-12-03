'use client';

// Version 6.40 — the matter-level ARO-guided fee estimator.
// Plain rule: billing proposes, a human decides. This dialog only saves an
// estimate and its human edits. It never posts a client charge; each line is
// sent into the existing approval gate as a pending DraftCharge.
import { useCallback, useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { BookOpen, Calculator, Coins, Info, Loader2, Plus, Send, Trash2, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import {
  addMatterCostLine,
  deleteMatterCostLine,
  fetchMatterFees,
  generateMatterEstimate,
  MmgApiError,
  patchMatterCostLine,
  saveMatterFeeProfile,
  sendMatterCostLineDraft,
} from '@/lib/mmg-api';
import type { MatterCostLineRow, MatterFeesData } from '@/lib/mmg-types';

const TRANSACTION_TYPES = [
  'GENERAL', 'HIGH_COURT', 'SUBORDINATE', 'LAND_SALE', 'MORTGAGE', 'LEASE', 'DEBT', 'COMPANY', 'AUCTION', 'ELECTION', 'CONSTITUTIONAL',
];
const COURT_LEVELS = ['HIGH_COURT', 'SUBORDINATE', 'REGISTRY', 'OTHER'];
const SIDES = ['ANY', 'PLAINTIFF', 'DEFENDANT', 'VENDOR', 'PURCHASER', 'GRANTOR', 'GRANTEE'];
const LINE_KINDS = ['INSTRUCTION', 'GETTING_UP', 'ATTENDANCE', 'MENTION', 'DRAWING', 'FILING', 'DISBURSEMENT', 'VAT', 'OTHER'];
const EXPENSE_TYPES = ['COURT_FILING', 'LAND_REGISTRY', 'ADMINISTRATIVE', 'TRAVEL', 'OTHER'];

// The menu follows the way fee work is usually described in an office. These
// are MGG's own labels; selecting one only fills opening matter details. It
// never copies figures or writes a charge.
const FEE_MENUS = [
  { key: 'HC', group: 'Most used', label: 'High Court suits', hint: 'Schedule 6', schedule: 'Schedule 6', transactionType: 'HIGH_COURT', courtLevel: 'HIGH_COURT', side: 'ANY', basis: 'VALUE', amountField: 'subjectValue', amountLabel: 'Subject value of the claim (KES)', example: 'e.g. 450000' },
  { key: 'SUB', group: 'Most used', label: 'Subordinate Court suits', hint: 'Schedule 7', schedule: 'Schedule 7', transactionType: 'SUBORDINATE', courtLevel: 'SUBORDINATE', side: 'ANY', basis: 'VALUE', amountField: 'subjectValue', amountLabel: 'Subject value of the claim (KES)', example: 'e.g. 300000' },
  { key: 'LAND', group: 'Most used', label: 'Sale & purchase of land', hint: 'Schedule 1 · first scale', schedule: 'Schedule 1', transactionType: 'LAND_SALE', courtLevel: 'OTHER', side: 'ANY', basis: 'VALUE', amountField: 'subjectValue', amountLabel: 'Consideration or value (KES)', example: 'e.g. 8500000' },
  { key: 'SECURITY', group: 'Other schedules', label: 'Mortgages & charges', hint: 'Schedule 1 · second scale', schedule: 'Schedule 1', transactionType: 'MORTGAGE', courtLevel: 'OTHER', side: 'GRANTEE', basis: 'SECURITY', amountField: 'securedAmount', amountLabel: 'Secured amount (KES)', example: 'e.g. 6000000' },
  { key: 'LEASE', group: 'Other schedules', label: 'Leases & tenancies', hint: 'Schedule 2', schedule: 'Schedule 2', transactionType: 'LEASE', courtLevel: 'OTHER', side: 'ANY', basis: 'RENT', amountField: 'annualRent', amountLabel: 'Annual rent (KES)', example: 'e.g. 900000' },
  { key: 'COMPANY', group: 'Other schedules', label: 'Company incorporation', hint: 'Schedule 3', schedule: 'Schedule 3', transactionType: 'COMPANY', courtLevel: 'OTHER', side: 'ANY', basis: 'FIXED', amountField: 'agreedFee', amountLabel: 'Agreed fee (KES, optional)', example: 'Enter only if one was agreed' },
  { key: 'DEBT', group: 'Other schedules', label: 'Debt collection', hint: 'Schedule 5', schedule: 'Schedule 5', transactionType: 'DEBT', courtLevel: 'OTHER', side: 'ANY', basis: 'DEBT', amountField: 'debtAmount', amountLabel: 'Debt amount (KES)', example: 'e.g. 750000' },
  { key: 'SPECIAL', group: 'Other schedules', label: 'Election & constitutional work', hint: 'Schedule 6 or 7', schedule: 'Schedule 6', transactionType: 'ELECTION', courtLevel: 'HIGH_COURT', side: 'ANY', basis: 'FIXED', amountField: 'courtName', amountLabel: 'Court name', example: 'High Court at Nairobi' },
] as const;

const HEADINGS: Record<string, string> = {
  GENERAL: 'General matter', HIGH_COURT: 'High Court suit', SUBORDINATE: 'Subordinate Court suit',
  LAND_SALE: 'Land sale or purchase', MORTGAGE: 'Mortgage or charge', LEASE: 'Lease or tenancy',
  DEBT: 'Debt collection', COMPANY: 'Company work', AUCTION: 'Auction', ELECTION: 'Election petition',
  CONSTITUTIONAL: 'Constitutional application', HIGH_COURT_: 'High Court', SUBORDINATE_: 'Subordinate Court',
  REGISTRY: 'Registry', OTHER: 'Other / not court-specific', ANY: 'Any side', PLAINTIFF: 'Plaintiff',
  DEFENDANT: 'Defendant', VENDOR: 'Vendor', PURCHASER: 'Purchaser', GRANTOR: 'Grantor', GRANTEE: 'Grantee',
};

function friendlyChoice(value: string): string {
  return HEADINGS[value] ?? value.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
}

function menuKeyFor(profile: { schedule?: string | null; transactionType?: string | null } | null | undefined): string {
  if (!profile) return '';
  const hit = FEE_MENUS.find((menu) => menu.schedule === profile.schedule && menu.transactionType === profile.transactionType);
  if (hit) return hit.key;
  if (profile.transactionType === 'CONSTITUTIONAL') return 'SPECIAL';
  return '';
}

function money(value: number): string {
  return `KES ${Number(value || 0).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function num(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function str(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

function statusClass(status: string): string {
  if (status === 'APPROVED') return 'border-emerald-300 bg-emerald-100 text-emerald-800';
  if (status === 'REJECTED') return 'border-slate-300 bg-slate-200 text-slate-700';
  if (status === 'PENDING') return 'border-blue-300 bg-blue-100 text-blue-800';
  return 'border-amber-300 bg-amber-100 text-amber-800';
}

function detailError(err: unknown, fallback: string): string {
  return err instanceof MmgApiError ? err.errorText : err instanceof Error ? err.message : fallback;
}

function CostLineRow({
  userId,
  matterId,
  line,
  canEdit,
  onRefresh,
}: {
  userId: string;
  matterId: string;
  line: MatterCostLineRow;
  canEdit: boolean;
  onRefresh: () => Promise<void>;
}) {
  const [amount, setAmount] = useState(str(line.amount));
  const [quantity, setQuantity] = useState(str(line.quantity));
  const [unitAmount, setUnitAmount] = useState(str(line.unitAmount));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const editable = canEdit && line.status !== 'APPROVED';
  const changed =
    num(amount) !== line.amount || num(quantity) !== line.quantity || num(unitAmount) !== line.unitAmount;

  const save = async () => {
    if (!changed) return;
    if (!reason.trim()) {
      toast.error('Give a short reason for changing this figure.');
      return;
    }
    setBusy(true);
    try {
      await patchMatterCostLine(userId, matterId, line.id, {
        amount: num(amount) ?? 0,
        quantity: num(quantity) ?? 1,
        unitAmount: num(unitAmount) ?? 0,
        reason: reason.trim(),
      });
      setReason('');
      toast.success('Figure updated', { description: 'The original rule figure is still shown on this line.' });
      await onRefresh();
    } catch (err) {
      toast.error(detailError(err, 'Could not update this figure.'));
    } finally {
      setBusy(false);
    }
  };

  const sendDraft = async () => {
    setBusy(true);
    try {
      await sendMatterCostLineDraft(userId, matterId, line.id);
      toast.success('Sent for approval', { description: 'Nothing is charged until a manager, owner or admin approves it.' });
      await onRefresh();
    } catch (err) {
      toast.error(detailError(err, 'Could not send this line for approval.'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Remove "${line.label}" from this estimate?`)) return;
    setBusy(true);
    try {
      await deleteMatterCostLine(userId, matterId, line.id);
      toast.success('Provisional line removed.');
      await onRefresh();
    } catch (err) {
      toast.error(detailError(err, 'Could not remove this line.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="rounded-lg border bg-card p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{line.label}</p>
          <p className="text-[11px] text-muted-foreground">
            {line.citation ?? 'No rule citation'} · {line.kind.toLowerCase().replace(/_/g, ' ')}
            {line.source === 'MANUAL' ? ' · added by hand' : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {line.humanAdjusted && (
            <Badge variant="outline" className="border-amber-300 bg-amber-100 text-[10px] text-amber-800">
              Human adjusted
            </Badge>
          )}
          <Badge variant="outline" className={`text-[10px] ${statusClass(line.status)}`}>
            {line.status.toLowerCase()}
          </Badge>
        </div>
      </div>

      <p className="mt-2 text-xs text-muted-foreground">
        Rule figure <span className="font-medium tabular-nums text-foreground">{money(line.calculatedAmount)}</span>
        {' → '}current <span className="font-medium tabular-nums text-foreground">{money(line.amount)}</span>
      </p>
      {line.humanAdjusted && line.adjustedBy && (
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          Changed by {line.adjustedBy}
          {line.adjustedAt ? ` on ${new Date(line.adjustedAt).toLocaleString()}` : ''}
          {line.adjustmentReason ? ` · ${line.adjustmentReason}` : ''}
        </p>
      )}
      {line.notes && <p className="mt-0.5 text-[11px] text-muted-foreground">{line.notes}</p>}

      {editable && (
        <div className="mt-3 grid gap-2 sm:grid-cols-[90px_120px_130px_1fr]">
          <div className="space-y-1">
            <Label className="text-[10px]" htmlFor={`qty-${line.id}`}>Quantity</Label>
            <Input id={`qty-${line.id}`} type="number" step="0.01" value={quantity} onChange={(e) => setQuantity(e.target.value)} className="h-8 text-xs" />
          </div>
          <div className="space-y-1">
            <Label className="text-[10px]" htmlFor={`unit-${line.id}`}>Unit amount</Label>
            <Input id={`unit-${line.id}`} type="number" step="0.01" value={unitAmount} onChange={(e) => setUnitAmount(e.target.value)} className="h-8 text-xs" />
          </div>
          <div className="space-y-1">
            <Label className="text-[10px]" htmlFor={`amount-${line.id}`}>Final amount</Label>
            <Input id={`amount-${line.id}`} type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="h-8 text-xs" />
          </div>
          <div className="space-y-1">
            <Label className="text-[10px]" htmlFor={`reason-${line.id}`}>Reason when changed</Label>
            <Input id={`reason-${line.id}`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why the figure changed" className="h-8 text-xs" disabled={!changed} />
          </div>
        </div>
      )}

      {editable && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" className="h-8" disabled={busy || !changed} onClick={() => void save()}>Save figure</Button>
          {line.status === 'PROVISIONAL' && !line.draftCharge && (
            <Button size="sm" variant="outline" className="h-8 gap-1" disabled={busy} onClick={() => void sendDraft()}>
              <Send className="h-3.5 w-3.5" /> Send for approval
            </Button>
          )}
          {line.status !== 'APPROVED' && (
            <Button size="sm" variant="ghost" className="h-8 gap-1 text-muted-foreground hover:text-destructive" disabled={busy} onClick={() => void remove()}>
              <Trash2 className="h-3.5 w-3.5" /> Remove
            </Button>
          )}
        </div>
      )}
      {!canEdit && <p className="mt-2 text-[11px] text-muted-foreground">You can view these figures. Fee editing needs matter-team permission.</p>}
    </li>
  );
}

export function MatterFeeDialog({
  userId,
  matterId,
  matterName,
  matterReference,
  open,
  onOpenChange,
  onChanged,
}: {
  userId: string;
  matterId: string;
  matterName: string;
  matterReference: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged?: () => void;
}) {
  const [data, setData] = useState<MatterFeesData | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [selectedMenu, setSelectedMenu] = useState('');
  const [defended, setDefended] = useState(true);
  const [vatApplicable, setVatApplicable] = useState(false);
  const [manual, setManual] = useState({ label: '', kind: 'OTHER', expenseType: 'OTHER', quantity: '1', unitAmount: '0', reason: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchMatterFees(userId, matterId);
      setData(res);
      const p = res.profile;
      setForm({
        ruleSetId: str(p?.ruleSetId),
        schedule: str(p?.schedule),
        transactionType: str(p?.transactionType) || 'GENERAL',
        courtLevel: str(p?.courtLevel),
        courtName: str(p?.courtName),
        side: str(p?.side) || 'ANY',
        basis: str(p?.basis),
        subjectValue: str(p?.subjectValue),
        annualRent: str(p?.annualRent),
        debtAmount: str(p?.debtAmount),
        securedAmount: str(p?.securedAmount),
        termYears: str(p?.termYears),
        agreedFee: str(p?.agreedFee),
        expectedAttendances: str(p?.expectedAttendances ?? 0),
        expectedMentions: str(p?.expectedMentions ?? 0),
        expectedHearings: str(p?.expectedHearings ?? 0),
        assumptions: str(p?.assumptions),
        notes: str(p?.notes),
      });
      setSelectedMenu(menuKeyFor(p));
      setDefended(p?.defended ?? true);
      setVatApplicable(p?.vatApplicable ?? false);
    } catch (err) {
      toast.error(detailError(err, 'Could not load this matter’s fee estimate.'));
    } finally {
      setLoading(false);
    }
  }, [userId, matterId]);

  useEffect(() => {
    if (!open) return;
    // Mount-style fetch: only when the dialog opens for this matter.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [open, load]);

  const refresh = async () => {
    await load();
    onChanged?.();
  };

  const setField = (key: string, value: string) => setForm((current) => ({ ...current, [key]: value }));

  const chooseMenu = (menu: typeof FEE_MENUS[number]) => {
    setSelectedMenu(menu.key);
    setForm((current) => ({
      ...current,
      schedule: menu.schedule,
      transactionType: menu.transactionType,
      courtLevel: menu.courtLevel,
      side: menu.side,
      basis: menu.basis,
    }));
  };

  const saveProfile = async () => {
    setBusy(true);
    try {
      await saveMatterFeeProfile(userId, matterId, {
        ...form,
        subjectValue: num(form.subjectValue),
        annualRent: num(form.annualRent),
        debtAmount: num(form.debtAmount),
        securedAmount: num(form.securedAmount),
        termYears: num(form.termYears),
        agreedFee: num(form.agreedFee),
        expectedAttendances: num(form.expectedAttendances) ?? 0,
        expectedMentions: num(form.expectedMentions) ?? 0,
        expectedHearings: num(form.expectedHearings) ?? 0,
        defended,
        vatApplicable,
      });
      toast.success('Opening matter details saved.');
      await refresh();
    } catch (err) {
      toast.error(detailError(err, 'Could not save these details.'));
    } finally {
      setBusy(false);
    }
  };

  const generate = async () => {
    setBusy(true);
    try {
      const res = await generateMatterEstimate(userId, matterId);
      setData(res);
      toast.success('Provisional estimate refreshed', {
        description: 'Every line stays editable. Send a line for approval when the figure is agreed.',
      });
      onChanged?.();
    } catch (err) {
      toast.error(detailError(err, 'Could not generate the estimate.'));
    } finally {
      setBusy(false);
    }
  };

  const addManual = async () => {
    if (!manual.label.trim()) {
      toast.error('Give this cost line a label.');
      return;
    }
    setBusy(true);
    try {
      await addMatterCostLine(userId, matterId, {
        label: manual.label.trim(),
        kind: manual.kind,
        quantity: num(manual.quantity) ?? 1,
        unitAmount: num(manual.unitAmount) ?? 0,
        expenseType: manual.expenseType,
        reason: manual.reason.trim() || 'Added by hand',
      });
      setManual({ label: '', kind: 'OTHER', expenseType: 'OTHER', quantity: '1', unitAmount: '0', reason: '' });
      toast.success('Manual cost line added.');
      await refresh();
    } catch (err) {
      toast.error(detailError(err, 'Could not add this cost line.'));
    } finally {
      setBusy(false);
    }
  };

  const canEdit = data?.canEdit ?? false;
  const selectedMenuDetails = FEE_MENUS.find((menu) => menu.key === selectedMenu);
  // The server resolves the active rule set too, so the header names the same
  // cited Order the estimate actually used before any choice is saved.
  const activeRuleSet = data?.ruleSet
    ?? data?.profile?.ruleSet
    ?? data?.ruleSets.find((r) => r.id === form.ruleSetId)
    ?? null;
  const ruleSetName = activeRuleSet
    ? `${activeRuleSet.name} v${activeRuleSet.version}`
    : 'No rule set selected';
  const ruleSetSource = activeRuleSet?.source ?? 'No ARO source recorded for this rule set.';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-5xl" onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            <Calculator className="h-5 w-5 text-primary" />
            Fees / Estimate — {matterReference}
          </DialogTitle>
          <DialogDescription>
            {matterName}. A provisional estimate from the details entered at the start of the matter. Nothing here is a
            final charge until a manager, owner or admin approves it in Billing.
          </DialogDescription>
        </DialogHeader>

        {loading || !data ? (
          <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading the matter estimate…
          </div>
        ) : (
          <div className="space-y-4">
            {(data.warnings?.length ?? 0) > 0 && (
              <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                <p className="font-semibold">Check these before quoting a figure</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {data.warnings?.map((warning) => <li key={warning}>{warning}</li>)}
                </ul>
              </div>
            )}

            {/* Version 6.44 — the diary is an input to the estimate, not a
                separate world. Show the dates that will be folded in. */}
            {data.events && data.events.used > 0 && (
              <div className="rounded-md border border-sky-200 bg-sky-50 p-3 text-xs text-sky-950">
                <p className="font-semibold">Diary dates included</p>
                <p className="mt-0.5">
                  {data.events.used} ACTUAL date{data.events.used === 1 ? '' : 's'} on this matter
                  {data.events.attendance > 0 ? ` · ${data.events.attendance} attendance` : ''}
                  {data.events.mention > 0 ? ` · ${data.events.mention} mention` : ''}
                  {data.events.filing > 0 ? ` · ${data.events.filing} filing` : ''}.
                  {' '}Refresh the estimate to fold them into the ARO quantities.
                </p>
              </div>
            )}

            {/* Version 6.43 — the estimate is not the only money on a matter.
                The diary's ARO forecasts, posted charges and money held are
                shown here as a read-only cross-check; Billing stays the desk
                where a person corrects, applies or refunds. */}
            {data.billing && (
              <Card className="border-emerald-200 bg-emerald-50/50">
                <CardContent className="space-y-2 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Coins className="h-4 w-4 text-emerald-700" />
                    <h3 className="text-sm font-semibold text-emerald-950">Forecast, posted and client money</h3>
                    <Badge variant="outline" className="border-emerald-300 bg-white text-[10px] text-emerald-900">
                      Read-only here
                    </Badge>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                    <div className="rounded bg-white/70 p-2 text-sky-900">
                      <p className="text-[10px] font-medium">Forecast — scheduled</p>
                      <p className="mt-0.5 font-semibold tabular-nums">{money(data.billing.forecast)}</p>
                    </div>
                    <div className="rounded bg-white/70 p-2 text-amber-900">
                      <p className="text-[10px] font-medium">Overdue forecast</p>
                      <p className="mt-0.5 font-semibold tabular-nums">{money(data.billing.overdueForecast)}</p>
                    </div>
                    <div className="rounded bg-white/70 p-2 text-amber-900">
                      <p className="text-[10px] font-medium">Incurred — awaiting confirmation</p>
                      <p className="mt-0.5 font-semibold tabular-nums">{money(data.billing.awaitingConfirmation)}</p>
                    </div>
                    <div className="rounded bg-white/70 p-2 text-emerald-900">
                      <p className="text-[10px] font-medium">Incurred — ready to approve</p>
                      <p className="mt-0.5 font-semibold tabular-nums">{money(data.billing.readyToApprove)}</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                    <div className="rounded bg-white/70 p-2">
                      <p className="text-[10px] font-medium text-muted-foreground">Posted charges</p>
                      <p className="mt-0.5 font-semibold tabular-nums">{money(data.billing.posted)}</p>
                    </div>
                    <div className="rounded bg-white/70 p-2">
                      <p className="text-[10px] font-medium text-muted-foreground">Unbilled posted</p>
                      <p className="mt-0.5 font-semibold tabular-nums">{money(data.billing.unbilled)}</p>
                    </div>
                    <div className="rounded bg-white/70 p-2">
                      <p className="text-[10px] font-medium text-muted-foreground">Amount due after deposits</p>
                      <p className="mt-0.5 font-semibold tabular-nums">{money(data.billing.amountDue)}</p>
                    </div>
                    <div className="rounded bg-white/70 p-2">
                      <p className="text-[10px] font-medium text-muted-foreground">Invoices</p>
                      <p className="mt-0.5 font-semibold tabular-nums">{data.billing.invoiceCount}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 rounded bg-white/70 px-2 py-1.5 text-[11px] text-emerald-950">
                    <span className="flex items-center gap-1">
                      <Wallet className="h-3.5 w-3.5" />
                      On this matter: <strong>{money(data.billing.depositsOnMatter)}</strong>
                    </span>
                    <span>
                      Client on account: <strong>{money(data.billing.depositsOnAccount)}</strong>
                    </span>
                    <span className="text-emerald-800">
                      Deposits are applied explicitly in Billing; nothing is netted automatically.
                    </span>
                  </div>
                </CardContent>
              </Card>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-accent/40 p-3">
              <div>
                <p className="text-xs text-muted-foreground">Rule set</p>
                <p className="text-sm font-medium">{ruleSetName}</p>
                <p className="text-[11px] text-muted-foreground">
                  {activeRuleSet?.verified === true ? 'Marked verified' : 'Not marked verified — figures are a working estimate'}
                </p>
                <p className="mt-1 max-w-3xl text-[11px] text-muted-foreground">
                  ARO source: {ruleSetSource}
                </p>
              </div>
              <div className="text-right">
                <p className="text-xs text-muted-foreground">Current matter estimate</p>
                <p className="text-lg font-semibold tabular-nums">{money(data.totals.total)}</p>
                <p className="text-[11px] text-muted-foreground">
                  fees {money(data.totals.professional)} · disbursements {money(data.totals.disbursements)} · VAT {money(data.totals.vat)}
                </p>
              </div>
            </div>

            <Card className="border-slate-200">
              <CardContent className="space-y-4 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold">Opening matter details</h3>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Four short steps. Nothing here is saved or charged until you press the buttons at the end.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {canEdit && (
                      <Button size="sm" variant="outline" className="h-8" onClick={() => void saveProfile()} disabled={busy}>
                        Save details
                      </Button>
                    )}
                    {canEdit && data.profile && (
                      <Button size="sm" className="h-8" onClick={() => void generate()} disabled={busy}>
                        Refresh estimate
                      </Button>
                    )}
                  </div>
                </div>

                <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">Step 1</p>
                    <h4 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900"><BookOpen className="h-4 w-4 text-slate-600" /> Choose a fee menu</h4>
                    <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                      Pick the work this matter is about. We fill the schedule, matter type, court level and our side for you.
                      You can still change each field underneath. No figure is copied from another calculator.
                    </p>
                  </div>
                  {(['Most used', 'Other schedules'] as const).map((group) => (
                    <div key={group} className="space-y-1.5">
                      <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">{group}</p>
                      <div className="flex flex-wrap gap-2">
                        {FEE_MENUS.filter((menu) => menu.group === group).map((menu) => {
                          const chosen = selectedMenu === menu.key;
                          return (
                            <button
                              key={menu.key}
                              type="button"
                              disabled={!canEdit}
                              onClick={() => chooseMenu(menu)}
                              className={`rounded-lg border px-3 py-2 text-left transition disabled:cursor-not-allowed disabled:opacity-60 ${chosen ? 'border-slate-900 bg-slate-900 text-white shadow-sm' : 'border-slate-300 bg-white text-slate-700 hover:border-slate-500'}`}
                            >
                              <span className="block text-xs font-semibold">{menu.label}</span>
                              <span className={`block text-[10px] ${chosen ? 'text-slate-200' : 'text-slate-500'}`}>{menu.hint}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  {selectedMenu && FEE_MENUS.find((menu) => menu.key === selectedMenu) && (
                    <div className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 p-2.5 text-xs text-sky-900">
                      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <p>
                        <span className="font-semibold">{FEE_MENUS.find((menu) => menu.key === selectedMenu)!.label}</span> selected.
                        Enter the <span className="font-semibold">{FEE_MENUS.find((menu) => menu.key === selectedMenu)!.amountLabel.toLowerCase()}</span> in Step 3.
                        Press Save details, then Refresh estimate to see the provisional lines.
                      </p>
                    </div>
                  )}
                </div>

                <div className="space-y-2 border-t border-slate-200 pt-3">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">Step 2</p>
                    <h4 className="text-sm font-semibold text-slate-900">Version and filters</h4>
                    <p className="text-xs text-slate-600">These decide which rule library and which bands may run.</p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <div className="space-y-1">
                      <Label htmlFor="fee-ruleset">Rule set</Label>
                      <select
                        id="fee-ruleset"
                        value={form.ruleSetId ?? ''}
                        onChange={(e) => setField('ruleSetId', e.target.value)}
                        disabled={!canEdit}
                        className="flex h-9 w-full rounded-md border border-slate-300 bg-white px-3 py-1 text-sm text-slate-900"
                      >
                        <option value="">Use first active rule set</option>
                        {data.ruleSets.map((set) => (
                          <option key={set.id} value={set.id}>{set.name} v{set.version}{set.verified ? ' (verified)' : ' (unverified)'}</option>
                        ))}
                      </select>
                      <p className="text-[11px] text-slate-500">Keep the old version if this matter started under it.</p>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="fee-schedule">Schedule</Label>
                      <Input id="fee-schedule" value={form.schedule ?? ''} onChange={(e) => setField('schedule', e.target.value)} disabled={!canEdit} className="h-9" placeholder="Schedule 6" />
                      <p className="text-[11px] text-slate-500">The citation shown on each generated line.</p>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="fee-transactionType">Matter type</Label>
                      <select id="fee-transactionType" value={form.transactionType ?? 'GENERAL'} onChange={(e) => setField('transactionType', e.target.value)} disabled={!canEdit} className="flex h-9 w-full rounded-md border border-slate-300 bg-white px-3 py-1 text-sm text-slate-900">
                        {TRANSACTION_TYPES.map((value) => <option key={value} value={value}>{friendlyChoice(value)}</option>)}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="fee-courtLevel">Court level</Label>
                      <select id="fee-courtLevel" value={form.courtLevel ?? ''} onChange={(e) => setField('courtLevel', e.target.value)} disabled={!canEdit} className="flex h-9 w-full rounded-md border border-slate-300 bg-white px-3 py-1 text-sm text-slate-900">
                        <option value="">Not stated</option>
                        {COURT_LEVELS.map((value) => <option key={value} value={value}>{friendlyChoice(value)}</option>)}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="fee-courtName">Court name</Label>
                      <Input id="fee-courtName" value={form.courtName ?? ''} onChange={(e) => setField('courtName', e.target.value)} disabled={!canEdit} className="h-9" placeholder="e.g. High Court at Nairobi" />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="fee-side">Our side</Label>
                      <select id="fee-side" value={form.side ?? 'ANY'} onChange={(e) => setField('side', e.target.value)} disabled={!canEdit} className="flex h-9 w-full rounded-md border border-slate-300 bg-white px-3 py-1 text-sm text-slate-900">
                        {SIDES.map((value) => <option key={value} value={value}>{friendlyChoice(value)}</option>)}
                      </select>
                    </div>
                  </div>
                </div>

                <div className="space-y-2 border-t border-slate-200 pt-3">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">Step 3</p>
                    <h4 className="text-sm font-semibold text-slate-900">Amounts and expected work</h4>
                    <p className="text-xs text-slate-600">
                      Fill only the amounts this matter uses. The field for your chosen menu is highlighted. Leave the rest blank.
                    </p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {([
                      ['subjectValue', 'Subject value of the claim (KES)', 'Value shown in the pleading, judgment or settlement.'],
                      ['annualRent', 'Annual rent (KES)', 'One year’s rent for a lease or tenancy.'],
                      ['debtAmount', 'Debt amount (KES)', 'The debt being collected, before interest.'],
                      ['securedAmount', 'Secured amount (KES)', 'The amount secured by the mortgage or charge.'],
                      ['termYears', 'Term in years', 'Only if the term affects the calculation.'],
                      ['agreedFee', 'Agreed fee (KES, optional)', 'Overrides an instruction fee where an agreed fee applies.'],
                      ['expectedAttendances', 'Expected attendances', 'Count of hearing attendances you expect.'],
                      ['expectedMentions', 'Expected mentions', 'Count of mentions you expect.'],
                      ['expectedHearings', 'Expected hearings', 'Count of hearing days you expect.'],
                    ] as const).map(([key, label, hint]) => {
                      const highlighted = selectedMenuDetails?.amountField === key;
                      const numeric = key.includes('Value') || key.includes('Amount') || key.includes('Rent') || key.includes('Years') || key.includes('Fee') || key.startsWith('expected');
                      return (
                        <div className="space-y-1" key={key}>
                          <Label htmlFor={`fee-${key}`} className={highlighted ? 'font-semibold text-sky-900' : ''}>{label}</Label>
                          <Input
                            id={`fee-${key}`}
                            value={form[key] ?? ''}
                            onChange={(e) => setField(key, e.target.value)}
                            disabled={!canEdit}
                            type={numeric ? 'number' : 'text'}
                            step={numeric ? '0.01' : undefined}
                            placeholder={highlighted ? selectedMenuDetails?.example : undefined}
                            className={`h-9 ${highlighted ? 'border-sky-500 bg-sky-50 ring-1 ring-sky-200' : ''}`}
                          />
                          <p className={`text-[11px] ${highlighted ? 'text-sky-800' : 'text-slate-500'}`}>{hint}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2 border-t border-slate-200 pt-3">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">Step 4</p>
                    <h4 className="text-sm font-semibold text-slate-900">Confirm and calculate</h4>
                    <p className="text-xs text-slate-600">The defended tick decides which instruction band runs. VAT is never assumed.</p>
                  </div>
                  <div className="flex flex-wrap gap-x-5 gap-y-2">
                    <label className="flex items-center gap-2 text-sm text-slate-800">
                      <input type="checkbox" checked={defended} disabled={!canEdit} onChange={(e) => setDefended(e.target.checked)} /> Defended matter — a denial of liability was filed
                    </label>
                    <label className="flex items-center gap-2 text-sm text-slate-800">
                      <input type="checkbox" checked={vatApplicable} disabled={!canEdit} onChange={(e) => setVatApplicable(e.target.checked)} /> VAT applicable
                    </label>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="fee-assumptions">Assumptions</Label>
                      <Textarea id="fee-assumptions" value={form.assumptions ?? ''} onChange={(e) => setField('assumptions', e.target.value)} disabled={!canEdit} rows={2} placeholder="What you included and what you left out" />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="fee-notes">Notes</Label>
                      <Textarea id="fee-notes" value={form.notes ?? ''} onChange={(e) => setField('notes', e.target.value)} disabled={!canEdit} rows={2} placeholder="Anything the person checking the bill should know" />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {canEdit && (
                      <Button size="sm" variant="outline" className="h-8" onClick={() => void saveProfile()} disabled={busy}>
                        Save details
                      </Button>
                    )}
                    {canEdit && data.profile && (
                      <Button size="sm" className="h-8" onClick={() => void generate()} disabled={busy}>
                        Refresh estimate
                      </Button>
                    )}
                    {!data.profile && canEdit && (
                      <p className="text-[11px] text-muted-foreground">Save the opening details first, then generate the first provisional estimate.</p>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="space-y-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">Running cost lines</h3>
                  <Badge variant="secondary">{data.lines.length} lines</Badge>
                </div>
                {data.lines.length === 0 ? (
                  <p className="rounded-md border border-dashed px-3 py-4 text-xs text-muted-foreground">
                    No cost lines yet. Save the matter details and generate a provisional estimate, or add a line by hand below.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {data.lines.map((line) => (
                      <CostLineRow key={line.id} userId={userId} matterId={matterId} line={line} canEdit={canEdit} onRefresh={refresh} />
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            {canEdit && (
              <Card>
                <CardContent className="space-y-3 p-4">
                  <h3 className="flex items-center gap-2 text-sm font-semibold"><Plus className="h-4 w-4 text-primary" /> Add a cost line by hand</h3>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor="manual-label">Label</Label>
                      <Input id="manual-label" value={manual.label} onChange={(e) => setManual({ ...manual, label: e.target.value })} placeholder="e.g. Registry search" />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="manual-kind">Type</Label>
                      <select id="manual-kind" value={manual.kind} onChange={(e) => setManual({ ...manual, kind: e.target.value })} className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm">
                        {LINE_KINDS.map((value) => <option key={value} value={value}>{value.replace(/_/g, ' ')}</option>)}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="manual-expense">Expense bucket</Label>
                      <select id="manual-expense" value={manual.expenseType} onChange={(e) => setManual({ ...manual, expenseType: e.target.value })} className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm">
                        {EXPENSE_TYPES.map((value) => <option key={value} value={value}>{value.replace(/_/g, ' ')}</option>)}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="manual-qty">Quantity</Label>
                      <Input id="manual-qty" type="number" step="0.01" value={manual.quantity} onChange={(e) => setManual({ ...manual, quantity: e.target.value })} />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="manual-unit">Unit amount (KES)</Label>
                      <Input id="manual-unit" type="number" step="0.01" value={manual.unitAmount} onChange={(e) => setManual({ ...manual, unitAmount: e.target.value })} />
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor="manual-reason">Why this line</Label>
                      <Input id="manual-reason" value={manual.reason} onChange={(e) => setManual({ ...manual, reason: e.target.value })} placeholder="Short reason" />
                    </div>
                  </div>
                  <Button size="sm" className="h-8 gap-1" disabled={busy} onClick={() => void addManual()}>
                    <Plus className="h-3.5 w-3.5" /> Add line
                  </Button>
                </CardContent>
              </Card>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
