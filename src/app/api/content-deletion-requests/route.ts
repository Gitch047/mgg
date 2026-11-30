// /api/content-deletion-requests — the Version 6.5 file-and-folder approval
// inbox, read side. Version 4 gave ACCOUNT deletions an owner-approval loop;
// Version 6.5 extends the same loop to documents and folders: a MANAGER's
// delete records a PENDING request (the route that accepts it lives beside
// the DELETE handlers), and this inbox lists them for the owner.
// GET -> owner only. PENDING first, then the 20 most recent resolved.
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

  const pending = await db.contentDeletionRequest.findMany({
    where: { status: 'PENDING' },
    orderBy: { createdAt: 'desc' },
  });
  const resolved = await db.contentDeletionRequest.findMany({
    where: { status: { not: 'PENDING' } },
    orderBy: { resolvedAt: 'desc' },
    take: 20,
  });

  return NextResponse.json({ pending, resolved });
}
