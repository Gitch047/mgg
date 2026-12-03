// Version 6.44 — one-time repair for diary dates that never reached Billing.
//
// Calendar POST/PATCH already create one pending ARO draft per ACTUAL date, but
// rows inserted by the seed or imported straight into the database bypass that
// path. This script walks every live ACTUAL date, creates the missing draft and
// re-prices untouched proposals from the current matter fee profile. An approved
// or rejected draft is never reopened, and a human-adjusted figure is kept.
//
// Safe to run more than once: existing pending drafts are refreshed, missing
// drafts are created, and nothing is posted to the client ledger.
import { db } from '@/lib/db';
import { reconcileVisibleCalendarDrafts } from '@/lib/billing-pricing';

const systemActor = { id: 'system-calendar-backfill', name: 'Calendar backfill' };

async function main() {
  const result = await reconcileVisibleCalendarDrafts({ user: systemActor });
  console.log(
    `Calendar draft backfill: ${result.checked} date(s) checked, ${result.created} draft(s) created, ` +
      `${result.refreshed} re-priced, ${result.failed} failed.`
  );

  // Report the dates that still have no ARO figure so the reason is visible
  // instead of leaving a silent zero in Billing.
  const unpriced = await db.draftCharge.findMany({
    where: { source: 'ARO_CALENDAR', status: 'PENDING', calculatedAmount: 0 },
    select: {
      id: true,
      amount: true,
      note: true,
      calendarEvent: { select: { id: true, title: true, date: true } },
      matter: { select: { reference: true } },
      client: { select: { name: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
  if (unpriced.length > 0) {
    console.log(`\n${unpriced.length} draft(s) still need a human figure:`);
    for (const draft of unpriced) {
      const event = draft.calendarEvent;
      console.log(
        `- ${event?.title ?? '(event removed)'} · ${draft.client.name}` +
          `${draft.matter ? ` · ${draft.matter.reference}` : ' · client-level'}` +
          `${event ? ` · ${event.date.toISOString().slice(0, 10)}` : ''}` +
          `\n  ${draft.note ?? 'No reason recorded.'}`
      );
    }
  }
}

main()
  .catch((error) => {
    console.error('Calendar draft backfill failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await db.$disconnect();
  });
