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
import type { Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import {
  aroRuleInScope,
  calculateRuleCharge,
  expenseTypeForRule,
  feeEventCounts,
  roundKES,
  type FeeEventCounts,
  type FeeProfileInput,
  type FeeRuleInput,
} from '@/lib/aro-fees';
import { isCalendarEventType, type CalendarEventType } from '@/lib/event-types';
import {
  BILLING_BASIS_PART_I,
  parsePartIiWorksheet,
} from '@/lib/matter-profile';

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
  /** Present on rows loaded by the reconciliation helpers; optional for the
   *  single-event create/update paths that only need pricing. */
  date?: Date | string;
  status?: string | null;
  folder: { matter: { id: string; reference: string; client: { id: string; name: string } } } | null;
  document: { matter: { id: string; reference: string; client: { id: string; name: string } } } | null;
}

export const CALENDAR_PRICING_SELECT = {
  id: true,
  title: true,
  eventType: true,
  kind: true,
  date: true,
  status: true,
  clientId: true,
  departmentId: true,
  folder: {
    select: {
      matter: {
        select: {
          id: true,
          reference: true,
          client: { select: { id: true, name: true } },
        },
      },
    },
  },
  document: {
    select: {
      matter: {
        select: {
          id: true,
          reference: true,
          client: { select: { id: true, name: true } },
        },
      },
    },
  },
} satisfies Prisma.CalendarEventSelect;

export interface DraftReconcileResult {
  checked: number;
  created: number;
  refreshed: number;
  failed: number;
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
  schedule: string | null;
  transactionType: string | null;
  billingBasis: string | null;
  partIiWorksheet: string | null;
  courtLevel: string | null;
  side: string | null;
  subjectValue: number | null;
  annualRent: number | null;
  debtAmount: number | null;
  securedAmount: number | null;
  termYears: number | null;
  defended: boolean;
  hearingConfirmed: boolean;
  vatApplicable: boolean;
  agreedFee: number | null;
  expectedAttendances: number;
  expectedMentions: number;
  expectedHearings: number;
};

