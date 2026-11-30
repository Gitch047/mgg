// /api/clients/[id]/visit — Version 6.22, the billing-recents trail stamp.
//
// POST -> the drive view calls this fire-and-forget every time the signed-in
//         user is standing anywhere inside a client's folder (the root or a
//         subfolder — the wall derives the client from the breadcrumb, so
//         depth does not matter). The server UPSERTS one ClientVisit row per
//         user × client: the row is created on first visit and its
//         visitedAt is bumped on every later one, so the billing dialog's
//         "Recent clients" strip reads each person's true top three.
//
// Gate: any authenticated user may stamp. The visit itself leaks no money —
// the ledger endpoints behind the strip re-check canSeeBilling on every
// call, and a user who cannot open a client folder never fires this route.
// A dead client id answers 404 without creating an orphan row.
//
// No audit line on purpose: this is a navigation footprint, not a money or
// access event — the audit trail stays a history of changes.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canAccessClientSpace } from '@/lib/matter-access';
import { getUserFromRequest } from '@/lib/server-auth';

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  // Only stamp visits to clients that exist. Live-or-binned is deliberately
  // not checked: stamping is harmless either way, and the /api/billing/recent
  // reader joins against live clients so a binned chip never surfaces.
  const client = await db.client.findUnique({ where: { id }, select: { id: true } });
  if (!client) {
    return NextResponse.json({ error: 'That client folder no longer exists.' }, { status: 404 });
  }
  if (!(await canAccessClientSpace(user, id))) {
    return NextResponse.json({ error: 'You do not have access to this client’s matters.' }, { status: 403 });
  }

  await db.clientVisit.upsert({
    where: { userId_clientId: { userId: user.id, clientId: id } },
    create: { userId: user.id, clientId: id, visitedAt: new Date() },
    update: { visitedAt: new Date() },
  });

  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}
