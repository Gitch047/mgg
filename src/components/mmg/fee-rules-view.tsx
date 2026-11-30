'use client';

// Version 6.41 — controlled ARO rule management.
// Only managers, owners and admin reach this screen. Figures are typed in from
// primary Orders; every create and edit is audited by the API. A rule set must
// be checked against later amendments and current court fees before it is
// marked verified and quoted as current law.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  AlertTriangle,
  BookOpen,
  Info,
  Loader2,
  Pencil,
  Plus,
  Scale,
  Search,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  createAroRule,
  createAroRuleSet,
  fetchAroRules,
  MmgApiError,
  patchAroRule,
  patchAroRuleSet,
} from '@/lib/mmg-api';
import type { AroRuleRow, AroRuleSetRow, LexUser } from '@/lib/mmg-types';

const CATEGORIES = ['INSTRUCTION', 'GETTING_UP', 'ATTENDANCE', 'MENTION', 'DRAWING', 'FILING', 'DISBURSEMENT', 'VAT', 'OTHER'];
const BASES = ['VALUE', 'VALUE_EXCESS', 'RENT', 'RENT_EXCESS', 'DEBT', 'DEBT_EXCESS', 'SECURITY', 'SECURITY_EXCESS', 'QUANTITY', 'FIXED', 'PROFESSIONAL_SUBTOTAL'];
const TRANSACTIONS = ['GENERAL', 'HIGH_COURT', 'SUBORDINATE', 'LAND_SALE', 'MORTGAGE', 'LEASE', 'DEBT', 'COMPANY', 'AUCTION', 'ELECTION', 'CONSTITUTIONAL'];
const COURTS = ['HIGH_COURT', 'SUBORDINATE', 'REGISTRY', 'OTHER'];
const SIDES = ['ANY', 'PLAINTIFF', 'DEFENDANT', 'VENDOR', 'PURCHASER', 'GRANTOR', 'GRANTEE'];
const APPLIES = ['ANY', 'UNDEFENDED', 'DEFENDED'];

const LABELS: Record<string, string> = {
  INSTRUCTION: 'Instruction fee',
  GETTING_UP: 'Getting-up fee',
  ATTENDANCE: 'Attendance',
  MENTION: 'Mention',
  DRAWING: 'Drawing / perusal',
  FILING: 'Filing fee',
  DISBURSEMENT: 'Disbursement',
  VAT: 'VAT',
  OTHER: 'Other / not court-specific',
  VALUE: 'Value of the subject matter',
  VALUE_EXCESS: 'Value band with a starting fee plus a rate on the excess',
  RENT: 'Annual rent',
  RENT_EXCESS: 'Rent band with a starting fee plus a rate on the excess',
  DEBT: 'Debt amount / debt collection',
  DEBT_EXCESS: 'Debt band with a starting fee plus a rate on the excess',
  SECURITY: 'Secured amount',
  SECURITY_EXCESS: 'Security band with a starting fee plus a rate on the excess',
  QUANTITY: 'Count of items entered at the start of the matter',
  FIXED: 'One fixed amount',
  PROFESSIONAL_SUBTOTAL: 'Professional fees already calculated',
  HIGH_COURT: 'High Court suit',
  SUBORDINATE: 'Subordinate Court suit',
  LAND_SALE: 'Land sale or purchase',
  MORTGAGE: 'Mortgage or charge',
  LEASE: 'Lease or tenancy',
  COMPANY: 'Company work',
  AUCTION: 'Auction',
  ELECTION: 'Election petition',
  CONSTITUTIONAL: 'Constitutional application',
  REGISTRY: 'Registry',
  ANY: 'Any matter',
  UNDEFENDED: 'Undefended — no denial of liability filed',
  DEFENDED: 'Defended — denial of liability filed',
  PLAINTIFF: 'Plaintiff',
  DEFENDANT: 'Defendant',
  VENDOR: 'Vendor',
  PURCHASER: 'Purchaser',
  GRANTOR: 'Grantor',
  GRANTEE: 'Grantee',
};

