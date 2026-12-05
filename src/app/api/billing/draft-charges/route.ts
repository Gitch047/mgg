// /api/billing/draft-charges — billing proposes, a human decides.
//
// GET   manager-and-up, optionally ?status=PENDING&clientId=...&matterId=...
// PATCH { id, action } applies the human decision:
//         APPROVE | REJECT  — decide the draft (approval posts one ClientExpense)
//         UPDATE            — correct the proposal (amount, category, note, receipt)
//         RESET             — put the rule estimate back into `amount`
// POST  { clientId, matterId?, expenseType, amount, date?, note? } adds a
//       manual billing item for something ARO/calendar never covered. It lands
//       as a PENDING draft, so it rides the same approval gate.
//
// Version 6.42 — `calculatedAmount` is the immutable rule figure. `amount` is
// what the human proposes; reset copies one into the other. Approval no longer
// silently overwrites the figure with the receipt unless nobody has edited it.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canApproveDraftCharge } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { notifyLeaders } from '@/lib/notify';
import {
  billingScopeForUser,
  canSeeBillingRecord,
  canSeeClientBilling,
  canSeeMatterBilling,
} from '@/lib/billing-access';

const CHARGE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
const ACTIONS = ['APPROVE', 'REJECT', 'UPDATE', 'RESET'] as const;

const CHARGE_INCLUDE = {
  client: { select: { id: true, name: true } },
  department: { select: { id: true, name: true } },
  calendarEvent: {
    select: {
      id: true,
      title: true,
      date: true,
      status: true,
      kind: true,
      eventType: true,
      completionProposedAt: true,
      completionConfirmedAt: true,
      completionConfirmedBy: true,
      needsWorkNote: true,
    },
  },
  matter: { select: { id: true, reference: true, name: true } },
  costLine: { select: { id: true, label: true, citation: true, amount: true, kind: true } },
};

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

// A billing category is either one of the preset buckets or a free label the
// firm adds for work ARO/calendar does not cover. Normalise to the same shape
// as the presets so it displays consistently.
function categoryLabel(value: unknown): string | null {
  const raw = textOrNull(value);
  if (!raw) return null;
  return raw.replace(/\s+/g, '_').replace(/[^A-Za-z0-9_-]/g, '').toUpperCase().slice(0, 40) || null;
}

function money(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed * 100) / 100;
}

async function requireBillingManager(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return { error: NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 }) };
  }
  if (!canApproveDraftCharge(user.role)) {
    return {
      error: NextResponse.json(
        { error: `Only a manager, owner or admin can decide billing drafts. Your access level is ${humanRole(user.role)}.` },
        { status: 403 }
      ),
    };
  }
  return { user };
}

export async function GET(request: Request) {
  const auth = await requireBillingManager(request);
  if (auth.error) return auth.error;

  const url = new URL(request.url);
  const status = url.searchParams.get('status');
  const clientId = url.searchParams.get('clientId');
  const matterId = url.searchParams.get('matterId');
  if (status && !(CHARGE_STATUSES as readonly string[]).includes(status)) {
    return NextResponse.json({ error: 'Unknown draft status filter.' }, { status: 400 });
  }
  const scope = await billingScopeForUser(auth.user);
  if (clientId && !canSeeClientBilling(scope, clientId)) {
    return NextResponse.json({ error: 'This client is outside your billing scope.' }, { status: 403 });
  }
  if (matterId && !canSeeMatterBilling(scope, matterId)) {
    return NextResponse.json({ error: 'This matter is outside your billing scope.' }, { status: 403 });
  }
  const where = {
    ...(status ? { status: status as (typeof CHARGE_STATUSES)[number] } : {}),
    ...(clientId ? { clientId } : {}),
    ...(matterId ? { matterId } : {}),
    ...(scope.all
      ? {}
      : {
          clientId: clientId ?? { in: [...scope.clientIds] },
          OR: [{ matterId: null }, { matterId: { in: [...scope.matterIds] } }],
        }),
  };
  const charges = await db.draftCharge.findMany({
    where,
    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    include: CHARGE_INCLUDE,
  });
  return NextResponse.json({ charges });
}

