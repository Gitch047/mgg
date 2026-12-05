// /api/clients/[id]/billing — Version 6.19, the client's billing ledger.
//
//   GET    -> the whole ledger for one client: hourly rate, every logged
//             hours entry, every disbursement, and the totals (hours,
//             fees, costs, billable). Gate: canSeeBilling — managers,
//             owners and the admin. Money never reaches lower roles.
//   PATCH  -> set or clear the client's hourly rate. Gate: canSeeBilling.
//             Audited BILLING_RATE_SET.
//   POST   -> add a row. Two kinds:
//               { kind: 'time',    date, hours, description? }
//               { kind: 'expense', type, amount, date, description? }
//             Time logging is a canComment floor — every staff account
//             except guests records the hours THEY worked (the rate is
//             snapshotted server-side; the answer carries no money).
//             Expenses are money facts charged through to the client, so
//             they sit behind canSeeBilling like every other figure.
//   DELETE -> remove a mistaken row: ?kind=time|expense&id=...
//             Managers and up may remove any row; lower staff may remove
//             only a time entry they logged themselves. Audited.
//   PUT    -> v6.21: edit a mistaken row IN PLACE: { kind, id, ...fields }.
//             Time rows: date, hours, description. Expense rows: type,
//             amount, date, description. Same floor as DELETE (managers any
//             row; lower staff only their own time rows). Audited
//             BILLING_ENTRY_EDITED with a before -> after detail. Why edit
//             instead of delete-and-retype: re-typing an entry loses the
//             original attribution (loggedBy) and re-snapshots the rate, so
//             a "correction" could silently move a fee that was correct.
//             rateAtEntry is therefore IMMUTABLE here — a corrected fee
//             comes from corrected hours, never a new rate.
//
// Lifecycle: the ledger hangs off the Client row, so a recycled card hides
// it with the card (the wall is the only door here) and a purge hard-deletes
// every row via the schema cascade.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canComment, canSeeBilling } from '@/lib/acl';
import { canAccessClientSpace } from '@/lib/matter-access';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import {
  billingMatterWhere,
  billingScopeForUser,
  canSeeBillingRecord,
  canSeeClientBilling,
  canSeeInvoice,
} from '@/lib/billing-access';
import { chargeStage } from '@/lib/billing-stage';
import { reconcileClientCalendarDrafts } from '@/lib/billing-pricing';
import { BILLING_BASIS_PART_I } from '@/lib/matter-profile';
import { writeAudit } from '@/lib/server-audit';

export const EXPENSE_TYPES = ['COURT_FILING', 'LAND_REGISTRY', 'ADMINISTRATIVE', 'TRAVEL', 'OTHER'] as const;

// Noon-UTC normalization — same rule as the calendar: Nairobi is UTC+3, so
// 12:00 UTC is always 15:00 the SAME Nairobi day and an all-day date can
// never leak across midnight.
function normalizeDay(raw: unknown): Date | null {
  if (typeof raw !== 'string' || Number.isNaN(new Date(raw).getTime())) return null;
  const d = new Date(raw);
  d.setUTCHours(12, 0, 0, 0);
  return d;
}

// Round money to 2dp so a Float column never carries 0.30000000000000004.
const money = (n: number) => Math.round(n * 100) / 100;

async function loadLiveClient(id: string) {
  // deletedAt = the card sits in the Recycle Bin — its billing ledger goes
  // with it, so the API answers 404 exactly like the wall does.
  return db.client.findFirst({ where: { id, deletedAt: null } });
}

function coversDay(effectiveFrom: Date, effectiveTo: Date | null, day: Date): boolean {
  if (effectiveFrom.getTime() > day.getTime()) return false;
  if (effectiveTo && effectiveTo.getTime() < day.getTime()) return false;
  return true;
}

/** Version 6.45 — decide what a logged hour is priced at.
 *
 *  A client-level entry keeps the client's rate of the day. A matter entry on a
 *  Schedule 5 Part I file must be priced from that matter's WRITTEN agreement:
 *  the agreement and rate are snapshotted onto the row, so later edits cannot
 *  rewrite history. A Part I matter with no valid written agreement is refused
 *  rather than silently billed at the client's unrelated rate.
 */
async function resolveTimeAttribution(args: {
  clientId: string;
  clientRate: number | null;
  day: Date;
  hours: number;
  minutes: number | null;
  matterId: string | null;
  agreementId: string | null;
  rateId: string | null;
  userId: string;
}): Promise<
  | {
      ok: true;
      value: {
        matterId: string | null;
        minutes: number | null;
        hourlyAgreementId: string | null;
        hourlyRateId: string | null;
        rateAtEntry: number | null;
      };
    }
  | { ok: false; error: string }
