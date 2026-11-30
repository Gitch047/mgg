// POST /api/folders/ensure — Version 6.15: FIND-OR-CREATE a folder.
//
// The drag-and-drop mirroring walks a dropped tree segment by segment
// ("Contracts", then "Contracts/Acme", ...). The plain POST /api/folders
// refuses a duplicate sibling name with 409 — correct for a human clicking
// New Folder, useless for mirroring, which needs the folder's ID either way
// (a re-dropped "Contracts" must REUSE the existing folder, never duplicate
// it and never fail). This route answers that exact question: give me this
// folder under this parent; create it if it is missing; tell me which.
//
// Gates and rules mirror POST /api/folders exactly: canEditFloor, the matter
// must exist, the parent must exist in the SAME matter, names compared
// case-insensitively among siblings. A creation writes the same audit row and
// owner notification as a normal New Folder click; a find writes nothing —
// finding is not an event.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canEditFloor } from '@/lib/acl';
import { canAccessMatter } from '@/lib/matter-access';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { notifyOwners, notifyActor } from '@/lib/notify';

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

  if (parentId !== null) {
    const parent = await db.folder.findUnique({ where: { id: parentId } });
    if (!parent || parent.deletedAt) return NextResponse.json({ error: 'Parent folder not found' }, { status: 404 });
    if (parent.matterId !== matterId) {
      return NextResponse.json({ error: 'A subfolder must live in the same matter as its parent folder.' }, { status: 400 });
    }
  }

  // FIND: same case-insensitive sibling rule the plain route enforces on
  // create — so ensure() never creates a sibling the plain route would have
  // refused, and the two routes always agree on what "duplicate" means.
  const siblings = await db.folder.findMany({
    // Never hand back a binned folder as an existing sibling: mirroring a drop
    // into a live destination must not resurrect a recycled path by id.
    where: { matterId, parentId, deletedAt: null },
    select: { id: true, name: true },
  });
  const existing = siblings.find((f) => f.name.toLowerCase() === name.toLowerCase());
  if (existing) {
    const folder = await db.folder.findUnique({ where: { id: existing.id } });
    return NextResponse.json({ folder, created: false });
  }

  const folder = await db.folder.create({ data: { name, matterId, parentId } });

  const where = parentId ? 'Subfolder created under a parent folder' : 'Folder created at matter root';
  await writeAudit(user.name, user.role, 'CREATED_FOLDER', folder.name, `${where} (drag-and-drop upload) in ${matter.reference} — ${matter.name}`);
  await notifyOwners(
    `${user.name} created the folder "${folder.name}" in ${matter.reference} — ${matter.client.name}.`,
    'FOLDER_CREATED',
    user.id
  );
  // Version 6.17 — the actor's own bell row ("You created …").
  await notifyActor(
    user.id,
    `You created the folder "${folder.name}" in ${matter.reference} — ${matter.client.name}.`,
    'FOLDER_CREATED'
  );

  return NextResponse.json({ folder, created: true }, { status: 201 });
}
