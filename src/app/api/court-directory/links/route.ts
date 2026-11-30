// /api/court-directory/links — the curated magistrate/judge hearing URLs.
// POST creates or replaces the URL for one official in one court (the schema
// has a unique court + official name pair). PATCH updates an existing row's URL
// and/or the date it was last checked. Managers, owners and admins only.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canManageCourtDirectory } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function validUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function parseCheckedAt(value: unknown): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

async function requireManager(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return { error: NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 }) };
  }
  if (!canManageCourtDirectory(user.role)) {
    return {
      error: NextResponse.json(
        { error: `Only a manager, owner or admin can curate hearing links. Your access level is ${humanRole(user.role)}.` },
        { status: 403 }
      ),
    };
  }
  return { user };
}

export async function POST(request: Request) {
  const auth = await requireManager(request);
  if (auth.error) return auth.error;
  const user = auth.user;

  const body = await request.json().catch(() => null);
  const courtId = text(body?.courtId);
  const officialName = text(body?.officialName);
  const url = validUrl(body?.url) ? body.url.trim() : null;
  const platform = text(body?.platform);
  const hasCheckedAt = body?.lastCheckedAt !== undefined;
  const lastCheckedAt = parseCheckedAt(body?.lastCheckedAt);

  if (!courtId) return NextResponse.json({ error: 'Pick the court.' }, { status: 400 });
  if (!officialName) return NextResponse.json({ error: 'Give the magistrate or judge’s name.' }, { status: 400 });
  if (!url) return NextResponse.json({ error: 'Enter a full http or https hearing URL.' }, { status: 400 });
  if (hasCheckedAt && lastCheckedAt === undefined) {
    return NextResponse.json({ error: 'The date last checked is not valid.' }, { status: 400 });
  }
  const court = await db.court.findUnique({ where: { id: courtId }, select: { name: true } });
  if (!court) return NextResponse.json({ error: 'Court not found.' }, { status: 404 });

  const link = await db.courtHearingLink.upsert({
    where: { courtId_officialName: { courtId, officialName } },
    create: {
      courtId,
      officialName,
      platform,
      url,
      lastCheckedAt: lastCheckedAt ?? null,
      lastCheckedBy: lastCheckedAt ? user.name : null,
      updatedBy: user.name,
    },
    update: {
      platform,
      url,
      lastCheckedAt: lastCheckedAt ?? null,
      ...(hasCheckedAt ? { lastCheckedBy: lastCheckedAt ? user.name : null } : {}),
      updatedBy: user.name,
    },
  });
  await writeAudit(
    user.name,
    user.role,
    'COURT_DIRECTORY_LINK_SAVED',
    `${court.name} — ${officialName}`,
    `${platform ? `${platform} · ` : ''}${url}${hasCheckedAt && lastCheckedAt ? ` · checked by ${user.name} at ${lastCheckedAt.toISOString()}` : ''}`
  );

  return NextResponse.json({ link }, { status: 201 });
}

export async function PATCH(request: Request) {
  const auth = await requireManager(request);
  if (auth.error) return auth.error;
  const user = auth.user;

  const body = await request.json().catch(() => null);
  const id = text(body?.id);
  const courtId = text(body?.courtId);
  const officialName = text(body?.officialName);
  const url = body?.url === undefined ? undefined : validUrl(body.url) ? body.url.trim() : null;
  const hasCheckedAt = body?.lastCheckedAt !== undefined;
  const lastCheckedAt = parseCheckedAt(body?.lastCheckedAt);

  if (!id && !(courtId && officialName)) {
    return NextResponse.json({ error: 'Identify the link by id, or by court and official name.' }, { status: 400 });
  }
  if (url === null) return NextResponse.json({ error: 'Enter a full http or https hearing URL.' }, { status: 400 });
  if (hasCheckedAt && lastCheckedAt === undefined) {
    return NextResponse.json({ error: 'The date last checked is not valid.' }, { status: 400 });
  }

  const link = id
    ? await db.courtHearingLink.findUnique({ where: { id }, include: { court: { select: { name: true } } } })
    : await db.courtHearingLink.findUnique({
        where: { courtId_officialName: { courtId: courtId as string, officialName: officialName as string } },
        include: { court: { select: { name: true } } },
      });
  if (!link) return NextResponse.json({ error: 'Hearing link not found.' }, { status: 404 });

  if (url === undefined && !hasCheckedAt) {
    return NextResponse.json({ error: 'Nothing to update.' }, { status: 400 });
  }
  // The caller sends only what changed; parseCheckedAt distinguishes "not
  // supplied" (undefined) from "clear the checked date" (null).
  const updated = await db.courtHearingLink.update({
    where: { id: link.id },
    data: {
      ...(url !== undefined ? { url } : {}),
      ...(hasCheckedAt ? { lastCheckedAt, lastCheckedBy: lastCheckedAt ? user.name : null } : {}),
      updatedBy: user.name,
    },
  });
  await writeAudit(
    user.name,
    user.role,
    'COURT_DIRECTORY_LINK_UPDATED',
    `${link.court.name} — ${link.officialName}`,
    url !== undefined
      ? `URL now ${url}${hasCheckedAt && lastCheckedAt ? ` · checked by ${user.name} at ${lastCheckedAt.toISOString()}` : ''}`
      : `Last checked ${lastCheckedAt ? `${lastCheckedAt.toISOString()} by ${user.name}` : 'cleared'}`
  );

  return NextResponse.json({ link: updated });
}