const HELP: Record<string, string> = {
  VALUE: 'Use the subject value entered on the matter. The whole value is multiplied by the rate.',
  VALUE_EXCESS: 'Use the band starting value as the lower limit. The starting fee is added to the rate on the amount above that limit.',
  RENT: 'Use the annual rent entered on the matter.',
  RENT_EXCESS: 'Use annual rent, adding the rate only to the amount above the band start.',
  DEBT: 'Use the debt amount entered on the matter.',
  DEBT_EXCESS: 'Use the debt amount, adding the rate only to the amount above the band start.',
  SECURITY: 'Use the secured amount entered on the matter.',
  SECURITY_EXCESS: 'Use the secured amount, adding the rate only to the amount above the band start.',
  QUANTITY: 'Multiply by attendances, mentions or hearing days entered on the matter.',
  FIXED: 'One amount, no matter what the value is.',
  PROFESSIONAL_SUBTOTAL: 'For getting-up fees and VAT. Calculated after the instruction fee is known.',
};

const SCHEDULE_GROUPS = [
  { key: 'ALL', label: 'All rules', hint: 'Every figure in the library', schedules: [] as string[] },
  { key: 'HC', label: 'High Court suits', hint: 'Schedule 6', schedules: ['Schedule 6'] },
  { key: 'SUB', label: 'Subordinate Court suits', hint: 'Schedule 7', schedules: ['Schedule 7'] },
  { key: 'LAND', label: 'Land sale & purchase', hint: 'Schedule 1 — first scale', schedules: ['Schedule 1'] },
  { key: 'SECURITY', label: 'Mortgages & charges', hint: 'Schedule 1 — second scale', schedules: ['Schedule 1'] },
  { key: 'LEASE', label: 'Leases & tenancies', hint: 'Schedule 2', schedules: ['Schedule 2'] },
  { key: 'COMPANY', label: 'Company formation', hint: 'Schedule 3', schedules: ['Schedule 3'] },
  { key: 'DEBT', label: 'Debt collection', hint: 'Schedule 5', schedules: ['Schedule 5'] },
  { key: 'OTHER', label: 'Totals & charges', hint: 'Getting-up fees and VAT', schedules: [] as string[] },
];

interface RuleFormState {
  code: string;
  label: string;
  category: string;
  basis: string;
  schedule: string;
  paragraph: string;
  transactionType: string;
  courtLevel: string;
  side: string;
  appliesWhen: string;
  valueFrom: string;
  valueTo: string;
  fixedAmount: string;
  ratePercent: string;
  minAmount: string;
  maxAmount: string;
  multiplier: string;
  unit: string;
  active: boolean;
}

interface SetFormState {
  name: string;
  version: string;
  source: string;
  notes: string;
  effectiveFrom: string;
  lastCheckedAt: string;
  verified: boolean;
}

function friendly(value: string | null | undefined): string {
  if (!value) return 'Not stated';
  return LABELS[value] ?? value.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
}

