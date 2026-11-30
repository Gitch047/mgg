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

  const clients = await db.client.findMany({
    where: { deletedAt: null },
    select: {
      id: true,
      name: true,
      hourlyRate: true,
      timeEntries: { select: { hours: true, rateAtEntry: true } },
      expenses: { select: { amount: true } },
    },
    orderBy: { name: 'asc' },
  });

  const rows = clients.map((c) => {
    const hours = c.timeEntries.reduce((s, e) => s + e.hours, 0);
    // Same snapshot-honoring math as the per-client ledger.
    const fees = c.timeEntries.reduce((s, e) => s + e.hours * (e.rateAtEntry ?? c.hourlyRate ?? 0), 0);
    const costs = c.expenses.reduce((s, e) => s + e.amount, 0);
    return {
      id: c.id,
      name: c.name,
      hourlyRate: c.hourlyRate,
      hours: money(hours),
      fees: money(fees),
      costs: money(costs),
      total: money(fees + costs),
    };
  });

  return NextResponse.json({
    totals: {
      hours: money(rows.reduce((s, r) => s + r.hours, 0)),
      fees: money(rows.reduce((s, r) => s + r.fees, 0)),
      costs: money(rows.reduce((s, r) => s + r.costs, 0)),
      total: money(rows.reduce((s, r) => s + r.total, 0)),
      clients: rows.length,
      billedClients: rows.filter((r) => r.total > 0).length,
    },
    clients: rows.sort((a, b) => b.total - a.total),
  });
}
