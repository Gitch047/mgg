// One-time data tidy-up after adding CalendarEvent.prepLeadDays.
// Automatic prep dates used to carry a hidden [AUTO_PREP_LEAD_DAYS:n] tag in
// their Notes. This copies the number into the real field and gives Notes back
// to the user. Safe to run more than once: rows without the tag are left alone.
import { PrismaClient } from '@prisma/client';

const db = new PrismaClient();
const FIND = /\[AUTO_PREP_LEAD_DAYS:(\d+)\]/;
const STRIP = /\[AUTO_PREP_LEAD_DAYS:\d+\]\s?/g;

const rows = await db.calendarEvent.findMany({
  where: { notes: { contains: '[AUTO_PREP_LEAD_DAYS:' } },
  select: { id: true, notes: true },
});

let updated = 0;
let skipped = 0;

for (const row of rows) {
  const notes = row.notes ?? '';
  const match = notes.match(FIND);
  if (!match) {
    skipped += 1;
    continue;
  }
  const leadDays = Number(match[1]);
  if (!Number.isInteger(leadDays) || leadDays < 0) {
    skipped += 1;
    continue;
  }
  const cleanNotes = notes.replace(STRIP, '').trim();
  await db.calendarEvent.update({
    where: { id: row.id },
    data: { prepLeadDays: leadDays, notes: cleanNotes || null },
  });
  updated += 1;
}

console.log(`prepLeadDays backfill: ${updated} updated, ${skipped} skipped`);
await db.$disconnect();
