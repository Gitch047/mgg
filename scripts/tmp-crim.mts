// Temporary — inspect CRIM-001, Bail & Bond, its events and any court field.
import { db } from '@/lib/db';
const matter = await db.matter.findFirst({
  where: { reference: 'CRIM-001' },
  select: {
    id: true, reference: true, name: true, clientId: true,
    feeProfile: true,
    folders: { select: { id: true, name: true } },
    documents: { select: { id: true, title: true, folderId: true } },
  },
});
if (!matter) throw new Error('CRIM-001 not found');
const events = await db.calendarEvent.findMany({
  where: {
    deletedAt: null,
    OR: [
      { folder: { is: { matterId: matter.id } } },
      { document: { is: { matterId: matter.id } } },
      { clientId: matter.clientId },
    ],
  },
  select: {
    id: true, title: true, eventType: true, kind: true, status: true, date: true,
    courtId: true, court: { select: { id: true, name: true, location: true } },
    hearingLink: { select: { id: true, officialName: true, platform: true } },
    folderId: true, folder: { select: { name: true, matterId: true } },
    documentId: true, document: { select: { title: true, matterId: true } },
  },
  orderBy: { date: 'asc' },
});
console.log(JSON.stringify({ matter, events }, null, 2));
const courts = await db.court.findMany({ select: { id: true, name: true, location: true } });
console.log('courts:', JSON.stringify(courts, null, 2));
await db.$disconnect();
