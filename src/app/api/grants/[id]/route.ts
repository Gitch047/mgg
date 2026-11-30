// DELETE /api/grants/[id] — revoke a guest's share.
// Gate: canManageAccess(user.role) — managers and owners, same floor as
// granting. Revoking is audited as ACCESS_REVOKED so the log shows both
// halves of the story: who shared, who unshared, and when.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canManageAccess, canSeeMarkedDocument } from '@/lib/acl';
import { getUserFromRequest } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  if (!canManageAccess(user.role)) {
    return NextResponse.json(
      { error: 'Only managers and owners can revoke guest access.' },
      { status: 403 }
    );
  }

  // Load with the relations so the audit row can speak in names, not ids.
  const grant = await db.resourceGrant.findUnique({
    where: { id },
    include: {
      user: { select: { name: true } },
      folder: { select: { name: true } },
      document: { select: { title: true, isConfidential: true, confidentialById: true } },
    },
  });
  if (!grant) return NextResponse.json({ error: 'Share not found (already revoked?)' }, { status: 404 });
  if (grant.document && !canSeeMarkedDocument(user.role, user.id, grant.document)) {
    return NextResponse.json({ error: 'Share not found (already revoked?)' }, { status: 404 });
  }

  await db.resourceGrant.delete({ where: { id } });

  const targetTitle = grant.folder?.name ?? (grant.document?.isConfidential ? '[confidential document]' : grant.document?.title) ?? 'unknown resource';
  await writeAudit(user.name, user.role, 'ACCESS_REVOKED', targetTitle, `Access revoked for ${grant.user.name}`);

  return NextResponse.json({ ok: true });
}
