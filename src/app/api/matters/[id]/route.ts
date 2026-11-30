// PATCH /api/matters/[id] — rename a matter. Managers, Owners and Admin only.
// The reference (for example JAMB-003) is the stable business key and never
// changes. The id never changes either, so documents, folders, grants, diary
// dates, billing rows and audit history all stay attached to the same matter.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canManageAccess } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canManageAccess(user.role)) {
    return NextResponse.json(
      { error: `Renaming a matter requires manager access. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const matter = await db.matter.findUnique({
    where: { id },
    include: { client: { select: { name: true } } },
  });
  if (!matter) return NextResponse.json({ error: 'Matter not found' }, { status: 404 });

  const body = await request.json().catch(() => null);
  const name = typeof body?.name === 'string' && body.name.trim().length > 0 ? body.name.trim() : null;
  const hasName = typeof body?.name === 'string';
  const hasResponsible = typeof body?.responsibleUserId === 'string';
  if (!hasName && !hasResponsible) {
    return NextResponse.json({ error: 'Provide a matter name or a responsible advocate.' }, { status: 400 });
  }
  if (hasName && !name) return NextResponse.json({ error: 'Matter name is required.' }, { status: 400 });

  let responsibleUserId: string | undefined;
  if (hasResponsible) {
    const candidate = body.responsibleUserId.trim();
    if (!candidate) {
      responsibleUserId = undefined; // clearing the assignment is allowed
    } else {
      const responsible = await db.user.findUnique({ where: { id: candidate } });
      if (!responsible || responsible.isClient || responsible.role === 1) {
        return NextResponse.json({ error: 'Choose an internal user as the responsible advocate.' }, { status: 400 });
      }
      responsibleUserId = candidate;
    }
  }

  if (!hasResponsible && name === matter.name) return NextResponse.json({ matter });

  if (hasName && name && name !== matter.name) {
    const siblings = await db.matter.findMany({
      where: { clientId: matter.clientId, id: { not: id } },
      select: { name: true },
    });
    if (siblings.some((candidate) => candidate.name.toLowerCase() === name.toLowerCase())) {
      return NextResponse.json({ error: `This client already has a matter named "${name}".` }, { status: 409 });
    }
  }

  const nextName = hasName && name ? name : matter.name;
  const updated = await db.matter.update({
    where: { id },
    data: {
      ...(hasName && name ? { name } : {}),
      ...(hasResponsible ? { responsibleUserId: responsibleUserId ?? null } : {}),
    },
    include: { responsibleUser: { select: { id: true, name: true } } },
  });
  await writeAudit(
    user.name,
    user.role,
    'RENAMED',
    nextName,
    `Matter ${matter.reference}: ${hasName && name && name !== matter.name ? `renamed from "${matter.name}" to "${name}"` : 'assignment updated'} — responsible advocate now ${updated.responsibleUser?.name ?? 'unassigned'} for ${matter.client.name}`
  );

  return NextResponse.json({ matter: updated });
}
