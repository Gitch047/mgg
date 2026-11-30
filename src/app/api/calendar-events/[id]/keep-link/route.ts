// POST /api/calendar-events/[id]/keep-link — the "Keep this link" answer on a
// court-directory refresh prompt. It changes nothing about the link; it only
// records the decision so the audit trail shows that the prompt was seen and
// answered. This is deliberately separate from a directory edit.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canComment } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { canAccessCalendarEvent } from '@/lib/matter-access';

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canComment(user.role)) {
    return NextResponse.json(
      { error: `You cannot answer a court-link prompt. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }
  const event = await db.calendarEvent.findUnique({
    where: { id, deletedAt: null },
    select: {
      id: true,
      title: true,
      clientId: true,
      folderId: true,
      documentId: true,
      meetingUrlEdited: true,
      hearingLinkId: true,
      assignedToId: true,
      createdBy: true,
    },
  });
  if (!event) return NextResponse.json({ error: 'Calendar event not found.' }, { status: 404 });
  if (!(await canAccessCalendarEvent(user, event))) {
    return NextResponse.json({ error: 'You do not have access to this date’s matter.' }, { status: 403 });
  }

  await writeAudit(
    user.name,
    user.role,
    'COURT_LINK_KEPT',
    event.title,
    `${event.meetingUrlEdited ? 'Kept the changed meeting link on this date' : 'Kept the curated meeting link on this date'}; the directory was not changed.`
  );
  return NextResponse.json({ ok: true });
}
