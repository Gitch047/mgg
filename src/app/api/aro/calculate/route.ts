import { NextResponse } from 'next/server';
import { getUserFromRequest } from '@/lib/server-auth';
import { visibleMatterIdsForUser } from '@/lib/matter-access';
import { calculateMatterEstimate, feeEventCounts } from '@/lib/aro-fees';
import { loadMatterCalendarEvents } from '@/lib/billing-pricing';
import { db } from '@/lib/db';
import { BILLING_BASIS_PART_I, parsePartIiWorksheet } from '@/lib/matter-profile';

export async function GET(request: Request) {
  const url = new URL(request.url);
  const user = await getUserFromRequest(request);
  if (!user) return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 });

  // Owner (role 5) or Admin (role 6) only
  if (user.role < 5) {
    return NextResponse.json({ error: 'Insufficient permission' }, { status: 403 });
  }

  const matterId = url.searchParams.get('matterId');
  if (!matterId) {
    return NextResponse.json({ error: 'matterId required' }, { status: 400 });
  }

  // Verify visibility
  const visible = await visibleMatterIdsForUser(user);
  if (visible !== null && !visible.has(matterId)) {
    return NextResponse.json({ error: 'Matter not visible' }, { status: 403 });
  }

  // Load the matter (basic fields only — fee fields live on MatterFeeProfile)
  const matter = await db.matter.findUnique({
    where: { id: matterId },
    select: {
      id: true,
      clientId: true,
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
  if (!matter) return NextResponse.json({ error: 'Matter not found' }, { status: 404 });

  // Version 6.44 — load the SAME events the diary uses: folder/document links
  // first, then client-only dates only when the client has one matter. The
  // counts go into the engine below; before this change the query ran but its
  // rows were discarded, so the calculator was blind to the diary.
  const events = await loadMatterCalendarEvents(matterId, matter.clientId);
  const eventCounts = feeEventCounts(events);

  if (!matter.feeProfile || !matter.feeProfile.ruleSetId) {
    return NextResponse.json({
      matterId,
      estimate: {
        lines: [],
        warnings: ['No fee profile attached to this matter.'],
        totals: { professional: 0, disbursements: 0, vat: 0, total: 0 },
        events: eventCounts,
      },
      eventsUsed: events.length,
      eventSummary: eventCounts,
    });
  }

  const fp = matter.feeProfile;
  const ruleSetId = fp.ruleSetId;

  if (!ruleSetId) {
    return NextResponse.json(
      { error: 'This matter has no assigned ARO rule set.' },
      { status: 400 }
    );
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

  return NextResponse.json({
    matterId,
    estimate,
    eventsUsed: events.length,
    eventSummary: eventCounts,
  });
}
