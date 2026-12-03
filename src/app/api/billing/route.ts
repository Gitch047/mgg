// /api/billing — Version 6.19, the FIRM billing snapshot (live, no more
// sample data). One GET for the drive's Billing sheet: totals across every
// live client plus a per-client breakdown ordered by billable value.
//
// Gate: canSeeBilling — managers, owners and the admin. This route reads
// only; rows are added on /api/clients/[id]/billing. Recycled clients are
// excluded — their ledger left the wall with their card.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canSeeBilling } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { billingMatterWhere, billingScopeForUser } from '@/lib/billing-access';
import { chargeStage, type ChargeStage } from '@/lib/billing-stage';
import { reconcileVisibleCalendarDrafts } from '@/lib/billing-pricing';

const money = (n: number) => Math.round(n * 100) / 100;

export async function GET(request: Request) {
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

  const scope = await billingScopeForUser(user);
  const recordWhere = billingMatterWhere(scope);

  // Version 6.44 — a diary date belongs in the firm snapshot even before it is
  // approved. Backfill any missing drafts (seeded/imported dates) so the
  // forecast below is complete; only the untouched pending rows are refreshed.
  await reconcileVisibleCalendarDrafts({
    clientIds: scope.all ? undefined : [...scope.clientIds],
    user,
    missingOnly: true,
  }).catch(() => undefined);

  const clients = await db.client.findMany({
    where: {
      deletedAt: null,
      ...(scope.all ? {} : { id: { in: [...scope.clientIds] } }),
    },
    select: {
      id: true,
      name: true,
      hourlyRate: true,
      timeEntries: { select: { hours: true, rateAtEntry: true } },
      expenses: {
        where: recordWhere,
        select: {
          amount: true,
          depositApplications: { where: { reversedAt: null }, select: { amount: true } },
        },
      },
      deposits: {
        where: recordWhere,
        select: {
          amount: true,
          applications: { where: { reversedAt: null }, select: { amount: true } },
        },
      },
    },
    orderBy: { name: 'asc' },
  });

  // Forecast/queue rows are read from the SAME drafts the client ledger shows.
  // Posted drafts are excluded from the pipeline totals because the posted
  // ClientExpense is already counted in fees/costs below.
  const drafts = await db.draftCharge.findMany({
    where: {
      clientId: { in: clients.map((client) => client.id) },
      ...recordWhere,
    },
    select: {
      clientId: true,
      amount: true,
      status: true,
      source: true,
      createdAt: true,
      calendarEvent: {
        select: { date: true, status: true, completionProposedAt: true, completionConfirmedAt: true },
      },
    },
  });

  const emptyStages = () => ({
    forecast: 0,
    overdueForecast: 0,
    awaitingConfirmation: 0,
    readyToApprove: 0,
    manualProposal: 0,
    notBillable: 0,
  });
  const stagesByClient = new Map<string, ReturnType<typeof emptyStages>>();
  for (const draft of drafts) {
    const stages = stagesByClient.get(draft.clientId) ?? emptyStages();
    const stage: ChargeStage = chargeStage(draft);
    if (stage === 'FORECAST') stages.forecast += draft.amount;
    else if (stage === 'OVERDUE_FORECAST') stages.overdueForecast += draft.amount;
    else if (stage === 'AWAITING_CONFIRMATION') stages.awaitingConfirmation += draft.amount;
    else if (stage === 'READY_TO_APPROVE') stages.readyToApprove += draft.amount;
    else if (stage === 'MANUAL_PROPOSAL') stages.manualProposal += draft.amount;
    else if (stage === 'NOT_BILLABLE') stages.notBillable += draft.amount;
    stagesByClient.set(draft.clientId, stages);
  }

  const rows = clients.map((c) => {
    const hours = c.timeEntries.reduce((s, e) => s + e.hours, 0);
    // Same snapshot-honoring math as the per-client ledger.
    const fees = c.timeEntries.reduce((s, e) => s + e.hours * (e.rateAtEntry ?? c.hourlyRate ?? 0), 0);
    const costs = c.expenses.reduce((s, e) => s + e.amount, 0);
    // Applied money that counts against THIS manager's visible charges comes
    // from those charges' own applications. A client-level deposit may also be
    // applied to another matter; that part is hidden, so it must not silently
    // reduce this manager's amount due.
    const depositApplied = c.expenses.reduce(
      (sum, expense) => sum + expense.depositApplications.reduce((inner, application) => inner + application.amount, 0),
      0
    );
    // Available money is still the deposit's real balance across every live
    // application, because a client-level deposit is client money.
    const liveDepositApplications = c.deposits.reduce(
      (sum, deposit) => sum + deposit.applications.reduce((inner, application) => inner + application.amount, 0),
      0
    );
    const depositAvailable = c.deposits.reduce((sum, deposit) => sum + deposit.amount, 0) - liveDepositApplications;
    const total = fees + costs;
    const stages = stagesByClient.get(c.id) ?? emptyStages();
    const forecast = stages.forecast + stages.overdueForecast;
    const incurred = stages.awaitingConfirmation + stages.readyToApprove;
    return {
      id: c.id,
      name: c.name,
      hourlyRate: c.hourlyRate,
      hours: money(hours),
      fees: money(fees),
      costs: money(costs),
      total: money(total),
      forecast: money(forecast),
      incurred: money(incurred),
      readyToApprove: money(stages.readyToApprove),
      proposed: money(forecast + incurred + stages.manualProposal),
      depositAvailable: money(depositAvailable),
      depositApplied: money(depositApplied),
      amountDue: money(total - depositApplied),
    };
  });

  return NextResponse.json({
    totals: {
      hours: money(rows.reduce((s, r) => s + r.hours, 0)),
      fees: money(rows.reduce((s, r) => s + r.fees, 0)),
      costs: money(rows.reduce((s, r) => s + r.costs, 0)),
      total: money(rows.reduce((s, r) => s + r.total, 0)),
      forecast: money(rows.reduce((s, r) => s + r.forecast, 0)),
      incurred: money(rows.reduce((s, r) => s + r.incurred, 0)),
      readyToApprove: money(rows.reduce((s, r) => s + r.readyToApprove, 0)),
      proposed: money(rows.reduce((s, r) => s + r.proposed, 0)),
      depositAvailable: money(rows.reduce((s, r) => s + r.depositAvailable, 0)),
      depositApplied: money(rows.reduce((s, r) => s + r.depositApplied, 0)),
      amountDue: money(rows.reduce((s, r) => s + r.amountDue, 0)),
      clients: rows.length,
      billedClients: rows.filter((r) => r.total > 0).length,
    },
    clients: rows.sort((a, b) => b.amountDue - a.amountDue),
  });
}
