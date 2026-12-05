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
import { BookOpen, Calculator, CheckCircle2, Coins, FileSignature, Info, Loader2, Plus, Send, Trash2, TriangleAlert, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import {
  addMatterCostLine,
  deactivateMatterHourlyAgreement,
  deleteMatterCostLine,
  fetchMatterFees,
  generateMatterEstimate,
  MmgApiError,
  patchMatterCostLine,
  saveMatterFeeProfile,
  saveMatterHourlyAgreement,
  sendMatterCostLineDraft,
} from '@/lib/mmg-api';
import type { MatterCostLineRow, MatterFeesData, PartIiWorksheetRow } from '@/lib/mmg-types';
import { PARAGRAPH_49A, SECTION_45_1_C } from '@/lib/aro-statute';

const TRANSACTION_TYPES = [
  'GENERAL', 'HIGH_COURT', 'SUBORDINATE', 'LAND_SALE', 'MORTGAGE', 'LEASE', 'DEBT', 'COMPANY', 'AUCTION', 'ELECTION', 'CONSTITUTIONAL', 'CRIMINAL',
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
  { key: 'CRIMINAL', group: 'Criminal', label: 'Criminal defence', hint: 'Schedule 5 · Part II', schedule: 'Schedule 5', transactionType: 'CRIMINAL', courtLevel: '', side: 'ANY', basis: 'FIXED', amountField: '', amountLabel: 'Part II instruction fee (assessed below)', example: 'Milimani Law Courts' },
  { key: 'DEBT', group: 'Criminal', label: 'Debt collection', hint: 'Schedule 5 · Part II item 7', schedule: 'Schedule 5', transactionType: 'DEBT', courtLevel: 'OTHER', side: 'ANY', basis: 'DEBT', amountField: 'debtAmount', amountLabel: 'Debt amount (KES)', example: 'e.g. 750000' },
  { key: 'SECURITY', group: 'Other schedules', label: 'Mortgages & charges', hint: 'Schedule 1 · second scale', schedule: 'Schedule 1', transactionType: 'MORTGAGE', courtLevel: 'OTHER', side: 'GRANTEE', basis: 'SECURITY', amountField: 'securedAmount', amountLabel: 'Secured amount (KES)', example: 'e.g. 6000000' },
  { key: 'LEASE', group: 'Other schedules', label: 'Leases & tenancies', hint: 'Schedule 2', schedule: 'Schedule 2', transactionType: 'LEASE', courtLevel: 'OTHER', side: 'ANY', basis: 'RENT', amountField: 'annualRent', amountLabel: 'Annual rent (KES)', example: 'e.g. 900000' },
  { key: 'COMPANY', group: 'Other schedules', label: 'Company incorporation', hint: 'Schedule 3', schedule: 'Schedule 3', transactionType: 'COMPANY', courtLevel: 'OTHER', side: 'ANY', basis: 'FIXED', amountField: 'agreedFee', amountLabel: 'Agreed fee (KES, optional)', example: 'Enter only if one was agreed' },
  { key: 'SPECIAL', group: 'Other schedules', label: 'Election & constitutional work', hint: 'Schedule 6 or 7', schedule: 'Schedule 6', transactionType: 'ELECTION', courtLevel: 'HIGH_COURT', side: 'ANY', basis: 'FIXED', amountField: 'courtName', amountLabel: 'Court name', example: 'High Court at Nairobi' },
] as const;
const MENU_GROUPS = ['Most used', 'Criminal', 'Other schedules'] as const;

const HEADINGS: Record<string, string> = {
  GENERAL: 'General matter', HIGH_COURT: 'High Court suit', SUBORDINATE: 'Subordinate Court suit',
  LAND_SALE: 'Land sale or purchase', MORTGAGE: 'Mortgage or charge', LEASE: 'Lease or tenancy',
  DEBT: 'Debt collection', COMPANY: 'Company work', AUCTION: 'Auction', ELECTION: 'Election petition',
  CONSTITUTIONAL: 'Constitutional application', CRIMINAL: 'Criminal defence', HIGH_COURT_: 'High Court', SUBORDINATE_: 'Subordinate Court',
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

// Schedule 5 Part II, item 1: the statutory factors the authorised person
// weighs. They are recorded in words; the system never turns them into a
// figure on its own.
const PART_II_FACTORS = [
  ['careLabour', 'Care and labour', 'The time, skill and effort the work actually took.'],
  ['papers', 'Papers', 'The number and length of the papers drawn, perused or copied.'],
  ['importance', 'Nature and importance', 'What the matter meant to the client and to the administration of justice.'],
  ['value', 'Amount or value', 'The value of what was at stake, not merely the sum claimed.'],
  ['partyInterests', 'Party interests', 'The interests of the parties and the result secured.'],
  ['complexity', 'Complexity', 'The difficulty of the law and facts, including novel points.'],
  ['otherCircumstances', 'Other circumstances', 'Anything else the Order requires to be weighed.'],
] as const;

// Every separately chargeable Schedule 5 Part II item, with its exact figure.
const PART_II_QUANTITIES = [
  ['drawing', 'Drawings', 'KES 250 each'],
  ['engrossing', 'Engrossments', 'KES 50 each'],
  ['fairCopying', 'Fair copies', 'KES 30 each'],
  ['perusing', 'Perusals', 'KES 70 each'],
  ['attendanceQuarterHours', 'Attendance — 15 minutes or part', 'KES 1,000 each'],
  ['telephoneQuarterHours', 'Routine phone calls — 15 minutes or part', 'KES 150 each'],
  ['timeQuarterHours', 'Time engaged — 15 minutes or part, in lieu of an item', 'KES 7,000 each'],
  ['letters', 'Letters written', 'KES 300 each'],
  ['letterFolios', 'Letter folios', 'KES 200 each'],
  ['receivingLetters', 'Letters received and perused', 'KES 150 each'],
  ['receivingLetterFolios', 'Received letter folios', 'KES 70 each'],
  ['formalOpinion', 'Formal written opinions (statutory minimum)', 'not less than KES 35,000 each'],
  ['journeyDays', 'Journey from home — full days of 7 hours or more', 'KES 15,000 each'],
  ['journeyHours', 'Journey from home — hours (under 7 hours)', 'KES 2,500 each'],
] as const;

function emptyWorksheet(): PartIiWorksheetRow {
  return {
    careLabour: '',
    papers: '',
    importance: '',
    value: '',
    partyInterests: '',
    complexity: '',
    otherCircumstances: '',
    instructionFee: null,
    quantities: {
      drawing: 0,
      engrossing: 0,
      fairCopying: 0,
      perusing: 0,
      attendanceQuarterHours: 0,
      telephoneQuarterHours: 0,
      timeQuarterHours: 0,
      letters: 0,
      letterFolios: 0,
      receivingLetters: 0,
      receivingLetterFolios: 0,
      formalOpinion: null,
      journeyDays: 0,
      journeyHours: 0,
    },
  };
}

const BILLING_BASIS_PART_I = 'SCHEDULE_5_PART_I';
const BILLING_BASIS_PART_II = 'SCHEDULE_5_PART_II';

function yesNo(value: boolean): string {
  return value ? 'Yes' : 'No';
}

function StatuteQuote({
  citation,
  text,
}: {
  citation: string;
  text: string;
}) {
  return (
    <blockquote className="mt-1 rounded-r border-l-2 border-indigo-400 bg-white/70 px-2 py-1 text-[11px] text-slate-700">
      <span className="block not-italic font-semibold text-slate-800">{citation}</span>
      <span className="italic">“{text}”</span>
    </blockquote>
  );
}

function CompletenessPanel({ data }: { data: MatterFeesData }) {
  const completeness = data.completeness;
  if (!completeness) return null;
  const complete = completeness.state === 'COMPLETE';
  const missingProfile = completeness.state === 'MISSING';
  return (
    <div
      className={`rounded-md border p-3 text-xs ${
        complete
          ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
          : missingProfile
            ? 'border-rose-300 bg-rose-50 text-rose-950'
            : 'border-amber-300 bg-amber-50 text-amber-950'
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        {complete ? <CheckCircle2 className="h-4 w-4" /> : <TriangleAlert className="h-4 w-4" />}
        <p className="font-semibold">
          {complete
            ? 'Opening fee profile is complete'
            : missingProfile
              ? 'No opening fee profile'
              : 'Opening fee profile needs configuration'}
        </p>
        <Badge variant="outline" className="bg-white/70 text-[10px]">
          {completeness.state.replace(/_/g, ' ').toLowerCase()}
        </Badge>
      </div>
      <p className="mt-1">
        Schedule: <strong>{completeness.schedule ?? 'not set'}</strong> · Matter type:{' '}
        <strong>{completeness.transactionType ?? 'not set'}</strong>
        {completeness.billingBasis ? (
          <> · Basis: <strong>{completeness.billingBasis === BILLING_BASIS_PART_I ? 'Part I (hourly)' : 'Part II (assessment)'}</strong></>
        ) : null}
      </p>
      {!complete && completeness.missing.length > 0 && (
        <ul className="mt-1 list-disc space-y-0.5 pl-4">
          {completeness.missing.map((item) => <li key={item}>{item}</li>)}
        </ul>
      )}
      {completeness.criminal && (
        <div className="mt-1 font-medium">
          <p>Criminal costs are governed by paragraph 49A and taxed under Schedule 5, whatever the court level.</p>
          <StatuteQuote citation={PARAGRAPH_49A.citation} text={PARAGRAPH_49A.text} />
          <p className="mt-1">
            Part II is the default assessment; a written and signed Part I agreement may replace it.
          </p>
        </div>
      )}
    </div>
  );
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
  const [hearingConfirmed, setHearingConfirmed] = useState(false);
  const [vatApplicable, setVatApplicable] = useState(false);
  const [manual, setManual] = useState({ label: '', kind: 'OTHER', expenseType: 'OTHER', quantity: '1', unitAmount: '0', reason: '' });
  // Version 6.45 — Schedule 5 Part II worksheet, the paragraph 22 election and
  // the written Part I agreement form all live beside the profile form.
  const [partIi, setPartIi] = useState<PartIiWorksheetRow>(emptyWorksheet);
  const [electionInWriting, setElectionInWriting] = useState(false);
  const [electionReference, setElectionReference] = useState('');
  const [agreement, setAgreement] = useState({
    agreementReference: '',
    writtenAgreement: false,
    signedByName: '',
    signedAt: '',
    effectiveFrom: new Date().toISOString().slice(0, 10),
    effectiveTo: '',
    notes: '',
  });
  const [agreementRates, setAgreementRates] = useState([
    { label: '', hourlyRate: '', effectiveFrom: new Date().toISOString().slice(0, 10), effectiveTo: '' },
  ]);
  const [agreementBusy, setAgreementBusy] = useState(false);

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
        billingBasis: str(p?.billingBasis),
        assumptions: str(p?.assumptions),
        notes: str(p?.notes),
      });
      setSelectedMenu(menuKeyFor(p));
      setDefended(p?.defended ?? true);
      setHearingConfirmed(p?.hearingConfirmed ?? false);
      setVatApplicable(p?.vatApplicable ?? false);
      setPartIi(res.partIiWorksheet ?? emptyWorksheet());
      setElectionInWriting(p?.electionInWriting ?? false);
      setElectionReference(str(p?.electionReference));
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
      // Criminal work defaults to the Part II alternative assessment. Debt
      // collection is the inclusive item 7 scale, so it carries no election.
      billingBasis:
        menu.schedule === 'Schedule 5' && menu.transactionType !== 'DEBT'
          ? current.billingBasis || BILLING_BASIS_PART_II
          : '',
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
        // Version 6.45 — the Part II worksheet and the paragraph 22 election
        // are part of the same profile, so they save in the same request.
        partIiWorksheet: partIi,
        electionInWriting,
        electionReference: electionReference.trim() || null,
        defended,
        hearingConfirmed,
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

  // Version 6.45 — a Part I rate is only lawful on a written agreement that the
  // client signed. The server enforces that; the form mirrors the sequence so
  // the person recording it sees what is still missing.
  const saveAgreement = async () => {
    const rates = agreementRates
      .filter((rate) => rate.label.trim() && (num(rate.hourlyRate) ?? 0) > 0)
      .map((rate) => ({
        label: rate.label.trim(),
        hourlyRate: num(rate.hourlyRate) ?? 0,
        effectiveFrom: rate.effectiveFrom,
        effectiveTo: rate.effectiveTo || null,
      }));
    if (!agreement.agreementReference.trim()) {
      toast.error('Record the written agreement reference.');
      return;
    }
    if (rates.length === 0) {
      toast.error('Add at least one hourly rate.');
      return;
    }
    setAgreementBusy(true);
    try {
      await saveMatterHourlyAgreement(userId, matterId, {
        agreementReference: agreement.agreementReference.trim(),
        writtenAgreement: agreement.writtenAgreement,
        signedByName: agreement.signedByName.trim() || null,
        signedAt: agreement.signedAt || null,
        effectiveFrom: agreement.effectiveFrom,
        effectiveTo: agreement.effectiveTo || null,
        notes: agreement.notes.trim() || null,
        active: true,
        rates,
      });
      setAgreement({
        agreementReference: '',
        writtenAgreement: false,
        signedByName: '',
        signedAt: '',
        effectiveFrom: new Date().toISOString().slice(0, 10),
        effectiveTo: '',
        notes: '',
      });
      setAgreementRates([{ label: '', hourlyRate: '', effectiveFrom: new Date().toISOString().slice(0, 10), effectiveTo: '' }]);
      toast.success('Written hourly agreement recorded.');
      await refresh();
    } catch (err) {
      toast.error(detailError(err, 'Could not record this hourly agreement.'));
    } finally {
      setAgreementBusy(false);
    }
  };

  const deactivateAgreement = async (agreementId: string, reference: string) => {
    if (!window.confirm(`Deactivate the hourly agreement ${reference}? Existing time entries keep the rate they were logged at.`)) return;
    setAgreementBusy(true);
    try {
      await deactivateMatterHourlyAgreement(userId, matterId, agreementId);
      toast.success('Hourly agreement deactivated.');
      await refresh();
    } catch (err) {
      toast.error(detailError(err, 'Could not deactivate this agreement.'));
    } finally {
      setAgreementBusy(false);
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
  // Version 6.45 — Schedule 5 splits into the written hourly alternative
  // (Part I) and the assessed alternative (Part II). Debt collection is the
  // inclusive item 7 scale and is not an election, so it shows neither panel.
  const scheduleFive = form.schedule === 'Schedule 5';
  const debtCollection = form.transactionType === 'DEBT';
  const scheduleFiveElection = scheduleFive && !debtCollection;
  const criminalMatter = form.transactionType === 'CRIMINAL';
  const partTwo = scheduleFiveElection && form.billingBasis !== BILLING_BASIS_PART_I;
  const partOne = scheduleFiveElection && form.billingBasis === BILLING_BASIS_PART_I;

  const setFactor = (key: typeof PART_II_FACTORS[number][0], value: string) =>
    setPartIi((current) => ({ ...current, [key]: value }));

  const setQuantity = (key: keyof PartIiWorksheetRow['quantities'], value: string, optional = false) =>
    setPartIi((current) => ({
      ...current,
      quantities: {
        ...current.quantities,
        [key]: optional ? (value.trim() === '' ? null : num(value)) : num(value) ?? 0,
      },
    }));

  // The separately chargeable Schedule 5 items, using the exact statutory
  // figures. This is a preview of the items only; the instruction fee above is
  // a human assessment and is shown separately.
  const partTwoItemsTotal =
    partIi.quantities.drawing * 250 +
    partIi.quantities.engrossing * 50 +
    partIi.quantities.fairCopying * 30 +
    partIi.quantities.perusing * 70 +
    partIi.quantities.attendanceQuarterHours * 1000 +
    partIi.quantities.telephoneQuarterHours * 150 +
    partIi.quantities.timeQuarterHours * 7000 +
    partIi.quantities.letters * 300 +
    partIi.quantities.letterFolios * 200 +
    partIi.quantities.receivingLetters * 150 +
    partIi.quantities.receivingLetterFolios * 70 +
    (partIi.quantities.formalOpinion ?? 0) +
    partIi.quantities.journeyDays * 15000 +
    partIi.quantities.journeyHours * 2500;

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

            <CompletenessPanel data={data} />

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
                  {MENU_GROUPS.map((group) => (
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
                      ['expectedAttendances', 'Expected attendances', 'Count of hearing attendances you expect (the larger of this and expected hearings is used).'],
                      ['expectedMentions', 'Expected mentions', 'Count of mentions you expect.'],
                      ['expectedHearings', 'Expected hearings', 'Count of hearing days you expect; also drives the attendance quantity.'],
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
                      <input type="checkbox" checked={hearingConfirmed} disabled={!canEdit} onChange={(e) => setHearingConfirmed(e.target.checked)} /> Hearing confirmed — the matter is set down, so the getting-up fee is earned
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

            {/* Version 6.45 — Schedule 5 has two lawful bases for the same
                work: the written hourly agreement (Part I) or the assessed
                Part II scale. They are alternatives, never additive. */}
            {scheduleFiveElection && (
              <Card className="border-indigo-200 bg-indigo-50/30">
                <CardContent className="space-y-4 p-4">
                  <div>
                    <h3 className="flex items-center gap-2 text-sm font-semibold text-indigo-950">
                      <FileSignature className="h-4 w-4" /> Schedule 5 — choose one basis
                    </h3>
                    <p className="mt-0.5 text-xs text-indigo-900">
                      Part I (hourly under a written agreement) and Part II (assessment by an authorised person) are
                      alternative bases for the same work. The system keeps both visible for comparison but bills only one.
                    </p>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() => setField('billingBasis', BILLING_BASIS_PART_II)}
                      className={`rounded-lg border p-3 text-left disabled:cursor-not-allowed disabled:opacity-60 ${
                        form.billingBasis === BILLING_BASIS_PART_II
                          ? 'border-indigo-700 bg-white ring-1 ring-indigo-300'
                          : 'border-slate-300 bg-white/70'
                      }`}
                    >
                      <span className="block text-xs font-semibold">Part II — alternative assessment</span>
                      <span className="mt-0.5 block text-[11px] text-muted-foreground">
                        An authorised person assesses a fair and reasonable instruction fee on the statutory factors;
                        separately chargeable items are added at their exact figures.
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() => setField('billingBasis', BILLING_BASIS_PART_I)}
                      className={`rounded-lg border p-3 text-left disabled:cursor-not-allowed disabled:opacity-60 ${
                        form.billingBasis === BILLING_BASIS_PART_I
                          ? 'border-indigo-700 bg-white ring-1 ring-indigo-300'
                          : 'border-slate-300 bg-white/70'
                      }`}
                    >
                      <span className="block text-xs font-semibold">Part I — written hourly agreement</span>
                      <span className="mt-0.5 block text-[11px] text-muted-foreground">
                        {criminalMatter
                          ? 'Requires the client’s written and signed agreement under section 45(1)(c) of the Advocates Act.'
                          : 'Requires a written agreement signed by the client, with its rates and effective dates.'}
                      </span>
                    </button>
                  </div>

                  {canEdit && (
                    <Button size="sm" variant="outline" className="h-8" onClick={() => void saveProfile()} disabled={busy}>
                      Save billing basis
                    </Button>
                  )}

                  {partTwo && (
                    <div className="space-y-4 rounded-xl border border-indigo-200 bg-white p-3">
                      <div>
                        <h4 className="text-sm font-semibold">Part II worksheet — the statutory factors</h4>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          Record what the authorised person weighed. The system never turns these words into the
                          instruction fee; that figure must be entered by the person assessing it.
                        </p>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        {PART_II_FACTORS.map(([key, label, hint]) => (
                          <div className="space-y-1" key={key}>
                            <Label htmlFor={`factor-${key}`}>{label}</Label>
                            <Textarea
                              id={`factor-${key}`}
                              value={partIi[key]}
                              onChange={(e) => setFactor(key, e.target.value)}
                              disabled={!canEdit}
                              rows={2}
                              placeholder={hint}
                            />
                          </div>
                        ))}
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label htmlFor="part2-instruction">Instruction fee assessed by an authorised person (KES)</Label>
                          <Input
                            id="part2-instruction"
                            type="number"
                            min="0"
                            step="0.01"
                            value={partIi.instructionFee === null ? '' : String(partIi.instructionFee)}
                            onChange={(e) => setPartIi((current) => ({ ...current, instructionFee: num(e.target.value) }))}
                            disabled={!canEdit}
                            placeholder="Enter the authorised figure — never generated"
                          />
                          <p className="text-[11px] text-muted-foreground">
                            Part II, item 1. This is a human assessment, not a band lookup.
                          </p>
                        </div>
                        <div className="rounded-md border border-indigo-200 bg-indigo-50 p-2 text-xs text-indigo-950">
                          <p className="font-medium">Separately chargeable items</p>
                          <p className="mt-1 tabular-nums">{money(partTwoItemsTotal)}</p>
                          <p className="mt-0.5 text-[11px]">
                            Exact figures only: drawings 250 · engrossing 50 · fair copies 30 · perusal 70 · attendance
                            1,000 per 15 min · calls 150 · time 7,000 per 15 min · letters 300 / folio 200 · received
                            150 / folio 70 · formal opinion minimum 35,000 · journey 15,000 per day or 2,500 per hour.
                          </p>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <h5 className="text-xs font-semibold">Separately chargeable quantities</h5>
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                          {PART_II_QUANTITIES.map(([key, label, figure]) => {
                            const raw = partIi.quantities[key];
                            return (
                              <div className="space-y-1" key={key}>
                                <Label htmlFor={`qty2-${key}`} className="text-[11px]">{label}</Label>
                                <Input
                                  id={`qty2-${key}`}
                                  type="number"
                                  min="0"
                                  step={key === 'formalOpinion' || key === 'journeyHours' ? '0.01' : '1'}
                                  value={raw === null ? '' : String(raw)}
                                  onChange={(e) => setQuantity(key, e.target.value, key === 'formalOpinion')}
                                  disabled={!canEdit}
                                  className="h-8 text-xs"
                                />
                                <p className="text-[10px] text-muted-foreground">{figure}</p>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {canEdit && (
                        <Button size="sm" className="h-8" onClick={() => void saveProfile()} disabled={busy}>
                          Save Part II worksheet
                        </Button>
                      )}
                    </div>
                  )}

                  {partOne && (
                    <div className="space-y-4 rounded-xl border border-indigo-200 bg-white p-3">
                      <div>
                        <h4 className="text-sm font-semibold">Part I — written hourly agreement</h4>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {criminalMatter
                            ? 'Section 45(1)(c) of the Advocates Act requires a written agreement signed by the client for criminal work. Record the document, its rates and the day each rate applies from.'
                            : 'Part I applies only under a written agreement signed by the client. Record the document, its rates and the day each rate applies from.'}
                        </p>
                        {criminalMatter && (
                          <StatuteQuote citation={SECTION_45_1_C.citation} text={SECTION_45_1_C.text} />
                        )}
                      </div>

                      {(data.hourlyAgreements?.length ?? 0) === 0 ? (
                        <p className="rounded-md border border-dashed px-3 py-3 text-xs text-muted-foreground">
                          No hourly agreement recorded yet. Until one is written and signed, this matter cannot be
                          billed by time.
                        </p>
                      ) : (
                        <ul className="space-y-2">
                          {data.hourlyAgreements.map((row) => (
                            <li key={row.id} className="rounded-md border bg-slate-50 p-2.5 text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <p className="font-semibold">{row.agreementReference}</p>
                                  <p className="text-[11px] text-muted-foreground">
                                    {row.effectiveFrom.slice(0, 10)}
                                    {row.effectiveTo ? ` → ${row.effectiveTo.slice(0, 10)}` : ' onwards'} ·{' '}
                                    written {yesNo(row.writtenAgreement).toLowerCase()} · signed{' '}
                                    {row.signedByName ?? 'not recorded'}
                                    {row.signedAt ? ` on ${row.signedAt.slice(0, 10)}` : ''}
                                  </p>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <Badge variant="outline" className={row.active ? 'border-emerald-300 bg-emerald-50' : 'border-slate-300 bg-slate-100'}>
                                    {row.active ? 'active' : 'inactive'}
                                  </Badge>
                                  {canEdit && row.active && (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="h-7 text-muted-foreground hover:text-destructive"
                                      disabled={agreementBusy}
                                      onClick={() => void deactivateAgreement(row.id, row.agreementReference)}
                                    >
                                      Deactivate
                                    </Button>
                                  )}
                                </div>
                              </div>
                              <ul className="mt-1.5 flex flex-wrap gap-1.5">
                                {row.rates.map((rate) => (
                                  <li key={rate.id} className="rounded bg-white px-2 py-1 tabular-nums">
                                    {rate.label} · {money(rate.hourlyRate)}/h
                                    <span className="text-muted-foreground">
                                      {' '}from {rate.effectiveFrom.slice(0, 10)}
                                      {rate.effectiveTo ? ` to ${rate.effectiveTo.slice(0, 10)}` : ''}
                                      {rate.user ? ` · ${rate.user.name}` : ''}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </li>
                          ))}
                        </ul>
                      )}

                      {canEdit && (
                        <div className="space-y-3 rounded-md border border-slate-200 p-2.5">
                          <p className="text-xs font-semibold">Record a written agreement</p>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div className="space-y-1">
                              <Label htmlFor="agr-ref">Agreement reference</Label>
                              <Input
                                id="agr-ref"
                                value={agreement.agreementReference}
                                onChange={(e) => setAgreement({ ...agreement, agreementReference: e.target.value })}
                                placeholder="e.g. Client agreement dated 4 Dec 2026"
                              />
                            </div>
                            <div className="space-y-1">
                              <Label htmlFor="agr-signed">Signed by (client or authorised agent)</Label>
                              <Input
                                id="agr-signed"
                                value={agreement.signedByName}
                                onChange={(e) => setAgreement({ ...agreement, signedByName: e.target.value })}
                                placeholder="Full name"
                              />
                            </div>
                            <div className="space-y-1">
                              <Label htmlFor="agr-effective">Effective from</Label>
                              <Input
                                id="agr-effective"
                                type="date"
                                value={agreement.effectiveFrom}
                                onChange={(e) => setAgreement({ ...agreement, effectiveFrom: e.target.value })}
                              />
                            </div>
                            <div className="space-y-1">
                              <Label htmlFor="agr-signedat">Client signed on</Label>
                              <Input
                                id="agr-signedat"
                                type="date"
                                value={agreement.signedAt}
                                onChange={(e) => setAgreement({ ...agreement, signedAt: e.target.value })}
                              />
                            </div>
                          </div>
                          <label className="flex items-center gap-2 text-xs text-slate-800">
                            <input
                              type="checkbox"
                              checked={agreement.writtenAgreement}
                              onChange={(e) => setAgreement({ ...agreement, writtenAgreement: e.target.checked })}
                            />
                            The agreement is in writing and signed by the client
                          </label>

                          <div className="space-y-2">
                            <p className="text-xs font-semibold">Rates</p>
                            {agreementRates.map((rate, index) => (
                              <div className="grid gap-2 sm:grid-cols-[1fr_120px_150px_150px_auto]" key={index}>
                                <Input
                                  value={rate.label}
                                  onChange={(e) => setAgreementRates((current) => current.map((row, i) => i === index ? { ...row, label: e.target.value } : row))}
                                  placeholder={index === 0 ? 'e.g. Partner' : 'e.g. Associate'}
                                  className="h-8 text-xs"
                                />
                                <Input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={rate.hourlyRate}
                                  onChange={(e) => setAgreementRates((current) => current.map((row, i) => i === index ? { ...row, hourlyRate: e.target.value } : row))}
                                  placeholder="KES / hour"
                                  className="h-8 text-xs"
                                />
                                <Input
                                  type="date"
                                  value={rate.effectiveFrom}
                                  onChange={(e) => setAgreementRates((current) => current.map((row, i) => i === index ? { ...row, effectiveFrom: e.target.value } : row))}
                                  className="h-8 text-xs"
                                />
                                <Input
                                  type="date"
                                  value={rate.effectiveTo}
                                  onChange={(e) => setAgreementRates((current) => current.map((row, i) => i === index ? { ...row, effectiveTo: e.target.value } : row))}
                                  className="h-8 text-xs"
                                />
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-8 px-2 text-muted-foreground hover:text-destructive"
                                  disabled={agreementRates.length === 1}
                                  onClick={() => setAgreementRates((current) => current.filter((_, i) => i !== index))}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              </div>
                            ))}
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 gap-1"
                              onClick={() => setAgreementRates((current) => [...current, { label: '', hourlyRate: '', effectiveFrom: agreement.effectiveFrom, effectiveTo: '' }])}
                            >
                              <Plus className="h-3.5 w-3.5" /> Add rate
                            </Button>
                          </div>

                          <div className="space-y-1">
                            <Label htmlFor="agr-notes">Notes</Label>
                            <Textarea
                              id="agr-notes"
                              rows={2}
                              value={agreement.notes}
                              onChange={(e) => setAgreement({ ...agreement, notes: e.target.value })}
                              placeholder="Where the signed document is filed, or any limits agreed"
                            />
                          </div>

                          <Button size="sm" className="h-8 gap-1" onClick={() => void saveAgreement()} disabled={agreementBusy}>
                            {agreementBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileSignature className="h-3.5 w-3.5" />}
                            Save written agreement
                          </Button>
                        </div>
                      )}
                    </div>
                  )}

                  {!criminalMatter && (
                    <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-950">
                      <p className="font-semibold">Paragraph 22 election — non-criminal work</p>
                      <p>
                        Electing Schedule 5 for non-criminal work must be communicated to the client in writing, and the
                        minimum-fee safeguards still apply. Record the communication before relying on this basis.
                      </p>
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={electionInWriting}
                          disabled={!canEdit}
                          onChange={(e) => setElectionInWriting(e.target.checked)}
                        />
                        The paragraph 22 election was communicated to the client in writing
                      </label>
                      <div className="space-y-1">
                        <Label htmlFor="election-ref">Election reference</Label>
                        <Input
                          id="election-ref"
                          value={electionReference}
                          onChange={(e) => setElectionReference(e.target.value)}
                          disabled={!canEdit}
                          placeholder="e.g. Letter to client dated 4 Dec 2026"
                          className="h-8"
                        />
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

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
