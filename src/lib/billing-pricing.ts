// Version 6.42 — ONE pricing bridge between the diary and ARO.
//
// Before this file the calendar priced its drafts from the flat
// BillingRuleSet (department + event type) while the matter estimator used the
// versioned AroRule tables. The two lists could disagree, so a hearing priced
// one way in the calculator and another way in Billing.
//
// Now a completed or newly added ACTUAL date resolves its matter, loads that
// matter's ARO fee profile, and prices ONE attendance/mention/filing line from
// the same cited rules the calculator uses. The result is a pending draft; it
// is still never posted until a manager approves it.
import { db } from '@/lib/db';
import {
  aroRuleInScope,
  calculateRuleCharge,
  expenseTypeForRule,
  roundKES,
  type FeeProfileInput,
  type FeeRuleInput,
} from '@/lib/aro-fees';
import { isCalendarEventType, type CalendarEventType } from '@/lib/event-types';

// What kind of ARO line one diary date represents. The first category that has
// an in-scope rule wins; later entries are fallbacks for sparse rule sets.
const EVENT_RULE_CATEGORIES: Record<CalendarEventType, string[]> = {
  COURT_HEARING: ['ATTENDANCE', 'MENTION'],
  MENTION: ['MENTION', 'ATTENDANCE'],
  FILING: ['FILING', 'DISBURSEMENT'],
  REGISTRY_VISIT: ['DISBURSEMENT', 'ATTENDANCE'],
  CLIENT_MEETING: ['ATTENDANCE', 'OTHER'],
  IDD_EID: ['OTHER'],
  OTHER: ['OTHER', 'MENTION', 'ATTENDANCE'],
};

export interface CalendarPricingEvent {
  id: string;
  title: string;
  eventType: string;
  kind: string;
  clientId: string | null;
  departmentId: string | null;
  folder: { matter: { id: string; reference: string; client: { id: string; name: string } } } | null;
  document: { matter: { id: string; reference: string; client: { id: string; name: string } } } | null;
}

export interface PricedCalendarEvent {
  clientId: string;
  matterId: string | null;
  matterReference: string | null;
  ruleSetId: string | null;
  ruleSetName: string | null;
  ruleSetVersion: string | null;
  ruleSetVerified: boolean;
  ruleId: string | null;
  label: string;
  citation: string | null;
  category: string;
  expenseType: string;
  calculatedAmount: number;
  pricedBy: 'ARO' | 'NONE';
  warning: string | null;
}

type ProfileRow = {
  ruleSetId: string | null;
  transactionType: string | null;
  courtLevel: string | null;
  side: string | null;
  subjectValue: number | null;
  annualRent: number | null;
  debtAmount: number | null;
  securedAmount: number | null;
  termYears: number | null;
  defended: boolean;
  vatApplicable: boolean;
  agreedFee: number | null;
  expectedAttendances: number;
  expectedMentions: number;
  expectedHearings: number;
};

function profileInput(row: ProfileRow): FeeProfileInput {
  return {
    transactionType: row.transactionType,
    courtLevel: row.courtLevel,
    side: row.side,
    subjectValue: row.subjectValue,
    annualRent: row.annualRent,
    debtAmount: row.debtAmount,
    securedAmount: row.securedAmount,
    termYears: row.termYears,
    defended: row.defended,
    vatApplicable: row.vatApplicable,
    agreedFee: row.agreedFee,
    expectedAttendances: row.expectedAttendances,
    expectedMentions: row.expectedMentions,
    expectedHearings: row.expectedHearings,
  };
}

function ruleInput(rule: {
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
  active: boolean;
}): FeeRuleInput {
  return rule;
}

/**
 * Resolve the client/matter behind a diary date and price it from the matter's
 * ARO rules. A date with no client returns null (nothing to bill). A date with
 * a client but no matter/profile/rule returns a zero estimate flagged NONE so
 * the draft still lands in Billing for a human to fill in.
 */
