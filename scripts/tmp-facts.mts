// Temporary — profiles, facts, departments and any High Court text for CRIM-001.
import { db } from '@/lib/db';
const matter = await db.matter.findFirst({ where: { reference: 'CRIM-001' }, select: { id: true, clientId: true } });
const profiles = await db.matterFeeProfile.findMany({
  select: { matterId: true, schedule: true, transactionType: true, courtLevel: true, courtName: true, side: true, basis: true },
});
const facts = matter ? await db.matterFact.findMany({ where: { matterId: matter.id }, select: { id: true, type: true, rawValue: true, normalizedValue: true, notes: true, verification: true } }) : [];
const departments = await db.department.findMany({ select: { id: true, name: true } });
const bailFolder = matter ? await db.folder.findFirst({ where: { matterId: matter.id, name: 'Bail & Bond' }, select: { id: true, name: true } }) : null;
const events = bailFolder ? await db.calendarEvent.findMany({
  where: { folderId: bailFolder.id },
  select: { title: true, courtId: true, court: { select: { name: true } }, meetingUrl: true, notes: true },
}) : [];
console.log(JSON.stringify({ profiles, facts, departments, bailFolder, events }, null, 2));
await db.$disconnect();
