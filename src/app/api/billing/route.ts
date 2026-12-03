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
    return {
      id: c.id,
      name: c.name,
      hourlyRate: c.hourlyRate,
      hours: money(hours),
      fees: money(fees),
      costs: money(costs),
      total: money(total),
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
      depositAvailable: money(rows.reduce((s, r) => s + r.depositAvailable, 0)),
      depositApplied: money(rows.reduce((s, r) => s + r.depositApplied, 0)),
      amountDue: money(rows.reduce((s, r) => s + r.amountDue, 0)),
      clients: rows.length,
      billedClients: rows.filter((r) => r.total > 0).length,
    },
    clients: rows.sort((a, b) => b.amountDue - a.amountDue),
  });
}
