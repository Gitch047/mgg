// /api/matters/[id]/hourly-agreements — Schedule 5 Part I, the written hourly
// election that is the ALTERNATIVE to the Part II assessment.
//
// Why a separate table: Part I is not a fee rule. It is a negotiated contract
// (paragraph 2 of Schedule 5), and for criminal work section 45(1)(c) of the
// Advocates Act requires the client's written and signed agreement. This route
// stores that agreement and its rates so a time entry can cite the exact
// document and the exact rate of the day.
//
// GET    — matter-team read: the agreements and their rates.
// POST   — fee-editor: create one agreement with its initial rate(s).
// PATCH  — fee-editor: correct an agreement and its rate set, never history.
// DELETE — fee-editor: deactivate an agreement. Rows are never destroyed, so
//          invoiced time keeps its audit trail.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireMatterFeeEdit, requireMatterRead } from '@/lib/matter-access';
import { writeAudit } from '@/lib/server-audit';

const BASIS_PART_I = 'SCHEDULE_5_PART_I';

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

// Noon-UTC, the same all-day convention as the calendar and time ledger.
function normalizeDay(raw: unknown): Date | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  parsed.setUTCHours(12, 0, 0, 0);
  return parsed;
}

function money(value: unknown): number | null {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100_000_000) return null;
  return Math.round(parsed * 100) / 100;
}

interface RateInput {
  id?: string;
  label: string;
  userId: string | null;
  hourlyRate: number;
  effectiveFrom: Date;
  effectiveTo: Date | null;
}

function readRates(raw: unknown): { rates?: RateInput[]; error?: string } {
  if (raw === undefined) return {};
  if (!Array.isArray(raw)) return { error: 'Rates must be a list.' };
  const rates: RateInput[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return { error: 'Each rate must be an object.' };
    const row = item as Record<string, unknown>;
    const label = textOrNull(row.label);
    const hourlyRate = money(row.hourlyRate);
    const effectiveFrom = normalizeDay(row.effectiveFrom);
    const effectiveTo = row.effectiveTo === null || row.effectiveTo === '' ? null : normalizeDay(row.effectiveTo);
    if (!label) return { error: 'Give every rate a label (for example Partner or Associate).' };
    if (hourlyRate === null) return { error: `Rate "${label}" must be a positive amount in KES.` };
    if (!effectiveFrom) return { error: `Rate "${label}" needs a valid effective date.` };
    if (row.effectiveTo !== undefined && row.effectiveTo !== null && row.effectiveTo !== '' && !effectiveTo) {
      return { error: `Rate "${label}" has an invalid end date.` };
    }
    if (effectiveTo && effectiveTo.getTime() < effectiveFrom.getTime()) {
      return { error: `Rate "${label}" ends before it begins.` };
    }
    rates.push({
      id: typeof row.id === 'string' && row.id.trim() ? row.id.trim() : undefined,
      label,
      userId: textOrNull(row.userId),
      hourlyRate,
      effectiveFrom,
      effectiveTo,
    });
  }
  return { rates };
}