export async function POST(request: Request) {
  const auth = await requireBillingManager(request);
  if (auth.error) return auth.error;
  const user = auth.user;

  const body = await request.json().catch(() => null);
  const clientId = textOrNull(body?.clientId);
  const amount = money(body?.amount);
  const expenseType = categoryLabel(body?.expenseType);
  if (!clientId) return NextResponse.json({ error: 'Choose the client this billing item belongs to.' }, { status: 400 });
  if (amount === null) return NextResponse.json({ error: 'Enter a valid amount in KES.' }, { status: 400 });
  if (!expenseType) return NextResponse.json({ error: 'Choose or type a billing category.' }, { status: 400 });

  const client = await db.client.findUnique({ where: { id: clientId }, select: { id: true, name: true, deletedAt: true } });
  if (!client || client.deletedAt) return NextResponse.json({ error: 'Client not found.' }, { status: 404 });
  const scope = await billingScopeForUser(user);
  if (!canSeeClientBilling(scope, clientId)) {
    return NextResponse.json({ error: 'This client is outside your billing scope.' }, { status: 403 });
  }

  const matterId = textOrNull(body?.matterId);
  if (matterId) {
    const matter = await db.matter.findUnique({ where: { id: matterId }, select: { clientId: true } });
    if (!matter) return NextResponse.json({ error: 'Matter not found.' }, { status: 404 });
    if (matter.clientId !== clientId) {
      return NextResponse.json({ error: 'That matter belongs to a different client.' }, { status: 400 });
    }
    if (!canSeeMatterBilling(scope, matterId)) {
      return NextResponse.json({ error: 'This matter is outside your billing scope.' }, { status: 403 });
    }
  }

  const note = textOrNull(body?.note) ?? textOrNull(body?.description);
  const draft = await db.draftCharge.create({
    data: {
      clientId,
      matterId,
      expenseType,
      amount,
      calculatedAmount: amount,
      source: 'MANUAL',
      status: 'PENDING',
      note: note ?? `Manual billing item added by ${user.name}`,
      createdBy: user.name,
      createdById: user.id,
    },
    include: CHARGE_INCLUDE,
  });

  await writeAudit(
    user.name,
    user.role,
    'DRAFT_CHARGE_CREATED',
    note ?? `${client.name} manual billing item`,
    `Manual pending draft ${draft.id}: ${expenseType} KES ${amount} — waits for approval in Billing`
  );
  await notifyLeaders(
    `${user.name} added a manual billing item for ${client.name}: ${expenseType} at KES ${amount}. Review it in Billing.`,
    'DRAFT_CHARGE_CREATED'
  );
  return NextResponse.json({ charge: draft }, { status: 201 });
}