function str(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

function num(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function errorText(err: unknown, fallback: string): string {
  return err instanceof MmgApiError ? err.errorText : err instanceof Error ? err.message : fallback;
}

function emptyRule(): RuleFormState {
  return {
    code: '', label: '', category: 'INSTRUCTION', basis: 'VALUE', schedule: '', paragraph: '',
    transactionType: 'GENERAL', courtLevel: '', side: 'ANY', appliesWhen: 'ANY', valueFrom: '', valueTo: '',
    fixedAmount: '0', ratePercent: '', minAmount: '', maxAmount: '', multiplier: '1', unit: 'ITEM', active: true,
  };
}

function fromRule(rule: AroRuleRow): RuleFormState {
  return {
    code: rule.code,
    label: rule.label,
    category: rule.category,
    basis: rule.basis,
    schedule: str(rule.schedule),
    paragraph: str(rule.paragraph),
    transactionType: str(rule.transactionType) || 'GENERAL',
    courtLevel: str(rule.courtLevel),
    side: str(rule.side) || 'ANY',
    appliesWhen: str(rule.appliesWhen) || 'ANY',
    valueFrom: str(rule.valueFrom),
    valueTo: str(rule.valueTo),
    fixedAmount: str(rule.fixedAmount),
    ratePercent: str(rule.ratePercent),
    minAmount: str(rule.minAmount),
    maxAmount: str(rule.maxAmount),
    multiplier: str(rule.multiplier),
    unit: rule.unit,
    active: rule.active,
  };
}

function emptySet(): SetFormState {
  return { name: '', version: '', source: '', notes: '', effectiveFrom: '', lastCheckedAt: '', verified: false };
}

function fromSet(set: AroRuleSetRow): SetFormState {
  return {
    name: set.name,
    version: set.version,
    source: str(set.source),
    notes: str(set.notes),
    effectiveFrom: str(set.effectiveFrom).slice(0, 10),
    lastCheckedAt: str(set.lastCheckedAt).slice(0, 10),
    verified: set.verified,
  };
}

function SectionTitle({ step, title, note }: { step: string; title: string; note: string }) {
  return (
    <div className="border-b border-slate-200 pb-2">
      <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500">Step {step}</p>
      <h4 className="mt-0.5 text-sm font-semibold text-slate-900">{title}</h4>
      <p className="mt-0.5 text-xs text-slate-600">{note}</p>
    </div>
  );
}

function Field({ id, label, hint, children, wide = false }: {
  id: string;
  label: string;
  hint?: string;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <div className={`space-y-1 ${wide ? 'sm:col-span-2' : ''}`}>
      <Label htmlFor={id} className="text-xs font-semibold text-slate-800">{label}</Label>
      {children}
      {hint && <p className="text-[11px] leading-snug text-slate-500">{hint}</p>}
    </div>
  );
}

function SelectField({ id, label, value, options, onChange, hint, includeBlank = false, blankLabel = 'Not stated' }: {
  id: string;
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  hint?: string;
  includeBlank?: boolean;
  blankLabel?: string;
}) {
  return (
    <Field id={id} label={label} hint={hint}>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="flex h-9 w-full rounded-md border border-slate-300 bg-white px-3 py-1 text-sm text-slate-900"
      >
        {includeBlank && <option value="">{blankLabel}</option>}
        {options.map((option) => <option key={option} value={option}>{friendly(option)}</option>)}
      </select>
    </Field>
  );
}

function RuleSetForm({ userId, initial, onCancel, onSaved }: {
  userId: string;
  initial?: AroRuleSetRow;
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  const [form, setForm] = useState<SetFormState>(initial ? fromSet(initial) : emptySet());
  const [busy, setBusy] = useState(false);
  const set = (key: keyof SetFormState, value: string | boolean) => setForm((current) => ({ ...current, [key]: value }));

  const save = async () => {
    if (!form.name.trim() || !form.version.trim()) {
      toast.error('Give the version a name and a version number.');
      return;
    }
    if (!form.source.trim()) {
      toast.error('Enter the primary source for this version.');
      return;
    }
    setBusy(true);
    try {
      const body = {
        name: form.name.trim(),
        version: form.version.trim(),
        source: form.source.trim(),
        notes: form.notes || undefined,
        effectiveFrom: form.effectiveFrom || undefined,
        lastCheckedAt: form.lastCheckedAt || undefined,
        ...(initial ? {} : { verified: form.verified }),
      };
      if (initial) await patchAroRuleSet(userId, initial.id, body);
      else await createAroRuleSet(userId, body);
      toast.success(initial ? 'Version details saved.' : 'Version created. Add its rules before using it.');
      await onSaved();
      onCancel();
    } catch (err) {
      toast.error(errorText(err, 'Could not save this version.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <SectionTitle step="1" title="Name this version" note="Use a date or version number so old figures stay available for audit." />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="set-name" label="Version name" hint="For example: MGG starter scale.">
          <Input id="set-name" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="MGG starter scale" />
        </Field>
        <Field id="set-version" label="Version number" hint="For example: 2026-11-30.">
          <Input id="set-version" value={form.version} onChange={(e) => set('version', e.target.value)} placeholder="2026-11-30" />
        </Field>
      </div>

      <SectionTitle step="2" title="Record the primary source" note="Paste the Order, Gazette notice or official PDF reference. This is shown beside every figure." />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="set-source" label="Source" hint="Instrument number, pages and a stable link where possible." wide>
          <Input id="set-source" value={form.source} onChange={(e) => set('source', e.target.value)} placeholder="Kenya Law ARO consolidated version, or the official Order and paragraph — link" />
        </Field>
        <Field id="set-effective" label="Effective from" hint="Date the Order or amendment came into force.">
          <Input id="set-effective" type="date" value={form.effectiveFrom} onChange={(e) => set('effectiveFrom', e.target.value)} />
        </Field>
        <Field id="set-checked" label="Last checked" hint="When someone last compared these figures with the source.">
          <Input id="set-checked" type="date" value={form.lastCheckedAt} onChange={(e) => set('lastCheckedAt', e.target.value)} />
        </Field>
        <Field id="set-notes" label="Notes for users" hint="Say what is included and what still needs a manual check." wide>
          <Textarea id="set-notes" rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Later amendments and current court fees still need checking." />
        </Field>
      </div>

      {!initial && (
        <>
          <SectionTitle step="3" title="Review status" note="Leave this unchecked until every figure has been checked." />
          <label className="flex items-center gap-2 text-sm text-slate-800">
            <input type="checkbox" checked={form.verified} onChange={(e) => set('verified', e.target.checked)} />
            Mark this version verified now
          </label>
        </>
      )}

      <div className="flex flex-wrap gap-2 pt-1">
        <Button size="sm" disabled={busy} onClick={() => void save()}>
          {busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}{initial ? 'Save version details' : 'Create version'}
        </Button>
        <Button size="sm" variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button>
      </div>
    </div>
  );
}

function RuleForm({ userId, ruleSetId, initial, onCancel, onSaved }: {
  userId: string;
  ruleSetId: string;
  initial?: AroRuleRow;
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  const [form, setForm] = useState<RuleFormState>(initial ? fromRule(initial) : emptyRule());
  const [busy, setBusy] = useState(false);
  const suffix = initial?.id ?? 'new';
  const set = (key: keyof RuleFormState, value: string | boolean) => setForm((current) => ({ ...current, [key]: value }));

  const save = async () => {
    if (!form.code.trim() || !form.label.trim()) {
      toast.error('Give this rule a code and a name.');
      return;
    }
    if (!form.paragraph.trim()) {
      toast.error('Enter the paragraph or item this figure comes from.');
      return;
    }
    if (form.basis.endsWith('_EXCESS') && !form.valueFrom.trim()) {
      toast.error('Band rules need the value where the band starts.');
      return;
    }
    if (form.active && num(form.fixedAmount) === 0 && !form.ratePercent.trim()) {
      toast.error('An active rule needs a fixed amount or a rate. Untick Active to keep an empty placeholder.');
      return;
    }
    const body = {
      ruleSetId,
      code: form.code.trim().toUpperCase(),
      label: form.label.trim(),
      category: form.category,
      basis: form.basis,
      schedule: form.schedule || null,
      paragraph: form.paragraph.trim(),
      transactionType: form.transactionType || null,
      courtLevel: form.courtLevel || null,
      side: form.side || null,
      appliesWhen: form.appliesWhen,
      valueFrom: num(form.valueFrom),
      valueTo: num(form.valueTo),
      fixedAmount: num(form.fixedAmount) ?? 0,
      ratePercent: num(form.ratePercent),
      minAmount: num(form.minAmount),
      maxAmount: num(form.maxAmount),
      multiplier: num(form.multiplier) ?? 1,
      unit: form.unit || 'ITEM',
      active: form.active,
    };
    setBusy(true);
    try {
      if (initial) await patchAroRule(userId, initial.id, body);
      else await createAroRule(userId, body);
      toast.success(initial ? 'Rule updated and audited.' : 'Rule added and audited.');
      await onSaved();
      onCancel();
    } catch (err) {
      toast.error(errorText(err, 'Could not save this rule.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <SectionTitle step="1" title="Identify the rule" note="These words appear in the estimate, so write them for a lawyer who is checking the bill." />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field id={`code-${suffix}`} label="Short code" hint="Letters and numbers only. Example: HC-INSTR-1A-750-1000.">
          <Input id={`code-${suffix}`} value={form.code} onChange={(e) => set('code', e.target.value)} placeholder="HC-INSTR-1A" />
        </Field>
        <Field id={`label-${suffix}`} label="Name shown in estimates" hint="Say what the fee is for, not just the paragraph number." wide>
          <Input id={`label-${suffix}`} value={form.label} onChange={(e) => set('label', e.target.value)} placeholder="High Court instruction — undefended, value up to KES 500,000" />
        </Field>
        <SelectField id={`category-${suffix}`} label="Fee type" value={form.category} options={CATEGORIES} onChange={(v) => set('category', v)} />
        <Field id={`schedule-${suffix}`} label="Schedule" hint="Example: Schedule 6. Leave blank for VAT or totals.">
          <Input id={`schedule-${suffix}`} value={form.schedule} onChange={(e) => set('schedule', e.target.value)} placeholder="Schedule 6" />
        </Field>
        <Field id={`para-${suffix}`} label="Paragraph / item and page" hint="This citation travels into the estimate and the billing draft." wide>
          <Input id={`para-${suffix}`} value={form.paragraph} onChange={(e) => set('paragraph', e.target.value)} placeholder="Part A, item 1(a), p. 290 — KES 45,000" />
        </Field>
      </div>

      <SectionTitle step="2" title="Say when it applies" note="A rule only runs when all of these match the matter. Leave a filter blank when it should not restrict the rule." />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <SelectField id={`transaction-${suffix}`} label="Matter type" value={form.transactionType} options={TRANSACTIONS} onChange={(v) => set('transactionType', v)} hint="General means it is not limited by matter type." />
        <SelectField id={`court-${suffix}`} label="Court level" value={form.courtLevel} options={COURTS} onChange={(v) => set('courtLevel', v)} includeBlank />
        <SelectField id={`side-${suffix}`} label="Our side" value={form.side} options={SIDES} onChange={(v) => set('side', v)} />
        <SelectField id={`applies-${suffix}`} label="Defended or undefended?" value={form.appliesWhen} options={APPLIES} onChange={(v) => set('appliesWhen', v)} hint="High Court and Subordinate Court instruction bands use this." />
        <Field id={`unit-${suffix}`} label="Unit shown on the line" hint="Example: part day, 15 minutes, ITEM.">
          <Input id={`unit-${suffix}`} value={form.unit} onChange={(e) => set('unit', e.target.value)} />
        </Field>
        <label className="flex items-end gap-2 pb-2 text-sm text-slate-800">
          <input type="checkbox" checked={form.active} onChange={(e) => set('active', e.target.checked)} />
          Active — include this rule in new estimates
        </label>
      </div>

      <SectionTitle step="3" title="Enter the calculation" note="Use the figures printed in the Order. Do not copy a figure from another calculator." />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SelectField id={`basis-${suffix}`} label="Base the fee on" value={form.basis} options={BASES} onChange={(v) => set('basis', v)} hint={HELP[form.basis]} />
        <Field id={`from-${suffix}`} label="Band starts above (KES)" hint="Use 0 for the first band. For the next band after KES 500,000 enter 500000.01.">
          <Input id={`from-${suffix}`} type="number" step="0.01" value={form.valueFrom} onChange={(e) => set('valueFrom', e.target.value)} />
        </Field>
        <Field id={`to-${suffix}`} label="Band ends at (KES)" hint="Leave blank for the last band with no upper limit.">
          <Input id={`to-${suffix}`} type="number" step="0.01" value={form.valueTo} onChange={(e) => set('valueTo', e.target.value)} />
        </Field>
        <Field id={`fixed-${suffix}`} label="Starting fee (KES)" hint="The fixed fee, or the base carried into this band.">
          <Input id={`fixed-${suffix}`} type="number" step="0.01" value={form.fixedAmount} onChange={(e) => set('fixedAmount', e.target.value)} />
        </Field>
        <Field id={`rate-${suffix}`} label="Rate (%)" hint="For a band with an excess, this applies only above the band start.">
          <Input id={`rate-${suffix}`} type="number" step="0.000001" value={form.ratePercent} onChange={(e) => set('ratePercent', e.target.value)} placeholder="e.g. 1.75" />
        </Field>
        <Field id={`min-${suffix}`} label="Minimum (KES)" hint="Use when the Order says 'not less than'.">
          <Input id={`min-${suffix}`} type="number" step="0.01" value={form.minAmount} onChange={(e) => set('minAmount', e.target.value)} />
        </Field>
        <Field id={`max-${suffix}`} label="Maximum (KES)" hint="Use when the Order sets a ceiling.">
          <Input id={`max-${suffix}`} type="number" step="0.01" value={form.maxAmount} onChange={(e) => set('maxAmount', e.target.value)} />
        </Field>
        <Field id={`mult-${suffix}`} label="Multiplier" hint="Use 0.5 for half fees and 0.65 for 65% scales. Normally 1.">
          <Input id={`mult-${suffix}`} type="number" step="0.01" value={form.multiplier} onChange={(e) => set('multiplier', e.target.value)} />
        </Field>
      </div>

      <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900">
        <p className="font-semibold">What this rule will do</p>
        <p className="mt-1">
          {friendly(form.appliesWhen)} · {friendly(form.category)} · {HELP[form.basis]}
        </p>
        <p className="mt-1 tabular-nums">
          Starting fee KES {num(form.fixedAmount) ?? 0} {num(form.ratePercent) !== null ? `plus ${form.ratePercent}%` : ''}
          {(num(form.valueFrom) !== null || num(form.valueTo) !== null) ? ` between ${form.valueFrom || 0} and ${form.valueTo || 'the top band'}` : ''}.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => void save()}>
          {busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}{initial ? 'Save rule' : 'Add rule'}
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

export function FeeRulesView({ user }: { user: LexUser }) {
  const [ruleSets, setRuleSets] = useState<AroRuleSetRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [setForm, setSetForm] = useState<{ mode: 'create' | 'edit'; id?: string } | null>(null);
  const [libraryFilter, setLibraryFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [creatingFor, setCreatingFor] = useState<string | null>(null);
  const [editingRule, setEditingRule] = useState<AroRuleRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchAroRules(user.id);
      setRuleSets(res.ruleSets);
    } catch (err) {
      toast.error(errorText(err, 'Could not load the fee rules.'));
    } finally {
      setLoading(false);
    }
  }, [user.id]);

  useEffect(() => {
    // Mount fetch for the management view.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const allRules = useMemo(() => ruleSets.flatMap((set) => set.rules), [ruleSets]);

  const groupRules = useCallback((rules: AroRuleRow[]) => {
    const group = SCHEDULE_GROUPS.find((g) => g.key === libraryFilter);
    const term = search.trim().toLowerCase();
    return rules.filter((rule) => {
      if (libraryFilter === 'OTHER') {
        if (!['GETTING_UP', 'VAT', 'PROFESSIONAL_SUBTOTAL'].includes(rule.category) && rule.basis !== 'PROFESSIONAL_SUBTOTAL') return false;
      } else if (group && group.schedules.length > 0 && !group.schedules.includes(rule.schedule ?? '')) {
        return false;
      }
      if (!term) return true;
      return [rule.code, rule.label, rule.paragraph, rule.schedule].join(' ').toLowerCase().includes(term);
    });
  }, [libraryFilter, search]);

  const updateSet = async (id: string, body: { verified?: boolean; active?: boolean }) => {
    setBusyId(id);
    try {
      await patchAroRuleSet(user.id, id, body);
      toast.success(body.verified !== undefined
        ? (body.verified ? 'Version marked verified.' : 'Version returned to unverified.')
        : (body.active ? 'Version activated.' : 'Version retired.'));
      await load();
    } catch (err) {
      toast.error(errorText(err, 'Could not update this version.'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5 text-slate-900">
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight text-slate-900"><Scale className="h-5 w-5 text-slate-700" /> Fee rules</h2>
        <p className="mt-1 max-w-3xl text-sm leading-relaxed text-slate-700">
          This is MGG&rsquo;s own rule library. Enter each figure from the current Order and its amendments yourself.
          Each version records its source, effective date, approver and last-checked date.
        </p>
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            A figure is only a starting estimate. Check later amendments and current court fees before quoting it.
            The <span className="font-semibold">Defended or undefended?</span> answer on the matter decides which instruction band runs.
          </p>
        </div>
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            An unverified version is a working library, not a current-law quotation. Mark it verified only after every figure has been checked against a primary source.
          </p>
        </div>
      </div>

      <Card className="border-slate-200 bg-white shadow-sm">
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Rule versions</h3>
              <p className="text-xs text-slate-600">Old versions stay available for audit. Only one should be active.</p>
            </div>
            <Button size="sm" variant="outline" className="h-8 gap-1" onClick={() => { setSetForm(setForm?.mode === 'create' ? null : { mode: 'create' }); setEditingRule(null); }}>
              <Plus className="h-3.5 w-3.5" /> New version
            </Button>
          </div>
          {setForm?.mode === 'create' && (
            <RuleSetForm userId={user.id} onCancel={() => setSetForm(null)} onSaved={load} />
          )}
        </CardContent>
      </Card>

      <Card className="border-slate-200 bg-white shadow-sm">
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-slate-600" />
              <h3 className="text-sm font-semibold text-slate-900">Rule library</h3>
            </div>
            <div className="relative w-full max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search code, name or citation" className="h-9 pl-8 text-xs" />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {SCHEDULE_GROUPS.map((group) => {
              const count = group.key === 'ALL'
                ? allRules.length
                : groupRulesForCount(allRules, group.key);
              return (
                <button
                  key={group.key}
                  type="button"
                  onClick={() => setLibraryFilter(group.key)}
                  className={`rounded-full border px-3 py-1.5 text-left text-xs transition ${libraryFilter === group.key ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-slate-500'}`}
                >
                  <span className="font-semibold">{group.label}</span>
                  <span className="ml-1.5 opacity-70">{group.hint} · {count}</span>
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-slate-500">
            Pick a schedule to narrow the rules below. “Totals &amp; charges” holds getting-up fees and VAT.
          </p>
        </CardContent>
      </Card>

      {loading ? (
        <div className="flex items-center gap-2 py-8 text-sm text-slate-600"><Loader2 className="h-4 w-4 animate-spin" /> Loading rule versions…</div>
      ) : ruleSets.length === 0 ? (
        <p className="rounded-md border border-dashed border-slate-300 bg-white px-3 py-6 text-center text-sm text-slate-600">No rule sets yet. Create a version above.</p>
      ) : (
        ruleSets.map((set) => {
          const rules = groupRules(set.rules);
          const editing = setForm?.mode === 'edit' && setForm.id === set.id;
          return (
            <Card key={set.id} className={`border-slate-200 bg-white shadow-sm ${set.active ? '' : 'opacity-80'}`}>
              <CardContent className="space-y-3 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-slate-900">{set.name} · {set.version}</h3>
                      <Badge className={set.verified ? 'border-emerald-300 bg-emerald-100 text-emerald-800' : 'border-amber-300 bg-amber-100 text-amber-800'}>
                        {set.verified ? 'Verified' : 'Unverified'}
                      </Badge>
                      <Badge className={set.active ? 'border-blue-300 bg-blue-100 text-blue-800' : 'border-slate-300 bg-slate-200 text-slate-700'}>
                        {set.active ? 'Active' : 'Retired'}
                      </Badge>
                    </div>
                    <p className="mt-1 break-words text-xs text-slate-700">{set.source || 'No source recorded'}</p>
                    <p className="text-[11px] text-slate-600">
                      Effective {set.effectiveFrom ? new Date(set.effectiveFrom).toLocaleDateString() : 'not stated'}
                      {' · '}last checked {set.lastCheckedAt ? new Date(set.lastCheckedAt).toLocaleDateString() : 'not recorded'}
                      {' · '}{set.verified && set.approvedBy ? `approved by ${set.approvedBy}` : 'not approved'}
                      {set.approvedAt ? ` on ${new Date(set.approvedAt).toLocaleString()}` : ''}
                    </p>
                    {set.notes && <p className="mt-1 text-xs text-slate-700">{set.notes}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" className="h-8 gap-1" disabled={busyId === set.id} onClick={() => setSetForm(editing ? null : { mode: 'edit', id: set.id })}>
                      <Pencil className="h-3.5 w-3.5" /> Edit details
                    </Button>
                    <Button size="sm" variant="outline" className="h-8" disabled={busyId === set.id} onClick={() => void updateSet(set.id, { verified: !set.verified })}>
                      {set.verified ? 'Mark unverified' : 'Mark verified'}
                    </Button>
                    <Button size="sm" variant="outline" className="h-8" disabled={busyId === set.id} onClick={() => void updateSet(set.id, { active: !set.active })}>
                      {set.active ? 'Retire' : 'Activate'}
                    </Button>
                  </div>
                </div>

                {editing && (
                  <RuleSetForm userId={user.id} initial={set} onCancel={() => setSetForm(null)} onSaved={load} />
                )}

                <div className="space-y-2 border-t border-slate-200 pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold text-slate-700">{rules.length} of {set.rules.length} rules shown</h4>
                    <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={() => { setCreatingFor(creatingFor === set.id ? null : set.id); setEditingRule(null); }}>
                      <Plus className="h-3.5 w-3.5" /> Add rule
                    </Button>
                  </div>
                  {creatingFor === set.id && (
                    <RuleForm userId={user.id} ruleSetId={set.id} onCancel={() => setCreatingFor(null)} onSaved={load} />
                  )}
                  {rules.length === 0 && creatingFor !== set.id && (
                    <p className="text-xs text-slate-600">No rules match this view. Change the schedule or search, or add a rule.</p>
                  )}
                  {rules.map((rule) => (
                    <div key={rule.id} className="rounded-lg border border-slate-200 bg-white p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-slate-900">
                            <span className="mr-2 font-mono text-[11px] text-slate-500">{rule.code}</span>
                            {rule.label}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-600">{rule.paragraph || 'No citation'} · {rule.schedule || 'No schedule'}</p>
                          <p className="text-[11px] text-slate-600">
                            Applies to {friendly(rule.transactionType)} · {friendly(rule.courtLevel)} · {friendly(rule.side)} · {friendly(rule.appliesWhen)}
                          </p>
                          <p className="mt-0.5 text-[11px] tabular-nums text-slate-600">
                            {friendly(rule.basis)} · starting KES {rule.fixedAmount.toLocaleString('en-KE')}
                            {rule.ratePercent !== null ? ` · ${rule.ratePercent}%` : ''}
                            {rule.minAmount !== null ? ` · min ${rule.minAmount.toLocaleString('en-KE')}` : ''}
                            {rule.maxAmount !== null ? ` · max ${rule.maxAmount.toLocaleString('en-KE')}` : ''}
                            {rule.multiplier !== 1 ? ` · ×${rule.multiplier}` : ''}
                            {(rule.valueFrom !== null || rule.valueTo !== null) ? ` · band ${rule.valueFrom ?? 0}–${rule.valueTo ?? 'above'}` : ''}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-600">{friendly(rule.category)}{rule.unit && rule.unit !== 'ITEM' ? ` · unit: ${rule.unit}` : ''}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          {!rule.active && <Badge className="border-slate-300 bg-slate-200 text-[10px] text-slate-700">Not in use</Badge>}
                          <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => { setEditingRule(editingRule?.id === rule.id ? null : rule); setCreatingFor(null); }}>
                            {editingRule?.id === rule.id ? 'Close' : 'Edit'}
                          </Button>
                        </div>
                      </div>
                      {editingRule?.id === rule.id && (
                        <RuleForm userId={user.id} ruleSetId={set.id} initial={rule} onCancel={() => setEditingRule(null)} onSaved={load} />
                      )}
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          );
        })
      )}
    </div>
  );
}

function groupRulesForCount(rules: AroRuleRow[], key: string): number {
  if (key === 'OTHER') {
    return rules.filter((r) => ['GETTING_UP', 'VAT'].includes(r.category) || r.basis === 'PROFESSIONAL_SUBTOTAL').length;
  }
  const group = SCHEDULE_GROUPS.find((g) => g.key === key);
  if (!group || group.schedules.length === 0) return rules.length;
  return rules.filter((r) => group.schedules.includes(r.schedule ?? '')).length;
}
