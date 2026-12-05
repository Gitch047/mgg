import { NextResponse } from 'next/server';
import { getUserFromRequest } from '@/lib/server-auth';
import { visibleMatterIdsForUser } from '@/lib/matter-access';
import { calculateMatterEstimate, feeEventCounts } from '@/lib/aro-fees';
import { loadMatterCalendarEvents } from '@/lib/billing-pricing';
import { db } from '@/lib/db';
import { BILLING_BASIS_PART_I, parsePartIiWorksheet } from '@/lib/matter-profile';
import { type EstimateResult, type FeeEventCounts } from '@/lib/aro-fees';

// GET /api/aro/calculateAll – returns ARO estimates for all matters the user can see
export async function GET(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 });

  // Owner (role 5) or Admin (role 6) only
  if (user.role < 5) {
    return NextResponse.json({ error: 'Insufficient permission' }, { status: 403 });
  }

  const visibleIds = await visibleMatterIdsForUser(user);
  if (visibleIds === null) return NextResponse.json({ error: 'Unable to resolve visibility' }, { status: 500 });

  const matters = await db.matter.findMany({
    where: { id: { in: Array.from(visibleIds) } },
    select: {
      id: true,
      name: true,
      clientId: true,
      client: { select: { name: true } },
      feeProfile: {
        select: {
          ruleSetId: true,
          schedule: true,
          billingBasis: true,
          partIiWorksheet: true,
          transactionType: true,
          courtLevel: true,
          side: true,
          subjectValue: true,
          annualRent: true,
          debtAmount: true,
          securedAmount: true,
          termYears: true,
          defended: true,
          hearingConfirmed: true,
          vatApplicable: true,
          agreedFee: true,
          expectedAttendances: true,
          expectedMentions: true,
          expectedHearings: true,
        },
      },
    },
  });

  const results: Array<{
    matterId: string;
    matterName: string;
    clientId: string;
    clientName: string;
    estimate: EstimateResult;
    eventsUsed: number;
    eventSummary: FeeEventCounts;
  }> = [];

  for (const matter of matters) {
    const events = await loadMatterCalendarEvents(matter.id, matter.clientId);
    const eventCounts = feeEventCounts(events);

    if (!matter.feeProfile || !matter.feeProfile.ruleSetId) {
      results.push({
        matterId: matter.id,
        matterName: matter.name,
        clientId: matter.clientId,
        clientName: matter.client.name,
        estimate: {
          lines: [],
          warnings: ['No fee profile attached to this matter.'],
          totals: { professional: 0, disbursements: 0, vat: 0, total: 0 },
          events: eventCounts,
        },
        eventsUsed: events.length,
        eventSummary: eventCounts,
      });
      continue;
    }

    const fp = matter.feeProfile;
    const ruleSetId = fp.ruleSetId;

    if (!ruleSetId) {
      continue;
    }

    const profile = {
      schedule: fp.schedule,
      transactionType: fp.transactionType,
      courtLevel: fp.courtLevel,
      side: fp.side,
      subjectValue: fp.subjectValue,
      annualRent: fp.annualRent,
      debtAmount: fp.debtAmount,
      securedAmount: fp.securedAmount,
      termYears: fp.termYears,
      defended: fp.defended,
      hearingConfirmed: fp.hearingConfirmed,
      vatApplicable: fp.vatApplicable,
      agreedFee: fp.agreedFee,
      expectedAttendances: fp.expectedAttendances,
      expectedMentions: fp.expectedMentions,
      expectedHearings: fp.expectedHearings,
      partIiWorksheet: parsePartIiWorksheet(fp.partIiWorksheet),
    };

    // Load active ARO rules for this rule set
    const rules = await db.aroRule.findMany({
      where: { ruleSetId, active: true },
      orderBy: { id: 'asc' },
    });

    const estimate = calculateMatterEstimate(profile, rules, {
      ruleSetVerified: true,
      eventCounts,
      hourlyBasis: fp.billingBasis === BILLING_BASIS_PART_I,
    });

    results.push({
      matterId: matter.id,
      matterName: matter.name,
      clientId: matter.clientId,
      clientName: matter.client.name,
      estimate,
      eventsUsed: events.length,
      eventSummary: eventCounts,
    });
  }

  return NextResponse.json(results);
}
