// /api/matters/[id]/fees — the matter fee profile, running cost lines and
// provisional estimate. Visibility and editing are decided by matter access,
// not by role alone. A calculation never posts a charge; it only writes lines.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canSeeBilling } from '@/lib/acl';
import { billingScopeForUser, canSeeMatterBilling } from '@/lib/billing-access';
import { chargeStage } from '@/lib/billing-stage';
import { canEditMatterFees, requireMatterFeeEdit, requireMatterRead, type MatterAccessUser } from '@/lib/matter-access';
import { writeAudit } from '@/lib/server-audit';
import { calculateMatterEstimate, feeEventCounts, roundKES } from '@/lib/aro-fees';
import {
  loadMatterCalendarEvents,
  reconcileMatterCalendarDrafts,
} from '@/lib/billing-pricing';
import {
  applyProfileDefaults,
  BILLING_BASIS_PART_I,
  BILLING_BASIS_PART_II,
  normalisePartIiWorksheet,
  parsePartIiWorksheet,
  profileCompleteness,
  serialisePartIiWorksheet,
} from '@/lib/matter-profile';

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

// Version 6.43 — the matter fee screen could see the estimate but not what the
// diary had already proposed or what client money was held. This compact
// summary is read-only and respect the same billing scope as the ledger.
async function matterBillingSummary(matterId: string, user: MatterAccessUser) {
  if (!canSeeBilling(user.role)) return null;
  const scope = await billingScopeForUser(user);
  if (!canSeeMatterBilling(scope, matterId)) return null;

  const matter = await db.matter.findUnique({ where: { id: matterId }, select: { clientId: true } });
  if (!matter) return null;

  const [drafts, expenses, deposits, invoiceCount] = await Promise.all([
    db.draftCharge.findMany({
      where: { matterId, status: 'PENDING' },
      select: {
        amount: true,
        status: true,
        source: true,
        createdAt: true,
        calendarEvent: {
          select: { date: true, status: true, completionProposedAt: true, completionConfirmedAt: true },
        },
      },
    }),
    db.clientExpense.findMany({
      where: { matterId },
      select: {
        amount: true,
        invoiceId: true,
        depositApplications: { where: { reversedAt: null }, select: { amount: true } },
      },
    }),
    db.clientDeposit.findMany({
      where: { clientId: matter.clientId },
      select: {
        amount: true,
        matterId: true,
        applications: { where: { reversedAt: null }, select: { amount: true } },
      },
    }),
    db.invoice.count({ where: { matterId } }),
  ]);

  const stages = {
    forecast: 0,
    overdueForecast: 0,
    awaitingConfirmation: 0,
    readyToApprove: 0,
    manualProposal: 0,
  };
  for (const draft of drafts) {
    const stage = chargeStage(draft);
    if (stage === 'FORECAST') stages.forecast += draft.amount;
    else if (stage === 'OVERDUE_FORECAST') stages.overdueForecast += draft.amount;
    else if (stage === 'AWAITING_CONFIRMATION') stages.awaitingConfirmation += draft.amount;
    else if (stage === 'READY_TO_APPROVE') stages.readyToApprove += draft.amount;
    else if (stage === 'MANUAL_PROPOSAL') stages.manualProposal += draft.amount;
  }

  let posted = 0;
  let unbilled = 0;
  let depositApplied = 0;
  for (const expense of expenses) {
    const applied = expense.depositApplications.reduce((sum, row) => sum + row.amount, 0);
    posted += expense.amount;
    depositApplied += applied;
    if (expense.invoiceId === null) unbilled += Math.max(0, expense.amount - applied);
  }

  let depositsOnMatter = 0;
  let depositsOnAccount = 0;
  for (const deposit of deposits) {
    const applied = deposit.applications.reduce((sum, row) => sum + row.amount, 0);
    const available = deposit.amount - applied;
    if (deposit.matterId === matterId) depositsOnMatter += available;
    else if (deposit.matterId === null) depositsOnAccount += available;
  }

  return {
    forecast: roundKES(stages.forecast),
    overdueForecast: roundKES(stages.overdueForecast),
    awaitingConfirmation: roundKES(stages.awaitingConfirmation),
    readyToApprove: roundKES(stages.readyToApprove),
    manualProposal: roundKES(stages.manualProposal),
    posted: roundKES(posted),
    unbilled: roundKES(unbilled),
    depositApplied: roundKES(depositApplied),
    amountDue: roundKES(posted - depositApplied),
    depositsOnMatter: roundKES(depositsOnMatter),
    depositsOnAccount: roundKES(depositsOnAccount),
    invoiceCount,
  };
}

