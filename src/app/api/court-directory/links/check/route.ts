// POST /api/court-directory/links/check — record that someone checked a
// curated hearing link today. This is a CHECK, not a directory edit: any
// internal staff member who opens the event may record it. The checker's name,
// the time and the audit action are saved. The URL itself never changes here.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canComment } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';

export async function POST(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (user.isClient || !canComment(user.role)) {
    return NextResponse.json(
      { error: `Only internal staff can check a court link. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const id = typeof body?.id === 'string' && body.id.trim() ? body.id.trim() : null;
  if (!id) return NextResponse.json({ error: 'Identify the hearing link to check.' }, { status: 400 });

  const link = await db.courtHearingLink.findUnique({ where: { id }, include: { court: { select: { name: true } } } });
  if (!link) return NextResponse.json({ error: 'Hearing link not found.' }, { status: 404 });

  const checkedAt = new Date();
  const updated = await db.courtHearingLink.update({
    where: { id },
    data: { lastCheckedAt: checkedAt, lastCheckedBy: user.name },
  });
  await writeAudit(
    user.name,
    user.role,
    'COURT_DIRECTORY_LINK_CHECKED',
    `${link.court.name} — ${link.officialName}`,
    `Link checked today: ${checkedAt.toISOString()}`
  );
  return NextResponse.json({ link: updated });
}
