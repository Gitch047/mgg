// /api/court-directory — the controlled list of virtual-hearing courts.
// Every signed-in staff member may read it (the calendar autofills from here);
// only managers, owners and admins may curate it. All writes are audited.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canComment, canManageCourtDirectory } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';

export async function GET(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (user.isClient || !canComment(user.role)) {
    return NextResponse.json(
      { error: `The court directory is a staff view. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const courts = await db.court.findMany({
    orderBy: { name: 'asc' },
    include: { links: { orderBy: [{ officialName: 'asc' }] } },
  });
  return NextResponse.json({ courts });
}

export async function POST(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canManageCourtDirectory(user.role)) {
    return NextResponse.json({ error: 'Only a manager, owner or admin can manage the court directory.' }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const location = typeof body?.location === 'string' && body.location.trim() ? body.location.trim() : null;
  if (!name) return NextResponse.json({ error: 'Give the court a name.' }, { status: 400 });

  const existing = await db.court.findUnique({ where: { name } });
  if (existing) return NextResponse.json({ error: 'That court is already in the directory.' }, { status: 409 });

  const court = await db.court.create({
    data: { name, location },
    include: { links: { orderBy: [{ officialName: 'asc' }] } },
  });
  await writeAudit(user.name, user.role, 'COURT_DIRECTORY_COURT_ADDED', name, location ? `Location: ${location}` : undefined);

  return NextResponse.json({ court }, { status: 201 });
}