export async function PATCH(request: Request) {
  const auth = await requireBillingManager(request);
  if (auth.error) return auth.error;
  const user = auth.user;

  const body = await request.json().catch(() => null);
  const id = typeof body?.id === 'string' ? body.id.trim() : '';
  const action = (ACTIONS as readonly string[]).includes(String(body?.action)) ? (body.action as (typeof ACTIONS)[number]) : null;
  if (!id) return NextResponse.json({ error: 'Identify the draft charge to decide.' }, { status: 400 });
  if (!action) return NextResponse.json({ error: 'Choose APPROVE, REJECT, UPDATE or RESET.' }, { status: 400 });

  const charge = await db.draftCharge.findUnique({ where: { id }, include: CHARGE_INCLUDE });
  if (!charge) return NextResponse.json({ error: 'Draft charge not found.' }, { status: 404 });
  const scope = await billingScopeForUser(user);
  if (!canSeeBillingRecord(scope, charge)) {
    return NextResponse.json({ error: 'This charge is outside your billing scope.' }, { status: 403 });
  }
  if (charge.status !== 'PENDING') {
    return NextResponse.json({ error: `This draft was already ${charge.status.toLowerCase()}.` }, { status: 409 });
  }

  // Version 6.43 — a calendar draft is a forecast until the work is confirmed.
  // The person who did the work proposes completion; an Owner/Admin confirms.
  // Manual and calculator drafts remain direct proposals with no diary gate.
  if (action === 'APPROVE' && charge.source === 'ARO_CALENDAR' && charge.calendarEventId) {
    if (charge.calendarEvent?.status !== 'COMPLETED') {
      return NextResponse.json(
        { error: 'Mark this calendar date completed before approving its charge.' },
        { status: 409 }
      );
    }
    if (!charge.calendarEvent.completionConfirmedAt) {
      return NextResponse.json(
        { error: 'An Owner or Admin must confirm the completion before this charge can be approved.' },
        { status: 409 }
      );
    }
  }

  // Version 6.45 — Part I and Part II must never both reach the ledger. A
  // pending ARO draft left over from before the matter elected the written
  // hourly basis is refused at the last gate, not silently posted.
  if (action === 'APPROVE' && charge.matterId) {
    const profile = await db.matterFeeProfile.findUnique({
      where: { matterId: charge.matterId },
      select: { billingBasis: true },
    });
    if (profile?.billingBasis === 'SCHEDULE_5_PART_I') {
      const professionalKinds = ['INSTRUCTION', 'GETTING_UP', 'ATTENDANCE', 'MENTION', 'DRAWING', 'VAT', 'OTHER'];
      // A calculator line with a professional kind is the Part II assessment.
      const calculatorProfessional = charge.costLine
        ? professionalKinds.includes(charge.costLine.kind)
        : false;
      // A calendar draft is professional only when its diary date is
      // time-based work (attendance, mention, meeting). Court filing and
      // registry disbursements are real outlays and stay billable alongside
      // the hourly fees, so they must not be blocked here.
      const eventType = charge.calendarEvent?.eventType ?? null;
      const calendarProfessional =
        charge.source === 'ARO_CALENDAR'
          ? eventType
            ? !['FILING', 'REGISTRY_VISIT'].includes(eventType)
            : charge.expenseType !== 'COURT_FILING'
          : false;
      if (calculatorProfessional || calendarProfessional) {
        return NextResponse.json(
          {
            error:
              'This matter bills by Schedule 5 Part I (hourly). Its Part II/attendance proposal was kept for comparison only; approve the logged hours instead, or switch the matter back to Part II before posting this draft.',
          },
          { status: 409 }
        );
      }
    }
  }

  // ── Correct the proposal ──────────────────────────────────────────────────
  if (action === 'UPDATE') {
    const hasAmount = body.amount !== undefined && body.amount !== null && body.amount !== '';
    const nextAmount = hasAmount ? money(body.amount) : null;
    if (hasAmount && nextAmount === null) {
      return NextResponse.json({ error: 'The amount must be zero or more.' }, { status: 400 });
    }
    const nextCategory = body.expenseType !== undefined ? categoryLabel(body.expenseType) : null;
    if (body.expenseType !== undefined && !nextCategory) {
      return NextResponse.json({ error: 'Choose or type a billing category.' }, { status: 400 });
    }
    const reason = textOrNull(body.reason);
    if (nextAmount !== null && nextAmount !== charge.amount && !reason) {
      return NextResponse.json({ error: 'Give a short reason for changing the ARO figure.' }, { status: 400 });
    }
    const receiptProvided = body.receiptAmount !== undefined;
    const nextReceipt = receiptProvided
      ? body.receiptAmount === null || body.receiptAmount === ''
        ? null
        : money(body.receiptAmount)
      : charge.receiptAmount;
    if (receiptProvided && body.receiptAmount !== null && body.receiptAmount !== '' && nextReceipt === null) {
      return NextResponse.json({ error: 'The receipt amount must be zero or more.' }, { status: 400 });
    }
    if (!hasAmount && body.expenseType === undefined && body.note === undefined && !receiptProvided) {
      return NextResponse.json({ error: 'Nothing to change on this draft.' }, { status: 400 });
    }

    // "Corrected" means the proposal no longer matches the rule estimate. Saving
    // the estimate back by hand clears the flag, exactly like RESET does.
    const finalAmount = nextAmount ?? charge.amount;
    const finalCategory = nextCategory ?? charge.expenseType;
    const isAdjusted = charge.calculatedAmount === null
      ? finalAmount !== charge.amount || finalCategory !== charge.expenseType
      : Math.abs(finalAmount - charge.calculatedAmount) > 0.004;

    const updated = await db.draftCharge.update({
      where: { id },
      data: {
        ...(nextAmount !== null ? { amount: nextAmount } : {}),
        ...(nextCategory ? { expenseType: nextCategory } : {}),
        ...(body.note !== undefined ? { note: textOrNull(body.note) } : {}),
        ...(receiptProvided ? { receiptAmount: nextReceipt } : {}),
        ...(isAdjusted
          ? { adjustedBy: user.name, adjustedAt: new Date(), adjustmentReason: reason ?? charge.adjustmentReason }
          : { adjustedBy: null, adjustedAt: null, adjustmentReason: null }),
      },
      include: CHARGE_INCLUDE,
    });

    await writeAudit(
      user.name,
      user.role,
      'DRAFT_CHARGE_EDITED',
      updated.costLine?.label ?? updated.calendarEvent?.title ?? `${updated.client?.name ?? 'Client'} billing item`,
      `${charge.expenseType} KES ${charge.amount} → ${updated.expenseType} KES ${updated.amount}${reason ? ` · ${reason}` : ''}`
    );
    return NextResponse.json({ charge: updated });
  }

  // ── Put the rule estimate back ────────────────────────────────────────────
  if (action === 'RESET') {
    if (typeof charge.calculatedAmount !== 'number') {
      return NextResponse.json({ error: 'This draft has no stored rule estimate to reset to.' }, { status: 400 });
    }
    const updated = await db.draftCharge.update({
      where: { id },
      data: {
        amount: charge.calculatedAmount,
        receiptAmount: null,
        adjustedBy: null,
        adjustedAt: null,
        adjustmentReason: null,
      },
      include: CHARGE_INCLUDE,
    });
    await writeAudit(
      user.name,
      user.role,
      'DRAFT_CHARGE_RESET',
      updated.costLine?.label ?? updated.calendarEvent?.title ?? `${updated.client?.name ?? 'Client'} billing item`,
      `Reset to the rule estimate KES ${charge.calculatedAmount} (was KES ${charge.amount})`
    );
    return NextResponse.json({ charge: updated });
  }

  // ── Approve or reject ─────────────────────────────────────────────────────
  const hasReceipt = body.receiptAmount !== undefined && body.receiptAmount !== null && body.receiptAmount !== '';
  let receiptAmount: number | null = charge.receiptAmount;
  if (hasReceipt) {
    const parsed = money(body.receiptAmount);
    if (parsed === null) {
      return NextResponse.json({ error: 'The receipt amount must be zero or more.' }, { status: 400 });
    }
    receiptAmount = parsed;
  }
  const note = textOrNull(body.note) ?? charge.note;

  // The ledger post, the draft decision and the calculator line's decision are
  // ONE human decision. They succeed together or not at all; a retry cannot
  // post a second ClientExpense because the status moves out of PENDING.
  const updated = await db.$transaction(async (tx) => {
    let postedExpenseId = charge.postedExpenseId;
    let postedAt = charge.postedAt;

    // Requirement §6: an actual receipt overrides the rule figure — but it must
    // never overwrite a figure a human already corrected, whether that happened
    // in Billing or on the calculator line before it was sent here.
    const untouched = charge.calculatedAmount === null
      ? charge.adjustedAt === null
      : Math.abs(charge.amount - charge.calculatedAmount) <= 0.004;
    const finalAmount =
      action === 'APPROVE' && receiptAmount !== null && untouched ? receiptAmount : charge.amount;

    if (action === 'APPROVE' && !charge.postedExpenseId) {
      const expense = await tx.clientExpense.create({
        data: {
          clientId: charge.clientId,
          // Keep the matter: an earmarked deposit may only pay this matter's
          // charges, and a matter invoice must be able to freeze this row.
          matterId: charge.matterId,
          type: charge.expenseType,
          description: `${charge.costLine?.label ?? charge.calendarEvent?.title ?? charge.expenseType}${charge.costLine?.citation ? ` — ${charge.costLine.citation}` : ''}${note ? ` — ${note}` : ''}`,
          amount: finalAmount,
          date: charge.calendarEvent?.date ?? new Date(),
          addedById: user.id,
          addedBy: user.name,
        },
      });
      postedExpenseId = expense.id;
      postedAt = new Date();
    }

    const next = await tx.draftCharge.update({
      where: { id },
      data: {
        status: action === 'APPROVE' ? 'APPROVED' : 'REJECTED',
        ...(action === 'APPROVE' ? { amount: finalAmount } : {}),
        receiptAmount,
        note,
        resolvedBy: user.name,
        resolvedAt: new Date(),
        postedExpenseId,
        postedAt,
      },
      include: CHARGE_INCLUDE,
    });

    if (charge.costLineId) {
      await tx.matterCostLine.update({
        where: { id: charge.costLineId },
        data: {
          status: action === 'APPROVE' ? 'APPROVED' : 'REJECTED',
          ...(action === 'APPROVE' ? { amount: next.amount } : {}),
        },
      });
    }
    return next;
  });

  const decision = action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
  await writeAudit(
    user.name,
    user.role,
    action === 'APPROVE' ? 'DRAFT_CHARGE_APPROVED' : 'DRAFT_CHARGE_REJECTED',
    charge.costLine?.label ?? charge.calendarEvent?.title ?? `${charge.client?.name ?? 'Client'} draft charge`,
    `KES ${updated.amount}${receiptAmount !== null ? ` (receipt KES ${receiptAmount})` : ''} · ${decision}${action === 'APPROVE' ? ' · posted to client ledger' : ''}${note ? ` · ${note}` : ''}`
  );
  await notifyLeaders(
    `Draft charge for ${charge.client?.name ?? 'a client'} (${charge.calendarEvent?.title ?? charge.costLine?.label ?? 'billing item'}) was ${decision.toLowerCase()} by ${user.name} at KES ${updated.amount}${action === 'APPROVE' ? ' and posted to the client ledger' : ''}.`,
    `DRAFT_CHARGE_${decision}`
  );

  return NextResponse.json({ charge: updated });
}