async function loadAgreements(matterId: string) {
  return db.matterHourlyAgreement.findMany({
    where: { matterId },
    orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    include: {
      rates: {
        orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'asc' }],
        include: { user: { select: { id: true, name: true } } },
      },
    },
  });
}

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const access = await requireMatterRead(request, id);
  if (access.error) return access.error;
  return NextResponse.json({ agreements: await loadAgreements(id) });
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const access = await requireMatterFeeEdit(request, id);
  if (access.error) return access.error;

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Provide the hourly agreement.' }, { status: 400 });
  }

  const agreementReference = textOrNull(body.agreementReference);
  if (!agreementReference) {
    return NextResponse.json({ error: 'Record the agreement reference (the written document this rate comes from).' }, { status: 400 });
  }
  const effectiveFrom = normalizeDay(body.effectiveFrom);
  if (!effectiveFrom) return NextResponse.json({ error: 'Pick the date the agreement takes effect.' }, { status: 400 });
  const effectiveTo = body.effectiveTo === null || body.effectiveTo === '' ? null : normalizeDay(body.effectiveTo);
  if (body.effectiveTo !== undefined && body.effectiveTo !== null && body.effectiveTo !== '' && !effectiveTo) {
    return NextResponse.json({ error: 'The agreement end date is invalid.' }, { status: 400 });
  }
  if (effectiveTo && effectiveTo.getTime() < effectiveFrom.getTime()) {
    return NextResponse.json({ error: 'The agreement ends before it begins.' }, { status: 400 });
  }

  const parsedRates = readRates(body.rates);
  if (parsedRates.error) return NextResponse.json({ error: parsedRates.error }, { status: 400 });
  const rates = parsedRates.rates ?? [];
  if (rates.length === 0) {
    return NextResponse.json({ error: 'Add at least one hourly rate to the agreement.' }, { status: 400 });
  }

  const writtenAgreement = body.writtenAgreement === true;
  const signedByName = textOrNull(body.signedByName);
  const signedAt = body.signedAt ? normalizeDay(body.signedAt) : null;
  const active = body.active !== false;
  if (active && !writtenAgreement) {
    return NextResponse.json(
      { error: 'Schedule 5 Part I needs a written agreement. Tick that it is in writing before activating it.' },
      { status: 400 }
    );
  }
  if (active && !signedByName) {
    return NextResponse.json(
      { error: 'Record the client (or authorised agent) who signed the hourly agreement.' },
      { status: 400 }
    );
  }
  if (active && !signedAt) {
    return NextResponse.json({ error: 'Record the date the client signed the hourly agreement.' }, { status: 400 });
  }

  const agreement = await db.matterHourlyAgreement.create({
    data: {
      matterId: id,
      basis: BASIS_PART_I,
      agreementReference,
      writtenAgreement,
      signedByName,
      signedAt,
      effectiveFrom,
      effectiveTo,
      notes: textOrNull(body.notes),
      active,
      createdBy: access.user.name,
      createdById: access.user.id,
      rates: {
        create: rates.map((rate) => ({
          label: rate.label,
          userId: rate.userId,
          hourlyRate: rate.hourlyRate,
          effectiveFrom: rate.effectiveFrom,
          effectiveTo: rate.effectiveTo,
        })),
      },
    },
  });

  await writeAudit(
    access.user.name,
    access.user.role,
    'MATTER_HOURLY_AGREEMENT_SAVED',
    access.matter.name,
    `Schedule 5 Part I agreement ${agreementReference} for ${access.matter.reference} · ${rates.length} rate(s)${active ? '' : ' (inactive)'}`
  );

  return NextResponse.json({ agreements: await loadAgreements(id), agreementId: agreement.id }, { status: 201 });
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const access = await requireMatterFeeEdit(request, id);
  if (access.error) return access.error;

  const body = await request.json().catch(() => null);
  const agreementId = textOrNull(body?.agreementId ?? body?.id);
  if (!agreementId) return NextResponse.json({ error: 'Identify the agreement to change.' }, { status: 400 });

  const existing = await db.matterHourlyAgreement.findFirst({
    where: { id: agreementId, matterId: id },
    include: {
      rates: {
        include: { _count: { select: { timeEntries: true } } },
        orderBy: [{ effectiveFrom: 'asc' }],
      },
    },
  });
  if (!existing) return NextResponse.json({ error: 'Hourly agreement not found.' }, { status: 404 });

  const agreementReference = body.agreementReference === undefined
    ? existing.agreementReference
    : textOrNull(body.agreementReference);
  if (!agreementReference) return NextResponse.json({ error: 'The agreement reference cannot be blank.' }, { status: 400 });

  let effectiveFrom = existing.effectiveFrom;
  if (body.effectiveFrom !== undefined) {
    const parsed = normalizeDay(body.effectiveFrom);
    if (!parsed) return NextResponse.json({ error: 'The agreement start date is invalid.' }, { status: 400 });
    effectiveFrom = parsed;
  }
  let effectiveTo = existing.effectiveTo;
  if (body.effectiveTo !== undefined) {
    effectiveTo = body.effectiveTo === null || body.effectiveTo === '' ? null : normalizeDay(body.effectiveTo);
    if (body.effectiveTo !== null && body.effectiveTo !== '' && !effectiveTo) {
      return NextResponse.json({ error: 'The agreement end date is invalid.' }, { status: 400 });
    }
  }
  if (effectiveTo && effectiveTo.getTime() < effectiveFrom.getTime()) {
    return NextResponse.json({ error: 'The agreement ends before it begins.' }, { status: 400 });
  }

  const writtenAgreement = body.writtenAgreement === undefined ? existing.writtenAgreement : body.writtenAgreement === true;
  const signedByName = body.signedByName === undefined ? existing.signedByName : textOrNull(body.signedByName);
  const signedAt = body.signedAt === undefined
    ? existing.signedAt
    : body.signedAt === null || body.signedAt === ''
      ? null
      : normalizeDay(body.signedAt);
  if (body.signedAt !== undefined && body.signedAt !== null && body.signedAt !== '' && !signedAt) {
    return NextResponse.json({ error: 'The signing date is invalid.' }, { status: 400 });
  }
  const active = body.active === undefined ? existing.active : body.active === true;

  const parsedRates = readRates(body.rates);
  if (parsedRates.error) return NextResponse.json({ error: parsedRates.error }, { status: 400 });
  const incomingRates = parsedRates.rates;
  // Omitted rates are closed or deleted below, so only the submitted list (or
  // the untouched existing list) counts towards "has a usable rate".
  const finalRateCount = incomingRates === undefined ? existing.rates.length : incomingRates.length;

  if (active && !writtenAgreement) {
    return NextResponse.json(
      { error: 'Schedule 5 Part I needs a written agreement. Tick that it is in writing before activating it.' },
      { status: 400 }
    );
  }
  if (active && !signedByName) {
    return NextResponse.json(
      { error: 'Record the client (or authorised agent) who signed the hourly agreement.' },
      { status: 400 }
    );
  }
  if (active && !signedAt) {
    return NextResponse.json({ error: 'Record the date the client signed the hourly agreement.' }, { status: 400 });
  }
  if (active && finalRateCount === 0) {
    return NextResponse.json({ error: 'Add at least one hourly rate to the agreement.' }, { status: 400 });
  }

  await db.$transaction(async (tx) => {
    await tx.matterHourlyAgreement.update({
      where: { id: agreementId },
      data: {
        agreementReference,
        writtenAgreement,
        signedByName,
        signedAt,
        effectiveFrom,
        effectiveTo,
        notes: body.notes === undefined ? existing.notes : textOrNull(body.notes),
        active,
        updatedBy: access.user.name,
      },
    });

    if (incomingRates !== undefined) {
      const keptIds = new Set(incomingRates.map((rate) => rate.id).filter((value): value is string => Boolean(value)));
      for (const rate of incomingRates) {
        if (rate.id) {
          // Only a rate that belongs to THIS agreement may be edited.
          const owned = existing.rates.some((row) => row.id === rate.id);
          if (!owned) continue;
          await tx.matterHourlyRate.update({
            where: { id: rate.id },
            data: {
              label: rate.label,
              userId: rate.userId,
              hourlyRate: rate.hourlyRate,
              effectiveFrom: rate.effectiveFrom,
              effectiveTo: rate.effectiveTo,
            },
          });
        } else {
          await tx.matterHourlyRate.create({
            data: {
              agreementId,
              label: rate.label,
              userId: rate.userId,
              hourlyRate: rate.hourlyRate,
              effectiveFrom: rate.effectiveFrom,
              effectiveTo: rate.effectiveTo,
            },
          });
        }
      }
      // A removed rate that has never priced an entry can go. One that has an
      // entry is closed instead, because deleting it would blank the audit.
      for (const rate of existing.rates) {
        if (keptIds.has(rate.id)) continue;
        if (rate._count.timeEntries > 0) {
          await tx.matterHourlyRate.update({
            where: { id: rate.id },
            data: { effectiveTo: rate.effectiveTo ?? new Date() },
          });
        } else {
          await tx.matterHourlyRate.delete({ where: { id: rate.id } });
        }
      }
    }
  });

  await writeAudit(
    access.user.name,
    access.user.role,
    'MATTER_HOURLY_AGREEMENT_SAVED',
    access.matter.name,
    `Schedule 5 Part I agreement ${agreementReference} updated for ${access.matter.reference}${active ? '' : ' (inactive)'}`
  );

  return NextResponse.json({ agreements: await loadAgreements(id) });
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const access = await requireMatterFeeEdit(request, id);
  if (access.error) return access.error;

  const url = new URL(request.url);
  const agreementId = url.searchParams.get('agreementId');
  if (!agreementId) return NextResponse.json({ error: 'Pass the agreement id.' }, { status: 400 });
  const existing = await db.matterHourlyAgreement.findFirst({ where: { id: agreementId, matterId: id } });
  if (!existing) return NextResponse.json({ error: 'Hourly agreement not found.' }, { status: 404 });

  await db.matterHourlyAgreement.update({
    where: { id: agreementId },
    data: { active: false, updatedBy: access.user.name },
  });
  await writeAudit(
    access.user.name,
    access.user.role,
    'MATTER_HOURLY_AGREEMENT_SAVED',
    access.matter.name,
    `Schedule 5 Part I agreement ${existing.agreementReference} deactivated for ${access.matter.reference}`
  );
  return NextResponse.json({ agreements: await loadAgreements(id) });
}
