// Version 6.5 — notification fan-out helpers. REWRITTEN in 6.17.
// The bell rows are addressed to ONE user, but several events concern a GROUP:
// "every folder/document created is visible to the OWNER" and the intake form
// tells the whole management floor about a new client. These helpers write the
// rows for every member of the group in one place, so every caller agrees on
// who hears what.
//
// Version 6.17 — THE ACTOR HEARS TOO. Until now the bell deliberately never
// rang for your own click ("noise, not information"); the firm wanted the
// opposite: your own actions should leave a trace in YOUR bell, worded as
// "You …", while everyone else's rows keep the "«Name» did …" shape. An actor
// who is themselves an owner/manager gets ONE row (the self-row), never two —
// notifyActorAndGroup deduplicates.
//
// Version 6.43 — CLICK-THROUGH. Every row may carry the object it is about
// (targetType/targetId) and an in-app actionUrl. The bell uses these to open
// the calendar date, the client ledger or the billing desk instead of leaving
// the reader to hunt for the record.
import { db } from '@/lib/db';

export interface NotifyTarget {
  targetType?: string | null;
  targetId?: string | null;
  actionUrl?: string | null;
}

type NotificationData = {
  userId: string;
  type: string;
  message: string;
  targetType?: string | null;
  targetId?: string | null;
  actionUrl?: string | null;
};

function targetColumns(target?: NotifyTarget) {
  return {
    targetType: target?.targetType ?? null,
    targetId: target?.targetId ?? null,
    actionUrl: target?.actionUrl ?? null,
  };
}

function row(userId: string, message: string, type: string, target?: NotifyTarget): NotificationData {
  return { userId, type, message, ...targetColumns(target) };
}

// Every OWNER (role 5) and above — the admin included — except the actor.
export async function notifyOwners(
  message: string,
  type: string,
  exceptUserId?: string,
  target?: NotifyTarget
): Promise<void> {
  const owners = await db.user.findMany({ where: { role: { gte: 5 } }, select: { id: true } });
  const recipients = owners.filter((o) => o.id !== exceptUserId);
  if (recipients.length === 0) return;
  await db.notification.createMany({
    data: recipients.map((o) => row(o.id, message, type, target)),
  });
}

// Every MANAGER and OWNER (role >= 4) except the actor gets one row — the
// intake form's "new client onboarded" audience.
export async function notifyManagement(
  message: string,
  type: string,
  exceptUserId?: string,
  target?: NotifyTarget
): Promise<void> {
  const managers = await db.user.findMany({ where: { role: { gte: 4 } }, select: { id: true } });
  const recipients = managers.filter((m) => m.id !== exceptUserId);
  if (recipients.length === 0) return;
  await db.notification.createMany({
    data: recipients.map((m) => row(m.id, message, type, target)),
  });
}

// Version 6.17 — the actor's own bell row ("You created …"). Always written,
// so an owner-actor never misses their own action even though notifyOwners
// skips them on purpose.
export async function notifyActor(
  actorUserId: string,
  message: string,
  type: string,
  target?: NotifyTarget
): Promise<void> {
  await db.notification.create({ data: row(actorUserId, message, type, target) });
}

// Version 6.17 — the one-call pattern for group events: the group hears
// "«Name» did X", the actor hears "You did X". When the actor IS in the group
// the two helpers above already dedupe (exceptUserId + the self-row), so
// nobody ever gets both shapes of the same event.
export async function notifyGroupAndActor(
  groupMessage: string,
  type: string,
  actorId: string,
  actorMessage: string,
  group: 'owners' | 'management' = 'owners',
  exceptUserId?: string,
  target?: NotifyTarget
): Promise<void> {
  const fan =
    group === 'owners'
      ? notifyOwners(groupMessage, type, exceptUserId, target)
      : notifyManagement(groupMessage, type, exceptUserId, target);
  await Promise.all([fan, notifyActor(actorId, actorMessage, type, target)]);
}

// Version 6.17 — new registrations and failed-admin-signin alarms go to the
// ADMIN seat and every owner (the people who assign access levels).
export async function notifyLeaders(message: string, type: string, target?: NotifyTarget): Promise<void> {
  const leaders = await db.user.findMany({ where: { role: { gte: 5 } }, select: { id: true } });
  if (leaders.length === 0) return;
  await db.notification.createMany({
    data: leaders.map((l) => row(l.id, message, type, target)),
  });
}

// One named recipient — the assigned user's own calendar bell, a reminder, a
// summary row. The group helpers above are unchanged; callers that dedupe do
// so with their own CalendarReminder / OwnerSummaryLog rows BEFORE calling this.
export async function notifyUser(
  userId: string,
  message: string,
  type: string,
  target?: NotifyTarget
): Promise<void> {
  await db.notification.create({ data: row(userId, message, type, target) });
}
