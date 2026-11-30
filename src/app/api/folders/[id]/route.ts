// DELETE /api/folders/[id] — recycle a folder into the RECYCLE BIN.
// Gate: canDeleteDocument(user.role) — MANAGER (4) or OWNER (5). Editors can
// create folders all day but can never delete one (unchanged since Day 2b).
// Version 6.16 — THE LAW CHANGE: a folder no longer needs to be empty, and a
// manager no longer needs an owner's blessing. The Recycle Bin made deletion
// reversible, so the old empty-folder guard (409) and the Version 6.5
// approval round-trip both retire: delete means MOVE TO THE BIN, held for 30
// days, restorable by any manager or owner. The folder's whole subtree —
// every subfolder and every document filed inside — travels with it, stamped
// with the same batch id so the bin can put it all back as one piece.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canDeleteDocument, canManageAccess } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { collectSubtree, stampRows, RETENTION_DAYS } from '@/lib/recycle';

// PATCH /api/folders/[id] — rename a folder. Managers, Owners and Admin only.
// The id never changes, so documents, dates, grants and audit history stay put.
export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canManageAccess(user.role)) {
    return NextResponse.json(
      { error: `Renaming a folder requires manager access. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const folder = await db.folder.findUnique({
    where: { id },
    include: { matter: { select: { reference: true, name: true } } },
  });
  if (!folder) return NextResponse.json({ error: 'Folder not found' }, { status: 404 });
  if (folder.deletedAt) {
    return NextResponse.json({ error: `"${folder.name}" is in the Recycle Bin. Restore it first.` }, { status: 409 });
  }

  const body = await request.json().catch(() => null);
  const name = typeof body?.name === 'string' && body.name.trim().length > 0 ? body.name.trim() : null;
  if (!name) return NextResponse.json({ error: 'Folder name is required.' }, { status: 400 });
  if (name === folder.name) return NextResponse.json({ folder });

  const siblings = await db.folder.findMany({
    where: { matterId: folder.matterId, parentId: folder.parentId, deletedAt: null, id: { not: id } },
    select: { name: true },
  });
  if (siblings.some((candidate) => candidate.name.toLowerCase() === name.toLowerCase())) {
    return NextResponse.json({ error: `A folder named "${name}" already exists here.` }, { status: 409 });
  }

  const updated = await db.folder.update({ where: { id }, data: { name } });
  await writeAudit(
    user.name,
    user.role,
    'RENAMED',
    name,
    `Renamed folder from "${folder.name}" to "${name}" in ${folder.matter.reference} — ${folder.matter.name}`
  );

  return NextResponse.json({ folder: updated });
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  if (!canDeleteDocument(user.role)) {
    return NextResponse.json({ error: 'Only managers and owners can delete folders.' }, { status: 403 });
  }

  const folder = await db.folder.findUnique({
    where: { id },
    include: { matter: { select: { reference: true, name: true } } },
  });
  if (!folder) return NextResponse.json({ error: 'Folder not found' }, { status: 404 });
  if (folder.deletedAt) {
    return NextResponse.json({ error: `"${folder.name}" is already in the Recycle Bin.` }, { status: 409 });
  }

  // The whole subtree travels: subfolders and everything filed inside them.
  const { folderIds } = await collectSubtree(db, folder.id);
  const docIds = (
    await db.document.findMany({
      where: { folderId: { in: folderIds }, deletedAt: null },
      select: { id: true },
    })
  ).map((d) => d.id);

  const deletedAt = new Date();
  const batch = await db.recycleBatch.create({
    data: {
      kind: 'FOLDER',
      label: folder.name,
      context: `${folder.matter.reference} — ${folder.matter.name}`,
      deletedByName: user.name,
      deletedAt,
      folderCount: folderIds.length,
      docCount: docIds.length,
    },
  });
  await db.$transaction(async (tx) => {
    await stampRows(tx, { batchId: batch.id, deletedBy: user.name, deletedAt, folderIds, docIds });
  });

  await writeAudit(
    user.name,
    user.role,
    'RECYCLED_FOLDER',
    folder.name,
    `Moved to the Recycle Bin (${folderIds.length} folder${folderIds.length === 1 ? '' : 's'}, ${docIds.length} document${docIds.length === 1 ? '' : 's'} inside) — restorable for ${RETENTION_DAYS} days`
  );
  return NextResponse.json({
    ok: true,
    message: `"${folder.name}" moved to the Recycle Bin — restorable for ${RETENTION_DAYS} days.`,
  });
}
