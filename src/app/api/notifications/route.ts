// /api/notifications — the Version 5 notification bell.
// GET   -> this account's notifications, newest first (30), plus the unread
//          count; the client polls every 60 seconds.
// PATCH -> mark them read. Body { id } marks ONE row; an empty body marks ALL.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getUserFromRequest } from '@/lib/server-auth';

export async function GET(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  const [notifications, unread] = await Promise.all([
    db.notification.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),
    db.notification.count({ where: { userId: user.id, read: false } }),
  ]);

  return NextResponse.json({ notifications, unread });
}

export async function PATCH(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  if (body && typeof body.id === 'string') {
    await db.notification.updateMany({ where: { id: body.id, userId: user.id }, data: { read: true } });
  } else {
    await db.notification.updateMany({ where: { userId: user.id, read: false }, data: { read: true } });
  }

  return NextResponse.json({ ok: true });
}