> {
  const { clientId, clientRate, day, minutes, matterId, agreementId, rateId, userId } = args;
  if (!matterId) {
    if (agreementId || rateId) {
      return { ok: false, error: 'Choose the matter before citing a Part I agreement or rate.' };
    }
    return {
      ok: true,
      value: { matterId: null, minutes, hourlyAgreementId: null, hourlyRateId: null, rateAtEntry: clientRate },
    };
  }

  const matter = await db.matter.findUnique({
    where: { id: matterId },
    select: {
      id: true,
      clientId: true,
      feeProfile: { select: { schedule: true, transactionType: true, billingBasis: true } },
    },
  });
  if (!matter || matter.clientId !== clientId) {
    return { ok: false, error: 'That matter does not belong to this client.' };
  }

  const partOne =
    matter.feeProfile?.schedule === 'Schedule 5' &&
    matter.feeProfile?.transactionType !== 'DEBT' &&
    matter.feeProfile?.billingBasis === BILLING_BASIS_PART_I;
  // Schedule 5 work has two alternative bases. If the matter is on Part II (or
  // the inclusive debt scale), logging hours against it would charge the same
  // work twice, so the ledger refuses rather than silently adding to the ARO
  // assessment.
  if (matter.feeProfile?.schedule === 'Schedule 5' && !partOne) {
    return {
      ok: false,
      error:
        'This matter is on the Schedule 5 Part II assessment. Its work is billed from the assessed figures, not by the hour. Switch the matter to Part I in Fees / Estimate before logging time against it.',
    };
  }
  if (!partOne && !agreementId && !rateId) {
    // A matter entry on an ordinary (Part II / other schedule) file still uses
    // the client's agreed rate; the profile basis is not retroactively implied.
    return {
      ok: true,
      value: { matterId, minutes, hourlyAgreementId: null, hourlyRateId: null, rateAtEntry: clientRate },
    };
  }

  const agreement = agreementId
    ? await db.matterHourlyAgreement.findFirst({
        where: { id: agreementId, matterId },
        include: { rates: { orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'asc' }] } },
      })
    : await db.matterHourlyAgreement.findFirst({
        where: { matterId, active: true },
        orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
        include: { rates: { orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'asc' }] } },
      });

  if (!agreement) {
    return {
      ok: false,
      error: 'This matter bills by Schedule 5 Part I, but no written hourly agreement is recorded. Add the agreement in Fees / Estimate before logging billable time.',
    };
  }
  if (!agreement.active) {
    return { ok: false, error: 'That hourly agreement is not active. Choose the current agreement.' };
  }
  if (!agreement.writtenAgreement || !agreement.signedByName || !agreement.signedAt) {
    return {
      ok: false,
      error: 'The hourly agreement must be written and signed by the client before it can price time.',
    };
  }
  if (!coversDay(agreement.effectiveFrom, agreement.effectiveTo, day)) {
    return { ok: false, error: 'The hourly agreement does not cover the day this work was done.' };
  }

  let rate = rateId ? agreement.rates.find((row) => row.id === rateId) ?? null : null;
  if (rateId && !rate) {
    return { ok: false, error: 'That rate does not belong to the chosen hourly agreement.' };
  }
  if (!rate) {
    const effective = agreement.rates.filter((row) => coversDay(row.effectiveFrom, row.effectiveTo, day));
    // Prefer the timekeeper's own negotiated rate, then a matter-wide rate.
    rate =
      effective.find((row) => row.userId === userId) ??
      effective.find((row) => row.userId === null) ??
      effective[0] ??
      null;
  }
  if (!rate) {
    return { ok: false, error: 'The hourly agreement has no rate effective on the day this work was done.' };
  }
  if (!coversDay(rate.effectiveFrom, rate.effectiveTo, day)) {
    return { ok: false, error: 'The chosen rate does not cover the day this work was done.' };
  }

  return {
    ok: true,
    value: {
      matterId,
      minutes,
      hourlyAgreementId: agreement.id,
      hourlyRateId: rate.id,
      rateAtEntry: money(rate.hourlyRate),
    },
  };
}

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canSeeBilling(user.role)) {
    return NextResponse.json(
      { error: `Billing is a manager-and-above view. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const client = await loadLiveClient(id);
  if (!client) return NextResponse.json({ error: 'Client not found' }, { status: 404 });
  const scope = await billingScopeForUser(user);
  if (!canSeeClientBilling(scope, id)) {
    return NextResponse.json({ error: 'This client is outside your billing scope.' }, { status: 403 });
  }
  // Managers only see the matters in their scope; client-level rows stay
  // visible to anyone who can see the client. Owners/Admins get no filter.
  const recordWhere = billingMatterWhere(scope);

  // Version 6.44 — repair the forecast before reading it. Any ACTUAL date that
  // was seeded/imported without passing through the calendar API (or added
  // before ARO pricing existed) gets its ONE pending draft now, and untouched
  // drafts are re-priced from the current matter profile. A repair failure is
  // never allowed to blank the ledger.
  await reconcileClientCalendarDrafts({ clientId: id, user }).catch(() => undefined);

  const [entries, expenses, deposits, invoices, drafts, matters] = await Promise.all([
    db.timeEntry.findMany({
      where: { clientId: id },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      include: {
        matter: { select: { id: true, reference: true, name: true } },
        hourlyAgreement: { select: { id: true, agreementReference: true } },
        hourlyRate: { select: { id: true, label: true, hourlyRate: true } },
      },
    }),
    db.clientExpense.findMany({
      where: { clientId: id, ...recordWhere },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      include: {
        matter: { select: { id: true, reference: true, name: true } },
        invoice: { select: { id: true, number: true, createdAt: true, status: true } },
        depositApplications: {
          where: { reversedAt: null },
          include: { deposit: { select: { id: true, receivedAt: true, reference: true, amount: true, method: true } } },
          orderBy: { appliedAt: 'asc' },
        },
      },
    }),
    db.clientDeposit.findMany({
      where: { clientId: id, ...recordWhere },
      orderBy: [{ receivedAt: 'desc' }, { createdAt: 'desc' }],
      include: {
        matter: { select: { id: true, reference: true, name: true } },
        applications: {
          include: {
            clientExpense: { select: { id: true, matterId: true, description: true, type: true, date: true } },
          },
          orderBy: { appliedAt: 'asc' },
        },
      },
    }),
    db.invoice.findMany({
      where: { clientId: id, ...recordWhere },
      orderBy: { createdAt: 'desc' },
      include: { expenses: { select: { matterId: true } } },
    }),
    db.draftCharge.findMany({
      where: { clientId: id, ...recordWhere },
      select: {
        id: true,
        status: true,
        source: true,
        amount: true,
        calendarEvent: {
          select: { date: true, status: true, completionProposedAt: true, completionConfirmedAt: true },
        },
      },
    }),
    db.matter.findMany({
      where: { clientId: id, ...(scope.all ? {} : { id: { in: [...scope.matterIds] } }) },
      orderBy: { reference: 'asc' },
      select: {
        id: true,
        reference: true,
        name: true,
        feeProfile: { select: { billingBasis: true, schedule: true, transactionType: true } },
        hourlyAgreements: {
          where: { active: true },
          orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
          select: {
            id: true,
            agreementReference: true,
            writtenAgreement: true,
            signedByName: true,
            signedAt: true,
            effectiveFrom: true,
            effectiveTo: true,
            rates: {
              orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'asc' }],
              select: {
                id: true,
                label: true,
                hourlyRate: true,
                userId: true,
                effectiveFrom: true,
                effectiveTo: true,
              },
            },
          },
        },
      },
    }),
  ]);

  // Fees honor the snapshot: an entry bills at the rate of the day it was
  // logged (rateAtEntry), falling back to today's rate for rows logged
  // before any rate existed. Hours bill at 0 until a manager sets a rate —
  // the math stays honest either way.
  const fees = entries.reduce((sum, e) => sum + e.hours * (e.rateAtEntry ?? client.hourlyRate ?? 0), 0);
  const costs = expenses.reduce((sum, e) => sum + e.amount, 0);

  // Version 6.43 — a deposit balance is SUM(amount) minus LIVE applications.
  // Reversed rows stay in the ledger for audit but never reduce the balance.
  const depositRows = deposits.map((deposit) => {
    const applied = money(
      deposit.applications.filter((application) => application.reversedAt === null).reduce((sum, application) => sum + application.amount, 0)
    );
    return {
      id: deposit.id,
      clientId: deposit.clientId,
      matterId: deposit.matterId,
      matter: deposit.matter,
      amount: money(deposit.amount),
      receivedAt: deposit.receivedAt.toISOString(),
      method: deposit.method,
      reference: deposit.reference,
      notes: deposit.notes,
      createdBy: deposit.createdBy,
      createdById: deposit.createdById,
      createdAt: deposit.createdAt.toISOString(),
      updatedBy: deposit.updatedBy,
      updatedAt: deposit.updatedAt.toISOString(),
      applied,
      available: money(deposit.amount - applied),
      // A client-level deposit may pay charges on several matters. Keep its
      // real applied/available totals, but hide application details whose
      // charge sits outside this manager's scope.
      applications: deposit.applications
        .filter((application) => !application.clientExpense || canSeeBillingRecord(scope, { clientId: id, matterId: application.clientExpense.matterId }))
        .map((application) => ({
        id: application.id,
        depositId: application.depositId,
        clientExpenseId: application.clientExpenseId,
        amount: application.amount,
        appliedAt: application.appliedAt.toISOString(),
        appliedBy: application.appliedBy,
        appliedById: application.appliedById,
        notes: application.notes,
        reversedAt: application.reversedAt?.toISOString() ?? null,
        reversedBy: application.reversedBy,
        reversalReason: application.reversalReason,
        clientExpense: application.clientExpense
          ? {
              id: application.clientExpense.id,
              description: application.clientExpense.description,
              type: application.clientExpense.type,
              date: application.clientExpense.date.toISOString(),
            }
          : null,
      })),
    };
  });

  const expenseRows = expenses.map((expense) => {
    const depositApplied = money(
      expense.depositApplications.reduce((sum, application) => sum + application.amount, 0)
    );
    return {
      id: expense.id,
      date: expense.date.toISOString(),
      type: expense.type,
      description: expense.description,
      amount: expense.amount,
      matterId: expense.matterId,
      matter: expense.matter,
      addedBy: expense.addedBy,
      addedById: expense.addedById,
      createdAt: expense.createdAt.toISOString(),
      invoiceId: expense.invoiceId,
      invoiceNumber: expense.invoice?.number ?? null,
      invoicedAt: expense.invoice?.createdAt.toISOString() ?? null,
      invoiceStatus: expense.invoice?.status ?? null,
      depositApplied,
      balance: money(expense.amount - depositApplied),
      depositApplications: expense.depositApplications.map((application) => ({
        id: application.id,
        depositId: application.depositId,
        amount: application.amount,
        appliedAt: application.appliedAt.toISOString(),
        appliedBy: application.appliedBy,
        appliedById: application.appliedById,
        notes: application.notes,
        reversedAt: null,
        reversedBy: null,
        reversalReason: null,
        deposit: {
          id: application.deposit.id,
          receivedAt: application.deposit.receivedAt.toISOString(),
          reference: application.deposit.reference,
          amount: application.deposit.amount,
          method: application.deposit.method,
        },
      })),
    };
  });

  const depositAvailable = money(
    depositRows.reduce((sum, deposit) => sum + deposit.available, 0)
  );
  // Match the charges actually shown: a scoped manager must not have their
  // amount due reduced by a client-level deposit spent on a hidden matter.
  const depositApplied = money(
    expenseRows.reduce((sum, expense) => sum + expense.depositApplied, 0)
  );

  // Stage summary — derived, never stored, so Billing, the diary and the PDF
  // documents can never disagree about whether a figure is forecast or posted.
  const draftSummary = {
    forecast: 0,
    overdueForecast: 0,
    awaitingConfirmation: 0,
    readyToApprove: 0,
    manualProposal: 0,
    notBillable: 0,
    posted: 0,
  };
  for (const draft of drafts) {
    const stage = chargeStage(draft);
    if (stage === 'FORECAST') draftSummary.forecast += draft.amount;
    else if (stage === 'OVERDUE_FORECAST') draftSummary.overdueForecast += draft.amount;
    else if (stage === 'AWAITING_CONFIRMATION') draftSummary.awaitingConfirmation += draft.amount;
    else if (stage === 'READY_TO_APPROVE') draftSummary.readyToApprove += draft.amount;
    else if (stage === 'MANUAL_PROPOSAL') draftSummary.manualProposal += draft.amount;
    else if (stage === 'NOT_BILLABLE') draftSummary.notBillable += draft.amount;
    else draftSummary.posted += draft.amount;
  }

  const unbilled = expenseRows.filter((expense) => expense.invoiceId === null);
  const postedCharges = expenseRows.filter((expense) => expense.invoiceId !== null || expense.balance > 0);
  const total = money(fees + costs);

  return NextResponse.json({
    client: { id: client.id, name: client.name, hourlyRate: client.hourlyRate },
    entries: entries.map((e) => ({
      id: e.id,
      date: e.date.toISOString(),
      hours: e.hours,
      minutes: e.minutes,
      description: e.description,
      rateAtEntry: e.rateAtEntry,
      loggedBy: e.loggedBy,
      loggedById: e.loggedById,
      createdAt: e.createdAt.toISOString(),
      matterId: e.matterId,
      matter: e.matter,
      hourlyAgreementId: e.hourlyAgreementId,
      hourlyAgreement: e.hourlyAgreement,
      hourlyRateId: e.hourlyRateId,
      hourlyRate: e.hourlyRate,
      invoiceId: e.invoiceId,
    })),
    expenses: expenseRows,
    deposits: depositRows,
    invoices: invoices.filter((invoice) => canSeeInvoice(scope, invoice)).map((invoice) => ({
      id: invoice.id,
      number: invoice.number,
      from: invoice.from.toISOString(),
      to: invoice.to.toISOString(),
      totalFees: invoice.totalFees,
      totalCosts: invoice.totalCosts,
      depositApplied: invoice.depositApplied,
      amountDue: invoice.amountDue,
      status: invoice.status,
      createdAt: invoice.createdAt.toISOString(),
      createdBy: invoice.createdBy,
      sentAt: invoice.sentAt?.toISOString() ?? null,
      sentBy: invoice.sentBy,
    })),
    matters,
    draftSummary,
    unbilled: {
      count: unbilled.length,
      amount: money(unbilled.reduce((sum, expense) => sum + expense.balance, 0)),
    },
    postedCharges: {
      count: postedCharges.length,
      amount: money(postedCharges.reduce((sum, expense) => sum + expense.amount, 0)),
      balance: money(postedCharges.reduce((sum, expense) => sum + expense.balance, 0)),
    },
    totals: {
      hours: money(entries.reduce((s, e) => s + e.hours, 0)),
      fees: money(fees),
      costs: money(costs),
      total,
      depositAvailable,
      depositApplied,
      amountDue: money(total - depositApplied),
    },
  });
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canSeeBilling(user.role)) {
    return NextResponse.json(
      { error: `Setting a client's hourly rate requires manager access. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const client = await loadLiveClient(id);
  if (!client) return NextResponse.json({ error: 'Client not found' }, { status: 404 });
  const scope = await billingScopeForUser(user);
  if (!canSeeClientBilling(scope, id)) {
    return NextResponse.json({ error: 'This client is outside your billing scope.' }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  // null clears the rate; a number must be a sane positive amount.
  let rate: number | null = null;
  if (body?.hourlyRate !== null && body?.hourlyRate !== undefined) {
    const n = Number(body.hourlyRate);
    if (!Number.isFinite(n) || n <= 0 || n > 100_000_000) {
      return NextResponse.json({ error: 'The hourly rate must be a positive number.' }, { status: 400 });
    }
    rate = money(n);
  }

  await db.client.update({ where: { id }, data: { hourlyRate: rate } });

  await writeAudit(
    user.name,
    user.role,
    'BILLING_RATE_SET',
    client.name,
    rate === null ? 'Hourly rate cleared' : `Hourly rate set to KES ${rate.toLocaleString('en-KE')}/hr`
  );

  return NextResponse.json({ ok: true, hourlyRate: rate });
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  const client = await loadLiveClient(id);
  if (!client) return NextResponse.json({ error: 'Client not found' }, { status: 404 });
  // Lower staff log time against a client only when they can reach a matter
  // in that client. Managers and up are drive-wide and pass this gate too.
  if (!(await canAccessClientSpace(user, id))) {
    return NextResponse.json({ error: 'You do not have access to this client’s matters.' }, { status: 403 });
  }
  if (canSeeBilling(user.role)) {
    const scope = await billingScopeForUser(user);
    if (!canSeeClientBilling(scope, id)) {
      return NextResponse.json({ error: 'This client is outside your billing scope.' }, { status: 403 });
    }
  }

  const body = await request.json().catch(() => null);
  const date = normalizeDay(body?.date);
  if (!date) return NextResponse.json({ error: 'Pick a valid date.' }, { status: 400 });

  if (body?.kind === 'time') {
    // Every staff account except guests records the hours they worked.
    if (!canComment(user.role)) {
      return NextResponse.json(
        { error: `Your access level (${humanRole(user.role)}) cannot log hours.` },
        { status: 403 }
      );
    }
    // v6.45 — hours may be expressed as whole hours + minutes. `hours` stays
    // the billable decimal so every total and invoice keeps working, while
    // `minutes` preserves the exact timing that was recorded.
    let workedHours: number;
    let workedMinutes: number | null = null;
    if (body?.minutes !== undefined && body?.minutes !== null && body?.minutes !== '') {
      const whole = body?.hours === undefined || body?.hours === null || body?.hours === '' ? 0 : Number(body.hours);
      const mins = Number(body.minutes);
      if (!Number.isInteger(whole) || whole < 0 || whole > 24) {
        return NextResponse.json({ error: 'Whole hours must be a number between 0 and 24.' }, { status: 400 });
      }
      if (!Number.isInteger(mins) || mins < 0 || mins > 59) {
        return NextResponse.json({ error: 'Minutes must be a whole number between 0 and 59.' }, { status: 400 });
      }
      workedHours = whole + mins / 60;
      if (workedHours <= 0 || workedHours > 24) {
        return NextResponse.json({ error: 'The worked time must be more than zero and no more than 24 hours.' }, { status: 400 });
      }
      workedMinutes = Math.round(workedHours * 60);
    } else {
      workedHours = Number(body?.hours);
      if (!Number.isFinite(workedHours) || workedHours <= 0 || workedHours > 24) {
        return NextResponse.json({ error: 'Hours must be a number between 0 and 24.' }, { status: 400 });
      }
      workedHours = money(workedHours);
    }
    const description =
      typeof body?.description === 'string' && body.description.trim().length > 0 ? body.description.trim().slice(0, 500) : null;
    const matterId = typeof body?.matterId === 'string' && body.matterId.trim() ? body.matterId.trim() : null;
    const hourlyAgreementId =
      typeof body?.hourlyAgreementId === 'string' && body.hourlyAgreementId.trim() ? body.hourlyAgreementId.trim() : null;
    const hourlyRateId =
      typeof body?.hourlyRateId === 'string' && body.hourlyRateId.trim() ? body.hourlyRateId.trim() : null;

    const attribution = await resolveTimeAttribution({
      clientId: id,
      clientRate: client.hourlyRate,
      day: date,
      hours: workedHours,
      minutes: workedMinutes,
      matterId,
      agreementId: hourlyAgreementId,
      rateId: hourlyRateId,
      userId: user.id,
    });
    if (!attribution.ok) {
      return NextResponse.json({ error: attribution.error }, { status: 400 });
    }

    const entry = await db.timeEntry.create({
      data: {
        clientId: id,
        matterId: attribution.value.matterId,
        date,
        hours: money(workedHours),
        minutes: attribution.value.minutes,
        description,
        hourlyAgreementId: attribution.value.hourlyAgreementId,
        hourlyRateId: attribution.value.hourlyRateId,
        // The price of the day: the written Part I rate where one applies,
        // otherwise the client's rate RIGHT NOW.
        rateAtEntry: attribution.value.rateAtEntry,
        loggedById: user.id,
        loggedBy: user.name,
      },
    });

    await writeAudit(
      user.name,
      user.role,
      'BILLING_HOURS_LOGGED',
      client.name,
      `${entry.hours}h on ${entry.date.toISOString().slice(0, 10)}${entry.matterId ? ` · matter ${entry.matterId}` : ''}${description ? ` — ${description}` : ''}`
    );

    // No money in the answer — lower staff get a receipt, not a ledger view.
    return NextResponse.json(
      {
        entry: {
          id: entry.id,
          date: entry.date.toISOString(),
          hours: entry.hours,
          minutes: entry.minutes,
          description: entry.description,
          matterId: entry.matterId,
        },
      },
      { status: 201 }
    );
  }

  if (body?.kind === 'expense') {
    if (!canSeeBilling(user.role)) {
      return NextResponse.json(
        { error: `Charging a cost to a client requires manager access. Your access level is ${humanRole(user.role)}.` },
        { status: 403 }
      );
    }
    const type = typeof body?.type === 'string' ? body.type : null;
    if (!type || !(EXPENSE_TYPES as readonly string[]).includes(type)) {
      return NextResponse.json({ error: 'Pick a cost type: court filing, land registry, administrative, travel or other.' }, { status: 400 });
    }
    const amount = Number(body?.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000_000) {
      return NextResponse.json({ error: 'The amount must be a positive number.' }, { status: 400 });
    }
    const description =
      typeof body?.description === 'string' && body.description.trim().length > 0 ? body.description.trim().slice(0, 500) : null;

    const expense = await db.clientExpense.create({
      data: {
        clientId: id,
        type,
        description,
        amount: money(amount),
        date,
        addedById: user.id,
        addedBy: user.name,
      },
    });

    await writeAudit(
      user.name,
      user.role,
      'BILLING_COST_ADDED',
      client.name,
      `${type.replace('_', ' ').toLowerCase()} — KES ${expense.amount.toLocaleString('en-KE')}${description ? ` (${description})` : ''}`
    );

    return NextResponse.json({ expense }, { status: 201 });
  }

  return NextResponse.json({ error: 'Unknown billing row kind. Use kind: "time" or "expense".' }, { status: 400 });
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  const client = await loadLiveClient(id);
  if (!client) return NextResponse.json({ error: 'Client not found' }, { status: 404 });
  if (!(await canAccessClientSpace(user, id))) {
    return NextResponse.json({ error: 'You do not have access to this client’s matters.' }, { status: 403 });
  }
  if (canSeeBilling(user.role)) {
    const scope = await billingScopeForUser(user);
    if (!canSeeClientBilling(scope, id)) {
      return NextResponse.json({ error: 'This client is outside your billing scope.' }, { status: 403 });
    }
  }

  const url = new URL(request.url);
  const kind = url.searchParams.get('kind');
  const rowId = url.searchParams.get('id');
  if ((kind !== 'time' && kind !== 'expense') || !rowId) {
    return NextResponse.json({ error: 'Pass kind=time|expense and the row id.' }, { status: 400 });
  }

  if (kind === 'time') {
    const entry = await db.timeEntry.findFirst({ where: { id: rowId, clientId: id } });
    if (!entry) return NextResponse.json({ error: 'Time entry not found' }, { status: 404 });
    // Managers and up clean any row; lower staff only their own.
    const allowed = canSeeBilling(user.role) || entry.loggedById === user.id;
    if (!allowed) {
      return NextResponse.json({ error: 'You can only remove hours you logged yourself.' }, { status: 403 });
    }
    if (entry.invoiceId) {
      return NextResponse.json(
        { error: 'These hours are frozen on an invoice. Cancel the invoice before removing them.' },
        { status: 409 }
      );
    }
    await db.timeEntry.delete({ where: { id: rowId } });
    await writeAudit(user.name, user.role, 'BILLING_ENTRY_REMOVED', client.name, `Hours removed (${entry.hours}h on ${entry.date.toISOString().slice(0, 10)}, logged by ${entry.loggedBy})`);
    return NextResponse.json({ ok: true });
  }

  // Expenses are money facts — manager floor, same as creating one.
  if (!canSeeBilling(user.role)) {
    return NextResponse.json(
      { error: `Removing a charged cost requires manager access. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }
  const expense = await db.clientExpense.findFirst({
    where: { id: rowId, clientId: id },
    include: { depositApplications: { where: { reversedAt: null }, select: { amount: true } } },
  });
  if (!expense) return NextResponse.json({ error: 'Cost entry not found' }, { status: 404 });
  if (!canSeeBillingRecord(await billingScopeForUser(user), expense)) {
    return NextResponse.json({ error: 'This cost is outside your billing scope.' }, { status: 403 });
  }
  if (expense.invoiceId) {
    return NextResponse.json(
      { error: 'This charge is frozen on an invoice. Cancel the invoice before removing it.' },
      { status: 409 }
    );
  }
  if (expense.depositApplications.length > 0) {
    return NextResponse.json(
      { error: 'A deposit is applied to this charge. Unapply it before removing the charge.' },
      { status: 409 }
    );
  }
  await db.clientExpense.delete({ where: { id: rowId } });
  await writeAudit(user.name, user.role, 'BILLING_ENTRY_REMOVED', client.name, `Cost removed (${expense.type.replace('_', ' ').toLowerCase()} — KES ${expense.amount.toLocaleString('en-KE')})`);
  return NextResponse.json({ ok: true });
}

// v6.21 — edit a row in place. Same floor as DELETE; rateAtEntry immutable.
export async function PUT(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  const client = await loadLiveClient(id);
  if (!client) return NextResponse.json({ error: 'Client not found' }, { status: 404 });
  if (!(await canAccessClientSpace(user, id))) {
    return NextResponse.json({ error: 'You do not have access to this client’s matters.' }, { status: 403 });
  }
  if (canSeeBilling(user.role)) {
    const scope = await billingScopeForUser(user);
    if (!canSeeClientBilling(scope, id)) {
      return NextResponse.json({ error: 'This client is outside your billing scope.' }, { status: 403 });
    }
  }

  const body = await request.json().catch(() => null);
  const kind = body?.kind;
  const rowId = typeof body?.id === 'string' ? body.id : null;
  if ((kind !== 'time' && kind !== 'expense') || !rowId) {
    return NextResponse.json({ error: 'Pass kind=time|expense and the row id.' }, { status: 400 });
  }

  // Optional-field validators — a field absent from the body is untouched;
  // every present field must clear the same bounds as creation.
  const nextDay = (raw: unknown): { ok: true; value: Date } | { ok: false } => {
    const d = normalizeDay(raw);
    return d ? { ok: true, value: d } : { ok: false };
  };
  const nextDescription = (raw: unknown): string | null =>
    typeof raw === 'string' && raw.trim().length > 0 ? raw.trim().slice(0, 500) : null;

  if (kind === 'time') {
    const entry = await db.timeEntry.findFirst({ where: { id: rowId, clientId: id } });
    if (!entry) return NextResponse.json({ error: 'Time entry not found' }, { status: 404 });
    // Managers and up edit any row; lower staff only rows they logged.
    const allowed = canSeeBilling(user.role) || entry.loggedById === user.id;
    if (!allowed) {
      return NextResponse.json({ error: 'You can only edit hours you logged yourself.' }, { status: 403 });
    }

    const changes: string[] = [];
    let date = entry.date;
    if (body?.date !== undefined) {
      const d = nextDay(body.date);
      if (!d.ok) return NextResponse.json({ error: 'Pick a valid date.' }, { status: 400 });
      if (d.value.getTime() !== entry.date.getTime()) {
        date = d.value;
        changes.push(`date → ${d.value.toISOString().slice(0, 10)}`);
      }
    }
    let hours = entry.hours;
    let minutes = entry.minutes;
    if (body?.minutes !== undefined || body?.hours !== undefined) {
      if (body?.minutes !== undefined && body?.minutes !== null && body?.minutes !== '') {
        const whole = body?.hours === undefined || body?.hours === null || body?.hours === ''
          ? Math.floor(entry.hours)
          : Number(body.hours);
        const mins = Number(body.minutes);
        if (!Number.isInteger(whole) || whole < 0 || whole > 24) {
          return NextResponse.json({ error: 'Whole hours must be a number between 0 and 24.' }, { status: 400 });
        }
        if (!Number.isInteger(mins) || mins < 0 || mins > 59) {
          return NextResponse.json({ error: 'Minutes must be a whole number between 0 and 59.' }, { status: 400 });
        }
        const total = whole + mins / 60;
        if (total <= 0 || total > 24) {
          return NextResponse.json({ error: 'The worked time must be more than zero and no more than 24 hours.' }, { status: 400 });
        }
        hours = money(total);
        minutes = Math.round(total * 60);
      } else {
        const h = Number(body.hours);
        if (!Number.isFinite(h) || h <= 0 || h > 24) {
          return NextResponse.json({ error: 'Hours must be a number between 0 and 24.' }, { status: 400 });
        }
        hours = money(h);
        minutes = null;
      }
      if (hours !== entry.hours || minutes !== entry.minutes) {
        changes.push(
          `${entry.hours}h${entry.minutes ? ` (${entry.minutes}m)` : ''} → ${hours}h${minutes ? ` (${minutes}m)` : ''}`
        );
      }
    }
    let description = entry.description;
    if (body?.description !== undefined) {
      description = nextDescription(body.description);
      if (description !== entry.description) changes.push(description ? `note → "${description}"` : 'note cleared');
    }

    if (changes.length === 0) {
      return NextResponse.json({ ok: true, changed: false, entry: { id: entry.id, date: entry.date.toISOString(), hours: entry.hours, minutes: entry.minutes, description: entry.description } });
    }
    if (entry.invoiceId) {
      return NextResponse.json(
        { error: 'These hours are frozen on an invoice. Cancel the invoice before editing them.' },
        { status: 409 }
      );
    }

    const updated = await db.timeEntry.update({
      where: { id: rowId },
      data: { date, hours, minutes, description },
    });

    await writeAudit(
      user.name,
      user.role,
      'BILLING_ENTRY_EDITED',
      client.name,
      `Hours edited (${changes.join(', ')} — logged by ${entry.loggedBy})`
    );

    // Same receipt rule as POST time: no money in the answer.
    return NextResponse.json({
      ok: true,
      changed: true,
      entry: { id: updated.id, date: updated.date.toISOString(), hours: updated.hours, minutes: updated.minutes, description: updated.description },
    });
  }

  // Expenses are money facts — manager floor, same as creating or removing.
  if (!canSeeBilling(user.role)) {
    return NextResponse.json(
      { error: `Editing a charged cost requires manager access. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }
  const expense = await db.clientExpense.findFirst({
    where: { id: rowId, clientId: id },
    include: { depositApplications: { where: { reversedAt: null }, select: { amount: true } } },
  });
  if (!expense) return NextResponse.json({ error: 'Cost entry not found' }, { status: 404 });
  if (!canSeeBillingRecord(await billingScopeForUser(user), expense)) {
    return NextResponse.json({ error: 'This cost is outside your billing scope.' }, { status: 403 });
  }

  const changes: string[] = [];
  let date = expense.date;
  if (body?.date !== undefined) {
    const d = nextDay(body.date);
    if (!d.ok) return NextResponse.json({ error: 'Pick a valid date.' }, { status: 400 });
    if (d.value.getTime() !== expense.date.getTime()) {
      date = d.value;
      changes.push(`date → ${d.value.toISOString().slice(0, 10)}`);
    }
  }
  let type = expense.type;
  if (body?.type !== undefined) {
    if (typeof body.type !== 'string' || !(EXPENSE_TYPES as readonly string[]).includes(body.type)) {
      return NextResponse.json({ error: 'Pick a cost type: court filing, land registry, administrative, travel or other.' }, { status: 400 });
    }
    if (body.type !== expense.type) {
      type = body.type;
      changes.push(`${expense.type.replace('_', ' ').toLowerCase()} → ${body.type.replace('_', ' ').toLowerCase()}`);
    }
  }
  let amount = expense.amount;
  if (body?.amount !== undefined) {
    const a = Number(body.amount);
    if (!Number.isFinite(a) || a <= 0 || a > 1_000_000_000) {
      return NextResponse.json({ error: 'The amount must be a positive number.' }, { status: 400 });
    }
    amount = money(a);
    if (amount !== expense.amount) changes.push(`KES ${expense.amount.toLocaleString('en-KE')} → KES ${amount.toLocaleString('en-KE')}`);
  }
  let description = expense.description;
  if (body?.description !== undefined) {
    description = nextDescription(body.description);
    if (description !== expense.description) changes.push(description ? `note → "${description}"` : 'note cleared');
  }

  if (changes.length === 0) {
    return NextResponse.json({ ok: true, changed: false, expense });
  }

  // A posted charge that is already frozen on an invoice or paid by a deposit
  // is not a free-standing row any more: editing it would silently rewrite an
  // issued document or break the deposit's applied balance.
  if (expense.invoiceId) {
    return NextResponse.json(
      { error: 'This charge is frozen on an invoice. Cancel the invoice before editing it.' },
      { status: 409 }
    );
  }
  const applied = expense.depositApplications.reduce((sum, application) => sum + application.amount, 0);
  if (amount + 0.004 < applied) {
    return NextResponse.json(
      { error: `A deposit of KES ${money(applied).toLocaleString('en-KE')} is applied. Unapply it before lowering the charge.` },
      { status: 409 }
    );
  }

  const updated = await db.clientExpense.update({
    where: { id: rowId },
    data: { date, type, amount, description },
  });

  await writeAudit(user.name, user.role, 'BILLING_ENTRY_EDITED', client.name, `Cost edited (${changes.join(', ')})`);

  return NextResponse.json({ ok: true, changed: true, expense: updated });
}
