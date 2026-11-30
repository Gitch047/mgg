// GET  /api/deletion-requests — the owner's APPROVALS inbox (Version 4).
//      PENDING requests, newest first, each naming the target and requester.
// PATCH /api/deletion-requests/[id] lives beside it: an owner approves or
// rejects. Approval DELETES the account (grants cascade with it); rejection
// leaves everything untouched. Both outcomes are audited and both notify the
// manager who asked (DELETION_RESOLVED) — the Version 5 bell.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canApproveDeletions } from '@/lib/acl';
import { getUserFromRequest } from '@/lib/server-auth';

export async function GET(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  if (!canApproveDeletions(user.role)) {
    return NextResponse.json({ error: 'Only owners and the administrator can see the deletion approval inbox.' }, { status: 403 });
  }

  const pending = await db.deletionRequest.findMany({
    where: { status: 'PENDING' },
    orderBy: { createdAt: 'desc' },
  });
  const resolved = await db.deletionRequest.findMany({
    where: { status: { not: 'PENDING' } },
    orderBy: { resolvedAt: 'desc' },
    take: 20,
  });

  return NextResponse.json({ pending, resolved });
}
