// GET /api/billing/recent — Version 6.22, the billing dialog's RECENT
// CLIENTS strip. Answers the three client folders THIS user stood in most
// recently (the drive view stamps a ClientVisit on arrival, root or any
// subfolder). Live clients only: the where clause joins against
// Client.deletedAt = null, so a recycled client's chip vanishes until (and
// unless) its card is restored — and if it was purged, the row cascade
// deleted the visit anyway.
//
// Gate: canSeeBilling — the strip lives inside the manager-and-up billing
// dialog, and every figure it leads to (hours, fees, costs) is money.
//
// The answer carries ids, names and visit times, NOT billing figures: the
// dialog already holds the full billing summary from /api/billing and maps
// these ids onto its rows, so there is exactly one source of money numbers.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canSeeBilling } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { billingScopeForUser } from '@/lib/billing-access';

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
  const visits = await db.clientVisit.findMany({
    where: {
      userId: user.id,
      client: { deletedAt: null },
      ...(scope.all ? {} : { clientId: { in: [...scope.clientIds] } }),
    },
    orderBy: { visitedAt: 'desc' },
    take: 3,
    select: {
      clientId: true,
      visitedAt: true,
      client: { select: { name: true } },
    },
  });

  return NextResponse.json(
    {
      clients: visits.map((v) => ({
        id: v.clientId,
        name: v.client.name,
        visitedAt: v.visitedAt.toISOString(),
      })),
    },
    { headers: { 'Cache-Control': 'no-store, must-revalidate' } }
  );
}