function profileInput(row: ProfileRow): FeeProfileInput {
  return {
    schedule: row.schedule,
    transactionType: row.transactionType,
    courtLevel: row.courtLevel,
    side: row.side,
    subjectValue: row.subjectValue,
    annualRent: row.annualRent,
    debtAmount: row.debtAmount,
    securedAmount: row.securedAmount,
    termYears: row.termYears,
    defended: row.defended,
    hearingConfirmed: row.hearingConfirmed,
    vatApplicable: row.vatApplicable,
    agreedFee: row.agreedFee,
    expectedAttendances: row.expectedAttendances,
    expectedMentions: row.expectedMentions,
    expectedHearings: row.expectedHearings,
    partIiWorksheet: parsePartIiWorksheet(row.partIiWorksheet),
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
  quantityKey?: string | null;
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
  let matter = event.folder?.matter ?? event.document?.matter ?? null;
  // A matter's client is authoritative; a client-only date falls back to its
  // own client id so the proposal still has somewhere to land.
  const clientId = matter?.client.id ?? event.clientId ?? null;
  if (!clientId) return null;
  let ambiguousClient: string | null = null;

  // Version 6.44 — a date on a client (rather than a folder/document) used to
  // lose its matter entirely even when that client had exactly one live matter.
  // Resolve the sole matter; if there are several, keep the draft at client
  // level and say why, instead of guessing which file should carry the charge.
  if (!matter && event.clientId) {
    const clientMatters = await db.matter.findMany({
      where: { clientId: event.clientId },
      select: { id: true, reference: true, client: { select: { id: true, name: true } } },
      orderBy: { reference: 'asc' },
    });
    if (clientMatters.length === 1) {
      matter = clientMatters[0];
    } else if (clientMatters.length > 1) {
      ambiguousClient = `This date sits on the client only, and ${clientMatters[0].client.name} has ${clientMatters.length} matters. Link the date to a folder or document so the charge lands on the right file, or set the amount by hand.`;
    }
  }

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
      warning: ambiguousClient ?? 'This date has no matter behind it, so there is no ARO profile to price it from. Set the amount by hand.',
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

  // Version 6.45 — when the matter bills under Schedule 5 Part I, attendance
  // and mention work is ALREADY paid for by the logged hours. Creating a second
  // ARO draft for the same date would bill it twice. Filing and registry
  // disbursements are not time-based, so they are still allowed through.
  const timeBasedCategory = categories.some((category) =>
    ['ATTENDANCE', 'MENTION', 'OTHER'].includes(category)
  );
  if (profileRow.billingBasis === BILLING_BASIS_PART_I && timeBasedCategory) {
    return {
      ...base,
      ruleSetId: profileRow.ruleSetId,
      pricedBy: 'NONE',
      warning: `${matter.reference} bills by Schedule 5 Part I (hourly). Its attendance and mention work is already covered by logged hours; no second ARO draft was created for this date.`,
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
  refreshed: boolean;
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
    return { draftId: existing.id, created: false, refreshed: false, priced };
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
    const refreshed = existing.adjustedAt === null;
    if (refreshed) {
      await db.draftCharge.update({ where: { id: existing.id }, data });
    } else {
      // The amount is frozen, but the date may have moved to another matter or
      // client. Follow the date with the linkage and category so Billing never
      // shows a corrected charge under the old file.
      await db.draftCharge.update({
        where: { id: existing.id },
        data: {
          matterId: data.matterId,
          clientId: data.clientId,
          departmentId: data.departmentId,
          expenseType: data.expenseType,
          note: data.note,
        },
      });
    }
    return { draftId: existing.id, created: false, refreshed, priced };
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
  return { draftId: draft.id, created: true, refreshed: false, priced };
}

// ── Version 6.44: one resolver and one reconciliation path ──────────────────
//
// The diary and Billing used to disagree because the calculator looked up
// events by clientId while a draft was priced from a folder/document matter.
// These helpers resolve the matter ONE way and let every caller load the same
// event set, so a scheduled date cannot be visible in the diary but invisible
// to Billing.

function clientEventWhere(clientId: string): Prisma.CalendarEventWhereInput {
  return {
    deletedAt: null,
    kind: 'ACTUAL',
    OR: [
      { clientId },
      { folder: { is: { matter: { clientId } } } },
      { document: { is: { matter: { clientId } } } },
    ],
  };
}

/** Every ACTUAL date a client owns, whether it is attached to the client row
 *  itself or to one of the client's matters through a folder/document. */
export async function loadClientCalendarEvents(clientId: string): Promise<CalendarPricingEvent[]> {
  return db.calendarEvent.findMany({
    where: clientEventWhere(clientId),
    orderBy: [{ date: 'asc' }, { id: 'asc' }],
    select: CALENDAR_PRICING_SELECT,
  });
}

/**
 * The ACTUAL dates that belong to ONE matter. Explicit folder/document links
 * are authoritative. A client-only date is folded into the matter only when
 * that client has exactly one live matter; with several matters the date is
 * ambiguous and is deliberately left out of every per-matter estimate.
 */
export async function loadMatterCalendarEvents(
  matterId: string,
  clientId: string
): Promise<CalendarPricingEvent[]> {
  const liveMatters = await db.matter.count({ where: { clientId } });
  return db.calendarEvent.findMany({
    where: {
      deletedAt: null,
      kind: 'ACTUAL',
      OR: [
        { folder: { is: { matterId } } },
        { document: { is: { matterId } } },
        ...(liveMatters === 1 ? [{ clientId, folderId: null, documentId: null }] : []),
      ],
    },
    orderBy: [{ date: 'asc' }, { id: 'asc' }],
    select: CALENDAR_PRICING_SELECT,
  });
}

/** All ACTUAL dates for a set of clients, or for the whole firm when the set
 *  is omitted. Used by the firm snapshot's missing-draft repair. */
export async function loadVisibleCalendarEvents(clientIds?: string[]): Promise<CalendarPricingEvent[]> {
  if (clientIds && clientIds.length === 0) return [];
  const where: Prisma.CalendarEventWhereInput = clientIds
    ? {
        deletedAt: null,
        kind: 'ACTUAL',
        OR: [
          { clientId: { in: clientIds } },
          { folder: { is: { matter: { clientId: { in: clientIds } } } } },
          { document: { is: { matter: { clientId: { in: clientIds } } } } },
        ],
      }
    : { deletedAt: null, kind: 'ACTUAL' };
  return db.calendarEvent.findMany({
    where,
    orderBy: [{ date: 'asc' }, { id: 'asc' }],
    select: CALENDAR_PRICING_SELECT,
  });
}

export function billingCalendarCounts(events: CalendarPricingEvent[]): FeeEventCounts {
  return feeEventCounts(events);
}

async function reconcileEvents(
  events: CalendarPricingEvent[],
  user: { id: string; name: string }
): Promise<DraftReconcileResult> {
  const result: DraftReconcileResult = { checked: 0, created: 0, refreshed: 0, failed: 0 };
  for (const event of events) {
    if (event.kind === 'PREP') continue;
    result.checked += 1;
    try {
      const sync = await syncCalendarDraft({ event, user });
      if (sync?.created) result.created += 1;
      else if (sync?.refreshed) result.refreshed += 1;
    } catch {
      result.failed += 1;
    }
  }
  return result;
}

export async function reconcileClientCalendarDrafts(params: {
  clientId: string;
  user: { id: string; name: string };
  missingOnly?: boolean;
}): Promise<DraftReconcileResult> {
  const events = await db.calendarEvent.findMany({
    where: {
      ...clientEventWhere(params.clientId),
      ...(params.missingOnly ? { draftCharges: { none: {} } } : {}),
    },
    orderBy: [{ date: 'asc' }, { id: 'asc' }],
    select: CALENDAR_PRICING_SELECT,
  });
  return reconcileEvents(events, params.user);
}

export async function reconcileMatterCalendarDrafts(params: {
  matterId: string;
  clientId: string;
  user: { id: string; name: string };
}): Promise<DraftReconcileResult> {
  const events = await loadMatterCalendarEvents(params.matterId, params.clientId);
  return reconcileEvents(events, params.user);
}

export async function reconcileVisibleCalendarDrafts(params: {
  clientIds?: string[];
  user: { id: string; name: string };
  missingOnly?: boolean;
}): Promise<DraftReconcileResult> {
  if (params.clientIds && params.clientIds.length === 0) {
    return { checked: 0, created: 0, refreshed: 0, failed: 0 };
  }
  const where: Prisma.CalendarEventWhereInput = params.clientIds
    ? {
        deletedAt: null,
        kind: 'ACTUAL',
        ...(params.missingOnly ? { draftCharges: { none: {} } } : {}),
        OR: [
          { clientId: { in: params.clientIds } },
          { folder: { is: { matter: { clientId: { in: params.clientIds } } } } },
          { document: { is: { matter: { clientId: { in: params.clientIds } } } } },
        ],
      }
    : {
        deletedAt: null,
        kind: 'ACTUAL',
        ...(params.missingOnly ? { draftCharges: { none: {} } } : {}),
      };
  const events = await db.calendarEvent.findMany({
    where,
    orderBy: [{ date: 'asc' }, { id: 'asc' }],
    select: CALENDAR_PRICING_SELECT,
  });
  return reconcileEvents(events, params.user);
}
