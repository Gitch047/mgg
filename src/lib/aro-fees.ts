// MGG's ARO-guided calculation engine.
// It reads versioned rules from our own tables. It never fetches or copies the
// external calculator. A rule amount is a starting figure only: every output
// line carries its rule citation and is editable by a human in MatterCostLine.

import { db } from '@/lib/db';
import { SCHEDULE_5, type PartIiWorksheet } from '@/lib/matter-profile';

export const FEE_CATEGORIES = [
  'INSTRUCTION',
  'GETTING_UP',
  'ATTENDANCE',
  'MENTION',
  'DRAWING',
  'FILING',
  'DISBURSEMENT',
  'VAT',
  'OTHER',
] as const;

export type FeeCategory = (typeof FEE_CATEGORIES)[number];

export interface FeeRuleInput {
  id: string;
  code: string;
  label: string;
  category: string;
  schedule: string | null;
  paragraph: string | null;
  transactionType: string | null;
  courtLevel: string | null;
  side: string | null;
  appliesWhen: string;
  basis: string;
  valueFrom: number | null;
  valueTo: number | null;
  fixedAmount: number;
  ratePercent: number | null;
  minAmount: number | null;
  maxAmount: number | null;
  multiplier: number;
  unit: string;
  /** Names the Part II worksheet quantity this rule consumes, when any. */
  quantityKey?: string | null;
  active: boolean;
}

export interface FeeProfileInput {
  /** Version 6.45 — the selected Schedule. A rule from another schedule can
   *  never match, so a High Court suit cannot silently pick up a Schedule 7
   *  attendance figure (or a criminal line pick up a civil one). */
  schedule?: string | null;
  transactionType: string | null;
  courtLevel: string | null;
  side: string | null;
  subjectValue: number | null;
  annualRent: number | null;
  debtAmount: number | null;
  securedAmount: number | null;
  termYears: number | null;
  defended: boolean;
  /** Version 6.46 — a getting-up fee is conditional: it is earned only once a
   *  hearing has been set down and confirmed. Absent/false keeps it out. */
  hearingConfirmed?: boolean;
  vatApplicable: boolean;
  agreedFee: number | null;
  expectedAttendances: number;
  expectedMentions: number;
  expectedHearings: number;
  /** Version 6.45 — Schedule 5 Part II worksheet. Absent for every other
   *  schedule; the instruction fee is a human assessment, never a guess. */
  partIiWorksheet?: PartIiWorksheet | null;
}

/**
 * Version 6.44 — the diary's contribution to an ARO estimate. A scheduled or
 * completed date is a concrete future/past attendance, so it is a stronger
 * quantity signal than the opening "expected" counts. We take the larger of
 * the saved expectation and the live diary count: the estimate never silently
 * drops work the firm has already entered on the calendar.
 */
export interface FeeEventCounts {
  attendance: number;
  mention: number;
  filing: number;
  drawing: number;
  total: number;
}

export const EMPTY_FEE_EVENT_COUNTS: FeeEventCounts = {
  attendance: 0,
  mention: 0,
  filing: 0,
  drawing: 0,
  total: 0,
};

/** Count the ACTUAL diary dates that can drive an ARO quantity. Prep and
 *  missed dates are not billable work, so they never increase an estimate. */
export function feeEventCounts(
  events: Array<{ eventType?: string | null; kind?: string | null; status?: string | null }>
): FeeEventCounts {
  const counts: FeeEventCounts = { ...EMPTY_FEE_EVENT_COUNTS };
  for (const event of events) {
    if (event.kind === 'PREP' || event.status === 'MISSED') continue;
    const type = (event.eventType ?? 'OTHER').toUpperCase();
    if (type === 'COURT_HEARING') {
      counts.attendance += 1;
      counts.drawing += 1;
    } else if (type === 'MENTION') {
      counts.mention += 1;
      counts.drawing += 1;
    } else if (type === 'FILING') {
      counts.filing += 1;
    } else if (type === 'CLIENT_MEETING') {
      counts.attendance += 1;
    } else {
      continue;
    }
    counts.total += 1;
  }
  return counts;
}

export interface EstimateLineInput {
  ruleId: string | null;
  code: string;
  kind: string;
  label: string;
  citation: string;
  quantity: number;
  unitAmount: number;
  calculatedAmount: number;
  expenseType: string;
  notes: string | null;
}