async function payload(matterId: string, clientId: string, canEdit: boolean, user: MatterAccessUser) {
  const [profile, lines, ruleSets, billing, events, hourlyAgreements] = await Promise.all([
    db.matterFeeProfile.findUnique({ where: { matterId }, include: { ruleSet: { select: { id: true, name: true, version: true, verified: true, source: true } } } }),
    db.matterCostLine.findMany({
      where: { matterId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: { rule: { select: { id: true, code: true, label: true, schedule: true, paragraph: true } }, draftCharge: { select: { id: true, status: true } } },
    }),
    db.aroRuleSet.findMany({ orderBy: [{ active: 'desc' }, { createdAt: 'desc' }], include: { rules: { orderBy: { code: 'asc' } } } }),
    matterBillingSummary(matterId, user),
    loadMatterCalendarEvents(matterId, clientId),
    db.matterHourlyAgreement.findMany({
      where: { matterId },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
      include: {
        rates: {
          orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'asc' }],
          include: { user: { select: { id: true, name: true } } },
        },
      },
    }),
  ]);
  const eventSummary = feeEventCounts(events);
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
    // Derived, never stored: the UI and the server agree on what is missing
    // without a second "configuration status" column that can drift.
    completeness: profileCompleteness(profile ? { ...profile, hourlyAgreements } : null),
    hourlyAgreements,
    partIiWorksheet: parsePartIiWorksheet(profile?.partIiWorksheet),
    lines,
    ruleSets,
    ruleSet,
    // Version 6.43 — what the diary and Billing already propose or hold for
    // this matter. Null when the role/scope may not see money.
    billing,
    // Version 6.44 — the diary dates the calculator now folds into an estimate.
    events: {
      used: events.length,
      ...eventSummary,
    },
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
  return NextResponse.json(await payload(id, access.matter.clientId, await canEditMatterFees(access.user, id), access.user));
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const access = await requireMatterFeeEdit(request, id);
  if (access.error) return access.error;

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Provide the opening matter details.' }, { status: 400 });

  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
  const merged = applyProfileDefaults({
    schedule: textOrNull(body.schedule),
    transactionType: textOrNull(body.transactionType)?.toUpperCase() ?? null,
    billingBasis: textOrNull(body.billingBasis)?.toUpperCase() ?? null,
  });
  const billingBasis = merged.billingBasis;
  if (
    billingBasis !== null &&
    billingBasis !== BILLING_BASIS_PART_I &&
    billingBasis !== BILLING_BASIS_PART_II
  ) {
    return NextResponse.json({ error: 'Choose Schedule 5 Part I or Part II as the billing basis.' }, { status: 400 });
  }
  // Criminal work is always Schedule 5, whatever court level was chosen.
  if (merged.transactionType === 'CRIMINAL' && merged.schedule !== 'Schedule 5') {
    return NextResponse.json({ error: 'Criminal costs must be assessed under Schedule 5.' }, { status: 400 });
  }

  const data = {
    ruleSetId: textOrNull(body.ruleSetId),
    schedule: merged.schedule,
    transactionType: merged.transactionType,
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
    hearingConfirmed: body.hearingConfirmed === true,
    vatApplicable: body.vatApplicable === true,
    agreedFee: numberOrNull(body.agreedFee),
    expectedAttendances: intOrZero(body.expectedAttendances),
    expectedMentions: intOrZero(body.expectedMentions),
    expectedHearings: intOrZero(body.expectedHearings),
    billingBasis,
    // A full form save always includes the worksheet key. A targeted patch that
    // omits it must not silently erase a human assessment.
    partIiWorksheet: has('partIiWorksheet')
      ? serialisePartIiWorksheet(normalisePartIiWorksheet(body.partIiWorksheet))
      : undefined,
    electionInWriting: body.electionInWriting === true,
    electionReference: textOrNull(body.electionReference),
    assumptions: textOrNull(body.assumptions),
    notes: textOrNull(body.notes),
    updatedBy: access.user.name,
  };

  const existing = await db.matterFeeProfile.findUnique({ where: { matterId: id } });
  if (existing) {
    await db.matterFeeProfile.update({ where: { matterId: id }, data });
  } else {
    await db.matterFeeProfile.create({
      data: { ...data, partIiWorksheet: data.partIiWorksheet ?? null, matterId: id, createdBy: access.user.name, createdById: access.user.id },
    });
  }

  await writeAudit(
    access.user.name,
    access.user.role,
    'MATTER_FEE_PROFILE_SAVED',
    access.matter.name,
    `Opening fee details saved for ${access.matter.reference}`
  );
  // Version 6.44 — saving the profile changes the ARO figure behind every
  // scheduled diary date on this matter. Re-price the untouched drafts now so
  // the diary and Billing cannot show different forecasts.
  await reconcileMatterCalendarDrafts({
    matterId: id,
    clientId: access.matter.clientId,
    user: access.user,
  }).catch(() => undefined);
  return NextResponse.json(await payload(id, access.matter.clientId, true, access.user));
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

  // Version 6.44 — the diary is a real input to the estimate. Load exactly the
  // dates that belong to this matter, then hand their quantities to the engine.
  const events = await loadMatterCalendarEvents(id, access.matter.clientId);
  const eventCounts = feeEventCounts(events);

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
      schedule: profile.schedule,
      transactionType: profile.transactionType,
      courtLevel: profile.courtLevel,
      side: profile.side,
      subjectValue: profile.subjectValue,
      annualRent: profile.annualRent,
      debtAmount: profile.debtAmount,
      securedAmount: profile.securedAmount,
      termYears: profile.termYears,
      defended: profile.defended,
      hearingConfirmed: profile.hearingConfirmed,
      vatApplicable: profile.vatApplicable,
      agreedFee: profile.agreedFee,
      expectedAttendances: profile.expectedAttendances,
      expectedMentions: profile.expectedMentions,
      expectedHearings: profile.expectedHearings,
      partIiWorksheet: parsePartIiWorksheet(profile.partIiWorksheet),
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
      quantityKey: rule.quantityKey,
      active: rule.active,
    })),
    {
      ruleSetVerified: ruleSet.verified,
      eventCounts,
      hourlyBasis: profile.billingBasis === BILLING_BASIS_PART_I,
    }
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
    `${estimate.lines.length} provisional lines from ${ruleSet.name} v${ruleSet.version} (${ruleSet.verified ? 'verified' : 'unverified'}) · ${eventCounts.total} diary date(s) included`
  );
  await reconcileMatterCalendarDrafts({
    matterId: id,
    clientId: access.matter.clientId,
    user: access.user,
  }).catch(() => undefined);
  return NextResponse.json({
    ...(await payload(id, access.matter.clientId, true, access.user)),
    warnings: estimate.warnings,
    ruleSet,
  });
}
