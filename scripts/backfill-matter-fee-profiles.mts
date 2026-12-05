// Version 6.45 — repeatable, non-destructive MatterFeeProfile backfill.
//
// Every matter must own exactly ONE opening fee profile. This script only
// creates the missing rows. It never updates an existing profile, never touches
// cost lines, charges or invoices, and running it twice reports zero creations.
//
// Usage:
//   npm run db:backfill-fee-profiles            (writes)
//   npm run db:backfill-fee-profiles -- --dry-run
//
// Safety: it refuses to run when NODE_ENV=production unless the operator passes
// --allow-production, because the only safe production action is a reviewed
// migration, not a demo-seed-style change.

import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const allowProduction = args.has('--allow-production');

async function main() {
  if (process.env.NODE_ENV === 'production' && !allowProduction) {
    throw new Error(
      'Refusing to backfill fee profiles with NODE_ENV=production. Review the change and pass --allow-production explicitly.'
    );
  }

  const activeRuleSet = await prisma.aroRuleSet.findFirst({
    where: { active: true },
    orderBy: [{ createdAt: 'asc' }],
    select: { id: true, name: true, version: true },
  });

  const matters = await prisma.matter.findMany({
    orderBy: [{ reference: 'asc' }],
    select: {
      id: true,
      reference: true,
      name: true,
      feeProfile: { select: { id: true, schedule: true, transactionType: true } },
    },
  });

  const missing = matters.filter((matter) => !matter.feeProfile);
  const existing = matters.length - missing.length;

  console.log(
    `Fee profile backfill: ${matters.length} matter(s), ${existing} already have one, ${missing.length} missing.`
  );
  if (activeRuleSet) {
    console.log(`New profiles will cite rule set "${activeRuleSet.name} v${activeRuleSet.version}".`);
  } else {
    console.log('No active ARO rule set found; new profiles will be left without one.');
  }

  if (dryRun) {
    for (const matter of missing) {
      console.log(`  would create: ${matter.reference} — ${matter.name}`);
    }
    console.log('Dry run: nothing was written.');
    return;
  }

  let created = 0;
  for (const matter of missing) {
    // Upsert is belt-and-braces: matterId is @unique, so a concurrent run
    // cannot create a duplicate, and an existing row is never modified.
    const result = await prisma.matterFeeProfile.upsert({
      where: { matterId: matter.id },
      update: {},
      create: {
        matterId: matter.id,
        ruleSetId: activeRuleSet?.id ?? null,
        createdBy: 'Fee profile backfill',
        notes:
          'Opening profile created by the 6.45 backfill. The schedule and matter type are deliberately blank and must be configured in Fees / Estimate before a figure is quoted.',
      },
      select: { id: true, schedule: true, transactionType: true },
    });
    if (result.schedule === null && result.transactionType === null) {
      console.log(`  created (needs configuration): ${matter.reference} — ${matter.name}`);
    } else {
      console.log(`  created: ${matter.reference} — ${matter.name}`);
    }
    created += 1;
  }

  console.log(`Done: created ${created}, skipped ${existing}, total ${matters.length}.`);
  if (missing.length > 0) {
    console.log('Open Fees / Estimate on each new profile and set its Schedule, matter type and court before quoting.');
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
