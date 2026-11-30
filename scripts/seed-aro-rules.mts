// Add the safe, unverified starter ARO rule set to an existing database.
// This does not wipe data and does not overwrite rules management has edited.
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const starter = {
  name: 'MGG starter scale',
  version: '2026-11-30-unverified',
  source: 'Starter framework — enter verified figures from the current Order before quoting',
  notes: 'Zero amounts on purpose. Confirm the Advocates (Remuneration) Order, later amendments and current court fees before use.',
  rules: [
    { code: 'HC-INSTR', label: 'High Court instruction fee', category: 'INSTRUCTION', transactionType: 'HIGH_COURT', courtLevel: 'HIGH_COURT', basis: 'VALUE', schedule: 'Schedule 6', paragraph: 'Instruction fee' },
    { code: 'SUB-INSTR', label: 'Subordinate Court instruction fee', category: 'INSTRUCTION', transactionType: 'SUBORDINATE', courtLevel: 'SUBORDINATE', basis: 'VALUE', schedule: 'Schedule 7', paragraph: 'Instruction fee' },
    { code: 'LAND-INSTR', label: 'Land transaction fee', category: 'INSTRUCTION', transactionType: 'LAND_SALE', basis: 'VALUE', schedule: 'Schedule 1', paragraph: 'Sale and purchase' },
    { code: 'MORT-INSTR', label: 'Mortgage or charge fee', category: 'INSTRUCTION', transactionType: 'MORTGAGE', basis: 'SECURITY', schedule: 'Schedule 1', paragraph: 'Mortgages and charges' },
    { code: 'LEASE-INSTR', label: 'Lease or tenancy fee', category: 'INSTRUCTION', transactionType: 'LEASE', basis: 'RENT', schedule: 'Schedule 2', paragraph: 'Leases and tenancies' },
    { code: 'DEBT-INSTR', label: 'Debt collection fee', category: 'INSTRUCTION', transactionType: 'DEBT', basis: 'DEBT', schedule: 'Schedule 5', paragraph: 'Debt collection' },
    { code: 'ATTEND', label: 'Attendance', category: 'ATTENDANCE', transactionType: 'GENERAL', basis: 'QUANTITY', unit: 'attendance' },
    { code: 'MENTION', label: 'Mention', category: 'MENTION', transactionType: 'GENERAL', basis: 'QUANTITY', unit: 'mention' },
    { code: 'DRAWING', label: 'Drawing and perusal', category: 'DRAWING', transactionType: 'GENERAL', basis: 'QUANTITY', unit: 'item' },
    { code: 'FILING', label: 'Court filing fee', category: 'FILING', transactionType: 'GENERAL', basis: 'FIXED' },
    { code: 'VAT16', label: 'VAT on professional fees', category: 'VAT', transactionType: 'GENERAL', basis: 'PROFESSIONAL_SUBTOTAL', ratePercent: 16 },
  ],
};

async function main() {
  const existing = await prisma.aroRuleSet.findFirst({ where: { name: starter.name, version: starter.version } });
  if (existing) {
    console.log(`Starter rule set already present (${existing.id}). No changes made.`);
    return;
  }
  const created = await prisma.aroRuleSet.create({
    data: {
      name: starter.name,
      version: starter.version,
      source: starter.source,
      notes: starter.notes,
      verified: false,
      active: true,
      approvedBy: 'System seed',
      approvedAt: new Date(),
      rules: { create: starter.rules },
    },
  });
  console.log(`Created starter rule set ${created.id} with ${starter.rules.length} zero-amount rules.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
