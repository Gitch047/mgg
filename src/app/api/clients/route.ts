// POST /api/clients — open a new client record. Version 3.
// Gate: canManageAccess(user.role) — managers and owners. Onboarding a client
// is a business decision, exactly like opening a matter (same floor).
// The New Folder dialog uses this when the user types a brand-new client
// name: it creates the client here, then opens its first matter, then lands
// the new folder inside it.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canManageAccess } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';

export async function POST(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  if (!canManageAccess(user.role)) {
    return NextResponse.json(
      { error: `Opening a new client requires manager access. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const name = typeof body?.name === 'string' ? body.name.trim() : null;
  const industry = typeof body?.industry === 'string' && body.industry.trim().length > 0 ? body.industry.trim() : null;

  if (!name) return NextResponse.json({ error: 'Client name is required' }, { status: 400 });

  const existing = await db.client.findFirst({ where: { name: { equals: name } } });
  if (existing) {
    return NextResponse.json({ error: `A client named "${name}" already exists.` }, { status: 409 });
  }

  const client = await db.client.create({ data: { name, industry } });
  await writeAudit(user.name, user.role, 'CREATED_CLIENT', client.name, 'Client record opened from the New Folder dialog');

  return NextResponse.json({ client }, { status: 201 });
}
