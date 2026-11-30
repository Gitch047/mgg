// /api/matters/[id]/fees — the matter fee profile, running cost lines and
// provisional estimate. Visibility and editing are decided by matter access,
// not by role alone. A calculation never posts a charge; it only writes lines.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canEditMatterFees, requireMatterFeeEdit, requireMatterRead } from '@/lib/matter-access';
import { writeAudit } from '@/lib/server-audit';
import { calculateMatterEstimate, roundKES } from '@/lib/aro-fees';

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function numberOrNull(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function intOrZero(value: unknown): number {
  const parsed = numberOrNull(value) ?? 0;
  return Math.max(0, Math.round(parsed));
}

async function payload(matterId: string, canEdit: boolean) {
  const [profile, lines, ruleSets] = await Promise.all([
    db.matterFeeProfile.findUnique({ where: { matterId }, include: { ruleSet: { select: { id: true, name: true, version: true, verified: true, source: true } } } }),
    db.matterCostLine.findMany({
      where: { matterId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: { rule: { select: { id: true, code: true, label: true, schedule: true, paragraph: true } }, draftCharge: { select: { id: true, status: true } } },
    }),
    db.aroRuleSet.findMany({ orderBy: [{ active: 'desc' }, { createdAt: 'desc' }], include: { rules: { orderBy: { code: 'asc' } } } }),
  ]);
  // Show the same rule set the generator uses, even before the profile saves
  // an explicit choice. Without this the header can say "No rule set selected"
  // while a provisional estimate is already using the active starter set.
  const ruleSet = profile?.ruleSetId
    ? ruleSets.find((set) => set.id === profile.ruleSetId) ?? null
    : ruleSets.find((set) => set.active) ?? null;
  const professional = lines
    .filter((l) => !['FILING', 'DISBURSEMENT', 'VAT'].includes(l.kind))
    .reduce((sum, l) => sum + l.amount, 0);
  const disbursements = lines
    .filter((l) => ['FILING', 'DISBURSEMENT'].includes(l.kind))
    .reduce((sum, l) => sum + l.amount, 0);
  const vat = lines.filter((l) => l.kind === 'VAT').reduce((sum, l) => sum + l.amount, 0);
  return {
    // The UI shows the same edit rights the server will enforce. A lower-role
    // user with a live EDIT_FEES grant gets true here without a seventh role.
    canEdit,
    profile,
    lines,
    ruleSets,
    ruleSet,
    totals: {
      professional: roundKES(professional),
      disbursements: roundKES(disbursements),
      vat: roundKES(vat),
      total: roundKES(professional + disbursements + vat),
    },
  };
}

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const access = await requireMatterRead(request, id);
  if (access.error) return access.error;
  return NextResponse.json(await payload(id, await canEditMatterFees(access.user, id)));
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const access = await requireMatterFeeEdit(request, id);
  if (access.error) return access.error;

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Provide the opening matter details.' }, { status: 400 });

  const data = {
    ruleSetId: textOrNull(body.ruleSetId),
    schedule: textOrNull(body.schedule),
    transactionType: textOrNull(body.transactionType)?.toUpperCase() ?? null,
    courtLevel: textOrNull(body.courtLevel)?.toUpperCase() ?? null,
    courtName: textOrNull(body.courtName),
    side: textOrNull(body.side)?.toUpperCase() ?? null,
    basis: textOrNull(body.basis)?.toUpperCase() ?? null,
    subjectValue: numberOrNull(body.subjectValue),
    annualRent: numberOrNull(body.annualRent),
    debtAmount: numberOrNull(body.debtAmount),
    securedAmount: numberOrNull(body.securedAmount),
    termYears: numberOrNull(body.termYears),
    defended: body.defended !== false,
    vatApplicable: body.vatApplicable === true,
    agreedFee: numberOrNull(body.agreedFee),
    expectedAttendances: intOrZero(body.expectedAttendances),
    expectedMentions: intOrZero(body.expectedMentions),
    expectedHearings: intOrZero(body.expectedHearings),
    assumptions: textOrNull(body.assumptions),
    notes: textOrNull(body.notes),
    updatedBy: access.user.name,
  };

  const existing = await db.matterFeeProfile.findUnique({ where: { matterId: id } });
  if (existing) {
    await db.matterFeeProfile.update({ where: { matterId: id }, data });
  } else {
    await db.matterFeeProfile.create({
      data: { ...data, matterId: id, createdBy: access.user.name, createdById: access.user.id },
    });
  }

  await writeAudit(
    access.user.name,
    access.user.role,
    'MATTER_FEE_PROFILE_SAVED',
    access.matter.name,
    `Opening fee details saved for ${access.matter.reference}`
  );
  return NextResponse.json(await payload(id, true));
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const access = await requireMatterFeeEdit(request, id);
  if (access.error) return access.error;

  const body = await request.json().catch(() => null);
  if (body?.action !== 'GENERATE_ESTIMATE') {
    return NextResponse.json({ error: 'Choose GENERATE_ESTIMATE.' }, { status: 400 });
  }

  const profile = await db.matterFeeProfile.findUnique({ where: { matterId: id } });
  if (!profile) {
    return NextResponse.json({ error: 'Save the opening matter details before generating an estimate.' }, { status: 400 });
  }

  // Deterministic code order keeps the cited instruction band ahead of the
  // getting-up rule in the displayed estimate.
  const ruleSet = profile.ruleSetId
    ? await db.aroRuleSet.findUnique({ where: { id: profile.ruleSetId }, include: { rules: { orderBy: { code: 'asc' } } } })
    : await db.aroRuleSet.findFirst({ where: { active: true }, orderBy: { createdAt: 'asc' }, include: { rules: { orderBy: { code: 'asc' } } } });
  if (!ruleSet) {
    return NextResponse.json({ error: 'No ARO rule set is available. Ask a manager to add one.' }, { status: 400 });
  }

  const estimate = calculateMatterEstimate(
    {
      transactionType: profile.transactionType,
      courtLevel: profile.courtLevel,
      side: profile.side,
      subjectValue: profile.subjectValue,
      annualRent: profile.annualRent,
      debtAmount: profile.debtAmount,
      securedAmount: profile.securedAmount,
      termYears: profile.termYears,
      defended: profile.defended,
      vatApplicable: profile.vatApplicable,
      agreedFee: profile.agreedFee,
      expectedAttendances: profile.expectedAttendances,
      expectedMentions: profile.expectedMentions,
      expectedHearings: profile.expectedHearings,
    },
    ruleSet.rules.map((rule) => ({
      id: rule.id,
      code: rule.code,
      label: rule.label,
      category: rule.category,
      schedule: rule.schedule,
      paragraph: rule.paragraph,
      transactionType: rule.transactionType,
      courtLevel: rule.courtLevel,
      side: rule.side,
      appliesWhen: rule.appliesWhen,
      basis: rule.basis,
      valueFrom: rule.valueFrom,
      valueTo: rule.valueTo,
      fixedAmount: rule.fixedAmount,
      ratePercent: rule.ratePercent,
      minAmount: rule.minAmount,
      maxAmount: rule.maxAmount,
      multiplier: rule.multiplier,
      unit: rule.unit,
      active: rule.active,
    })),
    { ruleSetVerified: ruleSet.verified }
  );

  await db.$transaction(async (tx) => {
    const existingLines = await tx.matterCostLine.findMany({
      where: { matterId: id, source: 'RULE' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    // One rule contributes one line. Keep the first row for each rule; a human
    // edit or a billing decision freezes that row for good, so regeneration
    // must refresh the untouched rule rows around it rather than duplicate it.
    const byRule = new Map<string, (typeof existingLines)[number]>();
    for (const line of existingLines) {
      if (!line.ruleId || byRule.has(line.ruleId)) {
        if (line.status === 'PROVISIONAL' && !line.humanAdjusted) {
          await tx.matterCostLine.delete({ where: { id: line.id } });
        }
        continue;
      }
      byRule.set(line.ruleId, line);
    }

    const generatedRuleIds = new Set(
      estimate.lines.map((line) => line.ruleId).filter((ruleId): ruleId is string => Boolean(ruleId))
    );
    for (const line of existingLines) {
      if (
        line.ruleId &&
        line.status === 'PROVISIONAL' &&
        !line.humanAdjusted &&
        !generatedRuleIds.has(line.ruleId)
      ) {
        await tx.matterCostLine.delete({ where: { id: line.id } });
      }
    }

    for (const line of estimate.lines) {
      const existing = line.ruleId ? byRule.get(line.ruleId) : undefined;
      if (existing) {
        if (existing.humanAdjusted || existing.status !== 'PROVISIONAL') continue;
        await tx.matterCostLine.update({
          where: { id: existing.id },
          data: {
            kind: line.kind,
            label: line.label,
            citation: line.citation || null,
            quantity: line.quantity,
            unitAmount: line.unitAmount,
            calculatedAmount: line.calculatedAmount,
            amount: line.calculatedAmount,
            expenseType: line.expenseType,
            notes: line.notes,
            updatedAt: new Date(),
          },
        });
        continue;
      }
      await tx.matterCostLine.create({
        data: {
          matterId: id,
          profileId: profile.id,
          ruleId: line.ruleId,
          source: 'RULE',
          kind: line.kind,
          label: line.label,
          citation: line.citation || null,
          quantity: line.quantity,
          unitAmount: line.unitAmount,
          calculatedAmount: line.calculatedAmount,
          amount: line.calculatedAmount,
          expenseType: line.expenseType,
          notes: line.notes,
          createdBy: access.user.name,
          createdById: access.user.id,
        },
      });
    }
  });

  await writeAudit(
    access.user.name,
    access.user.role,
    'MATTER_ESTIMATE_GENERATED',
    access.matter.name,
    `${estimate.lines.length} provisional lines from ${ruleSet.name} v${ruleSet.version} (${ruleSet.verified ? 'verified' : 'unverified'})`
  );
  return NextResponse.json({ ...(await payload(id, true)), warnings: estimate.warnings, ruleSet });
}
