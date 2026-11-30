// /api/holiday-confirmations — yearly Idd/Eid confirmation (Version 6.41).
// GET signed-in staff see which years are confirmed; POST/PATCH managers enter
// the Gazette or moon-sighting date by hand. Nothing is calculated or scraped.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canComment, canManageHolidayConfirmation } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';

const SOURCES = ['GAZETTE', 'MOON_SIGHTING'] as const;

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function wholeYear(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 2024 && parsed <= 2100 ? parsed : null;
}

function dateValue(value: unknown): Date | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T12:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export async function GET(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (user.isClient || !canComment(user.role)) {
    return NextResponse.json(
      { error: `Yearly date confirmation is a staff view. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }
  const confirmations = await db.holidayConfirmation.findMany({ orderBy: { year: 'desc' } });
  return NextResponse.json({
    confirmations,
    canManage: canManageHolidayConfirmation(user.role),
    currentYear: new Date().getUTCFullYear(),
    sources: SOURCES,
  });
}

export async function POST(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canManageHolidayConfirmation(user.role)) {
    return NextResponse.json(
      { error: `Only a manager, owner or admin can confirm a yearly date. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const year = wholeYear(body?.year);
  const confirmedAt = dateValue(body?.confirmedAt);
  const source = SOURCES.find((value) => value === body?.source);
  if (year === null) return NextResponse.json({ error: 'Enter a year between 2024 and 2100.' }, { status: 400 });
  if (!confirmedAt) return NextResponse.json({ error: 'Enter the confirmed date as YYYY-MM-DD.' }, { status: 400 });
  if (!source) return NextResponse.json({ error: 'Choose Gazette or moon sighting as the source.' }, { status: 400 });

  const existing = await db.holidayConfirmation.findUnique({ where: { year }, select: { id: true } });
  if (existing) return NextResponse.json({ error: `${year} has already been confirmed. Edit that row instead.` }, { status: 409 });

  const confirmation = await db.holidayConfirmation.create({
    data: {
      year,
      confirmedAt,
      source,
      checkedBy: user.name,
      checkedById: user.id,
      checkedAt: new Date(),
      note: text(body?.note),
    },
  });
  await writeAudit(
    user.name,
    user.role,
    'HOLIDAY_DATE_CONFIRMED',
    `${year} Idd/Eid date`,
    `${source} · ${body.confirmedAt}${confirmation.note ? ` · ${confirmation.note}` : ''}`
  );
  return NextResponse.json({ confirmation }, { status: 201 });
}

export async function PATCH(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canManageHolidayConfirmation(user.role)) {
    return NextResponse.json(
      { error: `Only a manager, owner or admin can confirm a yearly date. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const year = wholeYear(body?.year);
  if (year === null) return NextResponse.json({ error: 'Enter a year between 2024 and 2100.' }, { status: 400 });
  const existing = await db.holidayConfirmation.findUnique({ where: { year } });
  if (!existing) return NextResponse.json({ error: `No confirmation exists for ${year}.` }, { status: 404 });

  const data: Record<string, unknown> = {
    checkedBy: user.name,
    checkedById: user.id,
    checkedAt: new Date(),
  };
  if (body.confirmedAt !== undefined) {
    const confirmedAt = dateValue(body.confirmedAt);
    if (!confirmedAt) return NextResponse.json({ error: 'Enter the confirmed date as YYYY-MM-DD.' }, { status: 400 });
    data.confirmedAt = confirmedAt;
  }
  if (body.source !== undefined) {
    const source = SOURCES.find((value) => value === body.source);
    if (!source) return NextResponse.json({ error: 'Choose Gazette or moon sighting as the source.' }, { status: 400 });
    data.source = source;
  }
  if (body.note !== undefined) data.note = body.note === '' || body.note === null ? null : text(body.note);

  const confirmation = await db.holidayConfirmation.update({ where: { year }, data });
  await writeAudit(user.name, user.role, 'HOLIDAY_DATE_UPDATED', `${year} Idd/Eid date`, `Source ${confirmation.source} · ${new Date(confirmation.confirmedAt).toISOString()}`);
  return NextResponse.json({ confirmation });
}
