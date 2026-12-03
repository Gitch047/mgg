// Temporary — full CRIM-001 diary event details. Deleted after use.
import { db } from '@/lib/db';
const events = await db.calendarEvent.findMany({
  where: { id: { in: ['cmx3obpcy000afi14nsjcejoe', 'cmx3obpee000cfi14glsdc5ch'] } },
  select: {
    id: true, title: true, notes: true, eventType: true, kind: true, status: true,
    date: true, allDay: true, startTime: true, courtId: true,
    court: { select: { id: true, name: true, location: true } },
    hearingLink: { select: { officialName: true, platform: true, url: true } },
    meetingUrl: true, physicalFileRef: true, mismatchNote: true,
  },
});
console.log(JSON.stringify(events, null, 2));
await db.$disconnect();