export async function priceCalendarEvent(event: CalendarPricingEvent): Promise<PricedCalendarEvent | null> {
  const matter = event.folder?.matter ?? event.document?.matter ?? null;
  // A matter's client is authoritative; a client-only date falls back to its
  // own client id so the proposal still has somewhere to land.
  const clientId = matter?.client.id ?? event.clientId ?? null;
  if (!clientId) return null;

  const eventType: CalendarEventType = isCalendarEventType(event.eventType) ? event.eventType : 'OTHER';
  const categories = EVENT_RULE_CATEGORIES[eventType];
  const base = {
    clientId,
    matterId: matter?.id ?? null,
    matterReference: matter?.reference ?? null,
    ruleSetId: null,
    ruleSetName: null,
    ruleSetVersion: null,
    ruleSetVerified: false,
    ruleId: null,
    label: event.title,
    citation: null,
    category: categories[0],
    expenseType: 'OTHER',
    calculatedAmount: 0,
  } satisfies Omit<PricedCalendarEvent, 'pricedBy' | 'warning'>;

  if (!matter) {
    return {
      ...base,
      pricedBy: 'NONE',
      warning: 'This date sits on the client folder, not on a matter, so there is no ARO profile to price it from. Set the amount by hand.',
    };
  }

  const profileRow = await db.matterFeeProfile.findUnique({ where: { matterId: matter.id } });
  if (!profileRow) {
    return {
      ...base,
      pricedBy: 'NONE',
      warning: `No opening fee details are saved for ${matter.reference}, so ARO has nothing to price against. Open the matter's Fee estimate to save them, or set this amount by hand.`,
    };
  }

  const ruleSet = profileRow.ruleSetId
    ? await db.aroRuleSet.findUnique({
        where: { id: profileRow.ruleSetId },
        include: { rules: { orderBy: { code: 'asc' } } },
      })
    : await db.aroRuleSet.findFirst({
        where: { active: true },
        orderBy: { createdAt: 'asc' },
        include: { rules: { orderBy: { code: 'asc' } } },
      });
  if (!ruleSet) {
    return {
      ...base,
      pricedBy: 'NONE',
      warning: 'No ARO rule set is available. Ask a manager to add or activate one.',
    };
  }

  const profile = profileInput(profileRow);
  for (const category of categories) {
    const rule = ruleSet.rules.find(
      (candidate) => candidate.category === category && aroRuleInScope(ruleInput(candidate), profile)
    );
    if (!rule) continue;
    const charge = calculateRuleCharge(ruleInput(rule), profile, { quantity: 1 });
    return {
      ...base,
      ruleSetId: ruleSet.id,
      ruleSetName: ruleSet.name,
      ruleSetVersion: ruleSet.version,
      ruleSetVerified: ruleSet.verified,
      ruleId: rule.id,
      label: rule.label,
      citation: charge.citation,
      category: rule.category,
      expenseType: expenseTypeForRule(ruleInput(rule)),
      calculatedAmount: roundKES(charge.calculatedAmount),
      pricedBy: 'ARO',
      warning: ruleSet.verified
        ? null
        : 'The selected ARO rule set is not marked verified. Confirm the figure against the current Order.',
    };
  }

  return {
    ...base,
    ruleSetId: ruleSet.id,
    ruleSetName: ruleSet.name,
    ruleSetVersion: ruleSet.version,
    ruleSetVerified: ruleSet.verified,
    pricedBy: 'NONE',
    warning: `No active ARO ${categories.join(' / ')} rule matched ${eventType} on ${matter.reference}. Set the amount by hand.`,
  };
}

export interface SyncDraftResult {
  draftId: string;
  created: boolean;
  priced: PricedCalendarEvent;
}

/**
 * Create or refresh the ONE pending draft a diary date owns. Prep dates are
 * never billable. An approved or rejected draft is frozen: a later completion
 * or edit never reopens a human decision.
 */
export async function syncCalendarDraft(params: {
  event: CalendarPricingEvent;
  user: { id: string; name: string };
}): Promise<SyncDraftResult | null> {
  const { event, user } = params;
  if (event.kind === 'PREP') return null;

  const priced = await priceCalendarEvent(event);
  if (!priced) return null;

  const existing = await db.draftCharge.findFirst({
    where: { calendarEventId: event.id },
    orderBy: { createdAt: 'asc' },
    select: { id: true, status: true, adjustedAt: true },
  });
  if (existing && existing.status !== 'PENDING') {
    return { draftId: existing.id, created: false, priced };
  }

  const note = priced.pricedBy === 'ARO'
    ? `ARO estimate · ${priced.ruleSetName ?? 'rule set'} v${priced.ruleSetVersion ?? '?'}${priced.citation ? ` · ${priced.citation}` : ''} · from "${event.title}"`
    : `Unpriced calendar draft · from "${event.title}"${priced.warning ? ` · ${priced.warning}` : ''}`;

  const data = {
    matterId: priced.matterId,
    clientId: priced.clientId,
    departmentId: event.departmentId,
    expenseType: priced.expenseType,
    calculatedAmount: priced.calculatedAmount,
    amount: priced.calculatedAmount,
    note,
  };

  if (existing) {
    // A human-adjusted figure stays put; only the untouched proposal refreshes.
    if (existing.adjustedAt === null) {
      await db.draftCharge.update({ where: { id: existing.id }, data });
    }
    return { draftId: existing.id, created: false, priced };
  }

  const draft = await db.draftCharge.create({
    data: {
      ...data,
      calendarEventId: event.id,
      source: 'ARO_CALENDAR',
      status: 'PENDING',
      createdBy: user.name,
      createdById: user.id,
    },
  });
  return { draftId: draft.id, created: true, priced };
}
