// Smoke check for the seeded ARO rule library.
// Run with: node scripts/smoke-aro-first-rule.mjs
// It reads the active rule set directly; no provider or network call is made.
import { PrismaClient } from '@prisma/client';

const db = new PrismaClient();
let failures = 0;

function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

try {
  const set = await db.aroRuleSet.findFirst({ where: { active: true }, include: { rules: true } });
  check('one active ARO rule set exists', Boolean(set));
  if (!set) throw new Error('No active ARO rule set; seed the database first.');

  check('rule set names the Kenya Law consolidated source', /kenyalaw\.org/.test(set.source ?? '') && /31 December 2022/.test(set.source ?? ''), set.source ?? '');
  check('rule set also keeps the L.N. 35/2014 page references', /L\.N\. 35\/2014/.test(set.source ?? '') && /lsk\.or\.ke/.test(set.source ?? ''), set.source ?? '');
  check('rule set records an effective date', Boolean(set.effectiveFrom));
  check('rule set records an approver', Boolean(set.approvedBy));
  check('rule set records a last-checked date', Boolean(set.lastCheckedAt));
  check('rule set is marked verified after the 31 December 2022 source check', set.verified === true);

  const rule = (code) => set.rules.find((r) => r.code === code);
  const first = rule('HC-INSTR-1A-FIRST-BAND');
  check('first High Court instruction rule is present', Boolean(first));
  check('first rule cites Schedule 6, Part A, item 1(a)', /Schedule 6/.test(first?.schedule ?? '') && /item 1\(a\)/.test(first?.paragraph ?? '') && /p\. 290/.test(first?.paragraph ?? ''), first?.paragraph ?? '');
  check('first band is value up to KES 500,000 at KES 45,000', first?.valueFrom === 0 && first?.valueTo === 500000 && first?.fixedAmount === 45000, `${first?.valueFrom}–${first?.valueTo}: ${first?.fixedAmount}`);
  check('undefended rule only applies when the matter is not defended', first?.appliesWhen === 'UNDEFENDED');

  const defended = rule('HC-INSTR-1B-FIRST-BAND');
  check('defended High Court first band is KES 75,000', defended?.fixedAmount === 75000 && defended?.appliesWhen === 'DEFENDED');
  const gettingUp = rule('HC-GETTING-UP');
  check('getting-up fee is one third of instruction fees', gettingUp?.basis === 'PROFESSIONAL_SUBTOTAL' && gettingUp?.ratePercent === 33.333333);
  const land = rule('LAND-1-2');
  check('land second band carries the cumulative base and 1.5% rate', land?.fixedAmount === 100000 && land?.ratePercent === 1.5 && land?.basis === 'VALUE_EXCESS');
  const security = rule('SEC-1-3');
  check('security third band carries the cumulative base and 1% rate', security?.fixedAmount === 93750 && security?.ratePercent === 1 && security?.basis === 'SECURITY_EXCESS');
  const subordinate = rule('SUB-LOWER-200K-500K');
  check('Subordinate Court lower-scale band is KES 45,000', subordinate?.fixedAmount === 45000 && subordinate?.courtLevel === 'SUBORDINATE');
  const subordinateHigher = rule('SUB-HIGHER-200K-500K');
  check('Subordinate Court higher-scale band is KES 65,000 for a defended matter', subordinateHigher?.fixedAmount === 65000 && subordinateHigher?.appliesWhen === 'DEFENDED' && subordinateHigher?.courtLevel === 'SUBORDINATE');
  const subordinateExcess = rule('SUB-HIGHER-OVER2M');
  check('Subordinate Court higher-scale excess carries KES 120,000 plus 2.5%', subordinateExcess?.fixedAmount === 120000 && subordinateExcess?.ratePercent === 2.5 && subordinateExcess?.basis === 'VALUE_EXCESS');
  const election = rule('HC-ELECTION');
  check('High Court election petition minimum is KES 500,000', election?.fixedAmount === 500000 && election?.minAmount === 500000);

  const uncited = set.rules.filter((r) => r.fixedAmount > 0 && !r.paragraph);
  check('every non-zero rule carries a paragraph citation', uncited.length === 0, `${uncited.length} uncited`);
  const placeholders = set.rules.filter(
    (r) =>
      r.fixedAmount === 0 &&
      !r.ratePercent &&
      !r.minAmount &&
      r.basis !== 'ASSESSED' &&
      r.basis !== 'ASSESSED_MIN' &&
      r.active
  );
  check('no active rule is left without a figure, rate or human assessment', placeholders.length === 0, `${placeholders.length} active placeholders`);
} finally {
  await db.$disconnect();
}

console.log(`\n${failures === 0 ? 'PASS' : 'FAIL'}  ${failures} failure(s).`);
if (failures) process.exitCode = 1;
