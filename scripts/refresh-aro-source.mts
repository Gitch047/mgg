// Version 6.45.1 — refresh the ARO rule set's source metadata after a check.
//
// This is deliberately NOT a seeder. It updates only the metadata of the one
// seeded "MGG starter scale" rule set: its version label, primary source,
// review status, approver and last-checked date. It never edits a rule, a fee
// profile, a cost line, a draft charge, an invoice or a time entry.
//
// Usage:
//   npm run db:refresh-aro-source             (writes)
//   npm run db:refresh-aro-source -- --dry-run
//
// Safety: it refuses to run with NODE_ENV=production unless --allow-production
// is passed explicitly.

import { PrismaClient } from '@prisma/client';
import { ARO_CONSOLIDATED_SOURCE, STATUTE_CHECK } from '../src/lib/aro-statute';

const prisma = new PrismaClient();
const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const allowProduction = args.has('--allow-production');

const TARGET_NAME = 'MGG starter scale';
const NEXT_VERSION = '2026-12-05-kenya-law-source-checked';

const NEXT_NOTES =
  'Figures transcribed from the Kenya Law consolidated Advocates (Remuneration) Order, version dated 31 December 2022, and cross-checked against the LSK copy of L.N. 35/2014, pp. 279–299. ' +
  'Kenya Law lists the 2022 consolidation as the latest version; no later amendment was published at the last check. ' +
  'Paragraph 49A and section 45(1)(c) of the Advocates Act are transcribed verbatim in src/lib/aro-statute.ts. ' +
  'The current court-fee schedule remains outside this set; the FILING rule stays inactive until it is entered.';

async function main() {
  if (process.env.NODE_ENV === 'production' && !allowProduction) {
    throw new Error(
      'Refusing to refresh ARO metadata with NODE_ENV=production. Review the change and pass --allow-production explicitly.'
    );
  }

  const ruleSets = await prisma.aroRuleSet.findMany({
    where: { name: TARGET_NAME, active: true },
    orderBy: [{ createdAt: 'asc' }],
    select: {
      id: true,
      name: true,
      version: true,
      verified: true,
      source: true,
      _count: { select: { rules: true } },
    },
  });

  if (ruleSets.length === 0) {
    console.log(`No active rule set named "${TARGET_NAME}" found. Nothing to refresh.`);
    return;
  }

  // Only a set that actually carries rules may be marked verified. A legacy
  // zero-amount skeleton with the same name must never inherit the source check.
  const populated = ruleSets.filter((set) => set._count.rules > 0);
  if (populated.length === 0) {
    throw new Error(
      `Every active "${TARGET_NAME}" rule set is empty. Refusing to mark an empty skeleton verified.`
    );
  }
  if (populated.length > 1) {
    console.log(
      `Found ${populated.length} populated active rule sets named "${TARGET_NAME}". Refreshing the oldest only; review the others by hand.`
    );
  }

  const target = populated[0];
  console.log(
    `Rule set: ${target.name} v${target.version} (verified=${target.verified}, ${target._count.rules} rules)`
  );
  console.log(`Source before: ${target.source ?? 'not recorded'}`);
  console.log(`Source after:  ${ARO_CONSOLIDATED_SOURCE}`);
  console.log(`Source check:  ${STATUTE_CHECK.checkedOn} — ${STATUTE_CHECK.note}`);

  if (dryRun) {
    console.log('Dry run: nothing was written.');
    return;
  }

  await prisma.aroRuleSet.update({
    where: { id: target.id },
    data: {
      version: NEXT_VERSION,
      source: ARO_CONSOLIDATED_SOURCE,
      verified: true,
      approvedBy: 'Kenya Law source check',
      approvedAt: new Date(),
      lastCheckedAt: new Date(),
      notes: NEXT_NOTES,
    },
  });

  console.log(`Updated ${target.name}: marked verified with the 31 December 2022 source.`);
  console.log('No rules, profiles, cost lines, charges, invoices or time entries were changed.');
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
