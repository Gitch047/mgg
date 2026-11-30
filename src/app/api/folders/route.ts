// POST /api/folders — create a folder, or a subfolder when parentId is given.
// Gate: canEditFloor(user.role) — editors and above (same floor as creating a
// document: organizing inside a matter is daily work).
// Rules the server enforces (the UI only hides; the server decides):
//   1. The matter must exist.
//   2. If parentId is given, that folder must exist AND live in the SAME
//      matter — a folder can never reach across matters.
//   3. Two siblings (same matter, same parent) may not share a name,
//      case-insensitively.
// Every creation lands in the audit trail: CREATED_FOLDER.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canEditFloor } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { notifyOwners, notifyActor } from '@/lib/notify';
import { canAccessMatter } from '@/lib/matter-access';

export async function POST(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  if (!canEditFloor(user.role)) {
    return NextResponse.json(
      { error: `You don't have access to create folders yet. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const matterId = typeof body?.matterId === 'string' ? body.matterId : null;
  const name = typeof body?.name === 'string' && body.name.trim().length > 0 ? body.name.trim() : null;
  const parentId = typeof body?.parentId === 'string' && body.parentId.length > 0 ? body.parentId : null;

  if (!matterId) return NextResponse.json({ error: 'matterId is required' }, { status: 400 });
  if (!name) return NextResponse.json({ error: 'Folder name is required' }, { status: 400 });

  const matter = await db.matter.findUnique({ where: { id: matterId }, include: { client: true } });
  if (!matter || matter.client.deletedAt) return NextResponse.json({ error: 'Matter not found' }, { status: 404 });
  if (!(await canAccessMatter(user, matter.id))) {
    return NextResponse.json({ error: 'You do not have access to this matter.' }, { status: 403 });
  }

  // Rule 2: the parent must exist and belong to the same matter.
  let parentName: string | null = null;
  if (parentId !== null) {
    const parent = await db.folder.findUnique({ where: { id: parentId } });
    if (!parent || parent.deletedAt) return NextResponse.json({ error: 'Parent folder not found' }, { status: 404 });
    if (parent.matterId !== matterId) {
      return NextResponse.json({ error: 'A subfolder must live in the same matter as its parent folder.' }, { status: 400 });
    }
    parentName = parent.name;
  }

  // Rule 3: no duplicate names among siblings (folders sharing matter + parent).
  const siblings = await db.folder.findMany({
    // Recycled folders are out of sight and out of the way: their names do
    // not block a new sibling until (and unless) they are restored.
    where: { matterId, parentId, deletedAt: null },
    select: { name: true },
  });
  const duplicate = siblings.some((f) => f.name.toLowerCase() === name.toLowerCase());
  if (duplicate) {
    return NextResponse.json({ error: `A folder named "${name}" already exists here.` }, { status: 409 });
  }

  const folder = await db.folder.create({
    data: { name, matterId, parentId },
  });

  const where = parentName ? `Subfolder created under ${parentName}` : 'Folder created at matter root';
  await writeAudit(user.name, user.role, 'CREATED_FOLDER', folder.name, `${where} in ${matter.reference} — ${matter.name}`);

  // Version 6.5 — every folder created is announced to the owners (the
  // bell). Version 6.17 — the creator hears their own action too ("You …").
  await notifyOwners(
    `${user.name} created the folder "${folder.name}" in ${matter.reference} — ${matter.client.name}.`,
    'FOLDER_CREATED',
    user.id
  );
  await notifyActor(
    user.id,
    `You created the folder "${folder.name}" in ${matter.reference} — ${matter.client.name}.`,
    'FOLDER_CREATED'
  );

  return NextResponse.json({ folder }, { status: 201 });
}
