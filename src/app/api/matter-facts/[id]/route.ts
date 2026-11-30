// DELETE /api/matter-facts/[id] — Version 6.32.
// Removing a fact from the register is a soft delete: the audit row keeps the
// story, and the accepted-by snapshot survives.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canEditFloor } from '@/lib/acl';
import { canAccessMatter } from '@/lib/matter-access';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canEditFloor(user.role)) {
    return NextResponse.json(
      { error: `Removing a fact needs editing rights. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const { id } = await params;
  const fact = await db.matterFact.findFirst({ where: { id, deletedAt: null }, include: { matter: { select: { name: true, reference: true } } } });
  if (!fact) return NextResponse.json({ error: 'Fact not found' }, { status: 404 });
  if (!(await canAccessMatter(user, fact.matterId))) {
    return NextResponse.json({ error: 'You do not have access to this matter.' }, { status: 403 });
  }

  await db.matterFact.update({ where: { id }, data: { deletedAt: new Date() } });
  await writeAudit(
    user.name,
    user.role,
    'AI_FACT_REJECTED',
    `${fact.matter.name} / ${fact.matter.reference}`,
    `${fact.type}: ${fact.label} — removed from the matter fact register`
  ).catch(() => undefined);

  return NextResponse.json({ ok: true });
}
