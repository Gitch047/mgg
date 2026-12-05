// Version 6.46 — repeatable, non-destructive correction of ARO rule conditions.
//
// The seeded High Court constitutional scale contains two mutually exclusive
// instruction figures: "not complex or opposed" (KES 45,000) and "opposed and
// complex" (KES 100,000). The first was stored with no condition, so a defended
// constitutional matter could pick up BOTH instruction lines. This backfill
// marks the simpler line as UNDEFENDED only, matching the statute's wording and
// the already-correct opposed line.
//
// It changes one condition on one seeded rule code. It never touches amounts,
// citations, estimates, charges or invoices, and a second run changes nothing.
//
// Usage:
//   npx tsx scripts/backfill-aro-rule-conditions.mts --dry-run
//   npx tsx scripts/backfill-aro-rule-conditions.mts
//
// Safety: production requires --allow-production so a reviewed change is made
// deliberately, not by an unattended demo script.

import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const allowProduction = args.has('--allow-production');

const FIXES = [
  {
    code: 'HC-CONST-SIMPLE',
    from: 'ANY',
    to: 'UNDEFENDED',
    why: '“not complex or opposed” must not also apply to a defended matter',
  },
] as const;

async function main() {
  if (process.env.NODE_ENV === 'production' && !allowProduction) {
    throw new Error(
      'Refusing to change ARO rule conditions with NODE_ENV=production. Review the change and pass --allow-production explicitly.'
    );
  }

  let changed = 0;
  for (const fix of FIXES) {
    const rules = await prisma.aroRule.findMany({
      where: { code: fix.code },
      select: { id: true, code: true, appliesWhen: true, ruleSet: { select: { name: true, version: true } } },
    });
    console.log(`${fix.code}: ${rules.length} row(s) found — ${fix.why}`);
    for (const rule of rules) {
      if (rule.appliesWhen === fix.to) {
        console.log(`  already correct in ${rule.ruleSet?.name ?? 'unattached'} (${fix.to})`);
        continue;
      }
      console.log(
        `  ${dryRun ? 'would change' : 'changing'} ${rule.appliesWhen || 'ANY'} → ${fix.to} in ${
          rule.ruleSet?.name ?? 'unattached'
        } v${rule.ruleSet?.version ?? '?'}`
      );
      if (!dryRun) {
        await prisma.aroRule.update({ where: { id: rule.id }, data: { appliesWhen: fix.to } });
        changed += 1;
      }
    }
  }

  if (dryRun) {
    console.log('Dry run: nothing was written.');
  } else {
    console.log(`Done: changed ${changed} rule row(s).`);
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