export interface EstimateResult {
  lines: EstimateLineInput[];
  warnings: string[];
  totals: {
    professional: number;
    disbursements: number;
    vat: number;
    total: number;
  };
  /** Version 6.44 — the diary quantities folded into this estimate. */
  events?: FeeEventCounts;
}

const PROFESSIONAL_CATEGORIES = new Set(['INSTRUCTION', 'GETTING_UP', 'ATTENDANCE', 'MENTION', 'DRAWING', 'OTHER']);

export function roundKES(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function ruleIsInScope(rule: FeeRuleInput, profile: FeeProfileInput): boolean {
  if (!rule.active) return false;
  // A configured schedule is a hard boundary. Legacy blank profiles keep the
  // old behaviour so an existing estimate is never silently zeroed, but once a
  // matter names its Schedule only that Schedule (and schedule-neutral lines
  // such as VAT) may contribute.
  if (rule.schedule && profile.schedule && rule.schedule !== profile.schedule) return false;
  // Criminal costs are governed by paragraph 49A and Schedule 5 whatever the
  // court level. Never let a Schedule 6/7 civil rule into a criminal bill.
  if (profile.transactionType === 'CRIMINAL' && rule.schedule && rule.schedule !== 'Schedule 5') return false;
  // Schedule 5 carries two mutually exclusive regimes: the inclusive
  // non-contentious debt-collection scale (Part II item 7) and the separately
  // chargeable Part II assessment items. They must never appear together.
  if (profile.schedule === SCHEDULE_5 && rule.schedule === SCHEDULE_5) {
    if (profile.transactionType === 'DEBT') {
      if (rule.transactionType !== 'DEBT') return false;
    } else if (rule.transactionType === 'DEBT') {
      return false;
    }
  }
  if (rule.transactionType && rule.transactionType !== 'GENERAL' && rule.transactionType !== profile.transactionType) {
    return false;
  }
  // A criminal matter can be in the High Court or a subordinate court. The
  // schedule, not the court level, decides the fee, so criminal rules are
  // deliberately level-neutral (courtLevel null).
  if (rule.courtLevel && rule.courtLevel !== 'OTHER' && rule.courtLevel !== profile.courtLevel) {
    return false;
  }
  if (rule.side && rule.side !== 'ANY' && rule.side !== profile.side) {
    return false;
  }
  const appliesWhen = rule.appliesWhen || 'ANY';
  if (appliesWhen === 'DEFENDED' && !profile.defended) return false;
  if (appliesWhen === 'UNDEFENDED' && profile.defended) return false;
  // Version 6.46 — getting-up is not a fee for merely being defended. The rule
  // itself reads "once confirmed for hearing", so the recorded legal condition
  // must be true. A missing condition is treated as "not yet met", never as a
  // licence to presume the fee.
  if (rule.category === 'GETTING_UP' && profile.hearingConfirmed !== true) return false;
  return true;
}

/** Public alias — the calendar pricing bridge needs the same scope test. */
export function aroRuleInScope(rule: FeeRuleInput, profile: FeeProfileInput): boolean {
  return ruleIsInScope(rule, profile);
}

function measureForBasis(rule: FeeRuleInput, profile: FeeProfileInput, professionalSubtotal: number): number {
  switch (rule.basis) {
    case 'VALUE':
    case 'VALUE_EXCESS':
      return profile.subjectValue ?? 0;
    case 'RENT':
    case 'RENT_EXCESS':
      return profile.annualRent ?? 0;
    case 'DEBT':
    case 'DEBT_EXCESS':
      return profile.debtAmount ?? 0;
    case 'SECURITY':
    case 'SECURITY_EXCESS':
      return profile.securedAmount ?? 0;
    case 'PROFESSIONAL_SUBTOTAL':
      return professionalSubtotal;
    default:
      return 0;
  }
}

function worksheetQuantity(rule: FeeRuleInput, profile: FeeProfileInput): number | null {
  if (!rule.quantityKey) return null;
  const worksheet = profile.partIiWorksheet;
  if (!worksheet) return 0;
  const quantities = worksheet.quantities as unknown as Record<string, unknown>;
  const raw = quantities[rule.quantityKey];
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function quantityForRule(
  rule: FeeRuleInput,
  profile: FeeProfileInput,
  events: FeeEventCounts = EMPTY_FEE_EVENT_COUNTS
): number {
  // Schedule 5 Part II's separately chargeable items name the exact worksheet
  // field that supplies their quantity. When the key is present it is the only
  // source — never a diary count or an "expected" number.
  const worksheetCount = worksheetQuantity(rule, profile);
  if (worksheetCount !== null) return worksheetCount;

  switch (rule.category) {
    case 'ATTENDANCE':
      // A hearing day is an attendance. The two opening counts overlap in
      // meaning, so the larger one is the quantity — adding them would charge
      // the same day twice. The diary is a third, independent signal.
      return Math.max(profile.expectedAttendances, profile.expectedHearings, events.attendance);
    case 'MENTION':
      return Math.max(profile.expectedMentions, events.mention);
    case 'DRAWING':
      return Math.max(1, profile.expectedMentions + profile.expectedHearings, events.drawing);
    case 'FILING':
      // A filing rule is normally one court fee, but one date per actual filing
      // in the diary is a stronger count than the default single line.
      return Math.max(1, events.filing);
    case 'GETTING_UP':
    case 'DISBURSEMENT':
    case 'INSTRUCTION':
    case 'VAT':
    case 'OTHER':
      return 1;
    default:
      return 1;
  }
}

function bandMatches(rule: FeeRuleInput, measure: number): boolean {
  const from = isNumber(rule.valueFrom) ? rule.valueFrom : null;
  const to = isNumber(rule.valueTo) ? rule.valueTo : null;
  if (from !== null && measure < from) return false;
  if (to !== null && measure > to) return false;
  return true;
}

function clampAmount(rule: FeeRuleInput, amount: number): number {
  let result = amount;
  if (isNumber(rule.minAmount)) result = Math.max(result, rule.minAmount);
  if (isNumber(rule.maxAmount)) result = Math.min(result, rule.maxAmount);
  return result;
}

function citation(rule: FeeRuleInput): string {
  return [rule.schedule, rule.paragraph].filter(Boolean).join(' · ') || 'ARO rule';
}

/** Work out one rule's unit and total. `professionalSubtotal` is the first-pass
 *  instruction-fee total used by getting-up and VAT rules. */
export function calculateRuleCharge(
  rule: FeeRuleInput,
  profile: FeeProfileInput,
  options: { quantity?: number; professionalSubtotal?: number; eventCounts?: FeeEventCounts } = {}
) {
  const quantity = Math.max(0, options.quantity ?? quantityForRule(rule, profile, options.eventCounts));
  const professionalSubtotal = options.professionalSubtotal ?? 0;
  const measure = measureForBasis(rule, profile, professionalSubtotal);
  let perUnit: number;

  if (rule.basis === 'ASSESSED') {
    // Schedule 5 Part II: the instruction fee is assessed by an authorised
    // person, never derived from a band or invented by the engine.
    perUnit = isNumber(profile.partIiWorksheet?.instructionFee)
      ? (profile.partIiWorksheet?.instructionFee as number)
      : 0;
  } else if (rule.basis === 'ASSESSED_MIN') {
    // "Reasonable, but not less than" (for example a formal written opinion).
    const assessed = profile.partIiWorksheet?.quantities?.formalOpinion;
    perUnit = clampAmount(rule, isNumber(assessed) ? assessed : 0);
  } else if (rule.category === 'INSTRUCTION' && isNumber(profile.agreedFee)) {
    perUnit = profile.agreedFee;
  } else if (rule.basis.endsWith('_EXCESS')) {
    const lower = isNumber(rule.valueFrom) ? rule.valueFrom : 0;
    const excess = Math.max(0, measure - lower);
    const ratePart = isNumber(rule.ratePercent) ? (excess * rule.ratePercent) / 100 : 0;
    perUnit = clampAmount(rule, rule.fixedAmount + ratePart);
  } else if (rule.basis === 'PROFESSIONAL_SUBTOTAL') {
    const ratePart = isNumber(rule.ratePercent) ? (professionalSubtotal * rule.ratePercent) / 100 : 0;
    perUnit = clampAmount(rule, rule.fixedAmount + ratePart);
  } else {
    const ratePart = isNumber(rule.ratePercent) ? (measure * rule.ratePercent) / 100 : 0;
    perUnit = clampAmount(rule, rule.fixedAmount + ratePart);
  }

  const multiplier = isNumber(rule.multiplier) && rule.multiplier >= 0 ? rule.multiplier : 1;
  const unitAmount = roundKES(perUnit * multiplier);
  return {
    quantity,
    unitAmount,
    calculatedAmount: roundKES(unitAmount * quantity),
    citation: citation(rule),
  };
}

function ruleAmount(
  rule: FeeRuleInput,
  profile: FeeProfileInput,
  professionalSubtotal: number,
  eventCounts: FeeEventCounts
) {
  return calculateRuleCharge(rule, profile, { professionalSubtotal, eventCounts });
}

function expenseTypeFor(rule: FeeRuleInput): string {
  if (rule.category === 'FILING') return 'COURT_FILING';
  if (rule.category === 'DISBURSEMENT') return 'OTHER';
  return 'OTHER';
}

/** Public alias — calendar drafts use the same expense buckets as the calculator. */
export function expenseTypeForRule(rule: FeeRuleInput): string {
  return expenseTypeFor(rule);
}

/**
 * Public helper used by API routes.
 * Loads the fee profile (rule set) for a matter, pulls the active ARO rules,
 * and runs the pure calculation engine.
 *
 * The `profile` object is expected to contain all fact fields *and* a `matterId`
 * property (added by the calling code). `events` are the ACTUAL diary dates
 * already resolved to this matter; prep and missed dates are ignored.
 */
export async function calculateMatterFees(
  profile: FeeProfileInput & { matterId?: string },
  events: Array<{ id?: string; eventType?: string | null; kind?: string | null; status?: string | null }>,
  _matterType: string,
): Promise<EstimateResult> {
  const eventCounts = feeEventCounts(events);

  // Load the rule set linked to the matter.
  const feeProfile = await db.matterFeeProfile.findUnique({
    where: { matterId: profile.matterId as string },
    select: { ruleSetId: true },
  });

  if (!feeProfile) {
    return {
      lines: [],
      warnings: ['No fee profile attached to this matter.'],
      totals: { professional: 0, disbursements: 0, vat: 0, total: 0 },
      events: eventCounts,
    };
  }

 // A fee profile may not yet have an assigned rule set.
  if (!feeProfile.ruleSetId) {
    return calculateMatterEstimate(profile, [], {
      ruleSetVerified: false,
      eventCounts,
    });
  }

  // Load all active ARO rules for the rule set.
  const rules = await db.aroRule.findMany({
    where: {
      ruleSetId: feeProfile.ruleSetId,
      active: true,
    },
    orderBy: { id: 'asc' },
  });

  // Run the core calculation engine with the diary counts folded in.
  return calculateMatterEstimate(profile, rules, { ruleSetVerified: true, eventCounts });
}

/** Calculate a provisional estimate from the opening facts, the diary and the
 *  active rules. `eventCounts` is optional so callers that only hold saved
 *  profile facts still work; every live caller passes the diary counts. */
export function calculateMatterEstimate(
  profile: FeeProfileInput,
  rules: FeeRuleInput[],
  options: {
    ruleSetVerified?: boolean;
    eventCounts?: FeeEventCounts;
    /** The matter has a written Schedule 5 Part I agreement. Part II lines are
     *  still calculated for comparison and audit, but the UI must not let them
     *  be billed alongside the hourly fees. */
    hourlyBasis?: boolean;
  } = {}
): EstimateResult {
  const warnings: string[] = [];
  const eventCounts = options.eventCounts ?? EMPTY_FEE_EVENT_COUNTS;
  if (!options.ruleSetVerified) {
    warnings.push('The selected rule set is not marked verified. Confirm every figure against the current Order before quoting.');
  }
  if (options.hourlyBasis) {
    warnings.push(
      'Schedule 5 Part I (hourly) is the billing basis for this matter. The Part II figures below are for comparison and audit only and cannot be sent to Billing.'
    );
  }
  if (
    profile.schedule === 'Schedule 5' &&
    profile.transactionType !== 'DEBT' &&
    !options.hourlyBasis &&
    !isNumber(profile.partIiWorksheet?.instructionFee)
  ) {
    warnings.push(
      'Part II instruction fee has not been assessed. Enter the authorised figure in the Part II worksheet before quoting the professional fee.'
    );
  }


  // The instruction fee is the anchor figure and its citation leads the
  // estimate. Getting-up is calculated from it and must follow it, even when
  // the stored rule codes would sort it first.
  const scoped = rules
    .filter((rule) => ruleIsInScope(rule, profile))
    .sort((left, right) => {
      const leftInstruction = left.category === 'INSTRUCTION' ? 0 : 1;
      const rightInstruction = right.category === 'INSTRUCTION' ? 0 : 1;
      return leftInstruction - rightInstruction;
    });
  if (scoped.length === 0) {
    warnings.push('No active rule matched these matter details. Add or edit a rule, or enter the figures by hand.');
  }

  const lines: EstimateLineInput[] = [];
  let professional = 0;
  let disbursements = 0;

  const bandAllows = (rule: FeeRuleInput, measure: number) =>
    rule.basis === 'FIXED' || rule.basis === 'QUANTITY' || bandMatches(rule, measure);

  // First pass: instruction fees. Getting-up and VAT rules need this subtotal.
  let instructionSubtotal = 0;
  for (const rule of scoped) {
    if (rule.category !== 'INSTRUCTION') continue;
    const measure = measureForBasis(rule, profile, 0);
    if (!bandAllows(rule, measure)) continue;
    instructionSubtotal += ruleAmount(rule, profile, 0, eventCounts).calculatedAmount;
  }

  for (const rule of scoped) {
    if (rule.category === 'VAT') continue;

    const amount = ruleAmount(rule, profile, instructionSubtotal, eventCounts);
    if (amount.quantity === 0) continue;

    const measure = measureForBasis(rule, profile, instructionSubtotal);
    if (!bandAllows(rule, measure)) continue;

    const notes = [
      rule.unit && rule.unit !== 'ITEM' ? `Unit: ${rule.unit}` : '',
      rule.appliesWhen && rule.appliesWhen !== 'ANY' ? `Applies when ${rule.appliesWhen.toLowerCase()}` : '',
    ].filter(Boolean).join(' · ');

    lines.push({
      ruleId: rule.id,
      code: rule.code,
      kind: rule.category,
      label: rule.label,
      citation: citation(rule),
      quantity: amount.quantity,
      unitAmount: amount.unitAmount,
      calculatedAmount: amount.calculatedAmount,
      expenseType: expenseTypeFor(rule),
      notes: notes || null,
    });

    if (PROFESSIONAL_CATEGORIES.has(rule.category as FeeCategory)) professional += amount.calculatedAmount;
    if (rule.category === 'FILING' || rule.category === 'DISBURSEMENT') disbursements += amount.calculatedAmount;
    if (rule.fixedAmount === 0 && !isNumber(rule.ratePercent) && rule.basis !== 'ASSESSED' && rule.basis !== 'ASSESSED_MIN') {
      warnings.push(`"${rule.label}" has no amount yet. Enter the verified rule or edit the line by hand.`);
    }
  }

  let vat = 0;
  if (profile.vatApplicable) {
    const vatRules = scoped.filter((rule) => rule.category === 'VAT');
    if (vatRules.length === 0) {
      warnings.push('VAT is switched on but no VAT rule matched. No VAT was calculated.');
    }
    for (const rule of vatRules) {
      const rate = isNumber(rule.ratePercent) ? rule.ratePercent : 0;
      const calculated = roundKES(professional * (rate / 100));
      lines.push({
        ruleId: rule.id,
        code: rule.code,
        kind: 'VAT',
        label: rule.label,
        citation: citation(rule),
        quantity: 1,
        unitAmount: calculated,
        calculatedAmount: calculated,
        expenseType: 'OTHER',
        notes: `Calculated on professional fees of KES ${roundKES(professional)}`,
      });
      vat += calculated;
    }
  }

  const totals = {
    professional: roundKES(professional),
    disbursements: roundKES(disbursements),
    vat: roundKES(vat),
    total: roundKES(professional + disbursements + vat),
  };

  return { lines, warnings, totals, events: eventCounts };
}
