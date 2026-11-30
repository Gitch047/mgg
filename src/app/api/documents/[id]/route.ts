// /api/documents/[id] — read, update, move, delete a single document.
// Gate summary (Version 6.17):
//   THE MARKER-ONLY WALL comes first for every role: a confidential document
//   is visible to the person who marked it (confidentialById) and the ADMIN —
//   nobody else, managers and owners included. For anyone else every verb
//   answers 404, exactly as the drive lists do. Existing shares stay in the
//   table but open nothing while the mark is on; unmarking releases them.
//   GET    -> past the wall: managers and above always; guests need a share
//             (direct or folder-reached); staff below manager read every
//             NORMAL document by role (the Version 6.10 fix stands).
//   PATCH  -> normal docs: editors and above (canEditFloor). MARKED docs: the
//             marker and the admin only. PATCH moves the document too (send
//             folderId; null = matter root) — moving counts as editing.
//             PATCH owns the confidential TOGGLE:
//               mark ON  -> canToggleConfidential (managers, owners, admin);
//                           the marker becomes confidentialById.
//               mark OFF -> the marker or the admin (nobody else can even
//                           see the document). Audited as
//                           MARKED_CONFIDENTIAL / UNMARKED_CONFIDENTIAL.
//             Version 6.6 — convertedFromUpload (unchanged); Version 6.7 —
//             500 KB content ceiling (unchanged).
//   DELETE -> canDeleteDocument (managers, owners, admin) + the wall above.
//             Version 6.16 — delete means MOVE TO THE BIN (soft delete,
//             restorable for 30 days). Editors and below stay at 403.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canEditFloor, canDeleteDocument, canToggleConfidential, canUnmarkConfidential, ADMIN, MANAGER } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { stampRows, RETENTION_DAYS } from '@/lib/recycle';
import { canAccessDocumentMatter } from '@/lib/matter-access';

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  // Note the order for guests: the row is fetched BEFORE the share check,
  // because the check itself needs the document's folder chain. (A hardened
  // production system would weigh the 404-vs-403 existence leak here; that
  // trade-off is a lesson for later.)
  const doc = await db.document.findUnique({
    where: { id },
    include: { matter: { include: { client: true } } },
  });
  if (!doc) return NextResponse.json({ error: 'Document not found' }, { status: 404 });
  // Version 6.16 — a recycled document is invisible everywhere, the editor
  // included: opening it by an old link answers 404, exactly as if it were
  // gone. Restore it from the bin first.
  if (doc.deletedAt) return NextResponse.json({ error: 'Document not found' }, { status: 404 });

  // Version 6.17 — THE MARKER-ONLY WALL, ahead of every other rule, for every
  // role. While the mark is on, the marker and the admin are the only eyes;
  // everyone else — even an owner — gets the same 404 the lists give them.
  if (doc.isConfidential && doc.confidentialById !== user.id && user.role !== ADMIN) {
    return NextResponse.json({ error: 'Document not found' }, { status: 404 });
  }

  if (user.role < MANAGER) {
    // Version 6.40 — one matter-access door for staff and guests. It honours
    // responsible-advocate access, live matter/client/folder/document grants
    // and expiry. A lower-role user no longer opens every normal document by
    // role alone.
    if (!(await canAccessDocumentMatter(user, { matterId: doc.matter.id }))) {
      return NextResponse.json(
        { error: 'This matter has not been shared with you yet. Ask a manager to add you to the matter.' },
        { status: 403 }
      );
    }
  }

  // v6.36 — GET must stay read-only. Writing a VIEWED row here let any
  // cross-site <img>/navigation bloat the audit table while the victim was
  // signed in. Document opens are no longer audited; every real change still
  // writes its own row.
  return NextResponse.json({ document: doc });
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  const existing = await db.document.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: 'Document not found' }, { status: 404 });
  // A binned document is invisible to every editor too — GET and DELETE already
  // answer 404; PATCH must not be the one door left open.
  if (existing.deletedAt) return NextResponse.json({ error: 'Document not found' }, { status: 404 });

  // Version 6.17 — the wall first: a marked document is edited only by its
  // marker and the admin (an owner who is neither gets the lists' 404 too).
  // Matter access is checked below so a hidden document cannot be probed
  // through a different error message.
  if (existing.isConfidential && existing.confidentialById !== user.id && user.role !== ADMIN) {
    return NextResponse.json({ error: 'Document not found' }, { status: 404 });
  }
  if (user.role < MANAGER && !(await canAccessDocumentMatter(user, { matterId: existing.matterId }))) {
    return NextResponse.json({ error: 'This matter has not been shared with you yet.' }, { status: 403 });
  }

  // Editing: normal docs need the EDITOR floor. A marked doc that survived the
  // wall is by definition the marker's or the admin's — the marker is a
  // manager or owner by the marking rule, so the floor check is enough here.
  if (!canEditFloor(user.role)) {
    const message = `You don't have access to edit documents yet. Your access level is ${humanRole(user.role)}.`;
    return NextResponse.json({ error: message }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const nextTitle = typeof body?.title === 'string' && body.title.trim().length > 0 ? body.title.trim() : null;
  const nextContent = typeof body?.content === 'string' ? body.content : null;

  // Version 6.7 — the same 500 KB ceiling the creation route enforces also
  // guards the EDIT path. Without it an autosave (or a pasted picture-heavy
  // edit) could quietly grow a document far past the cap the "New document"
  // dialog promises, and every later save would keep carrying it.
  if (nextContent !== null && nextContent.length > 500_000) {
    return NextResponse.json({ error: 'That document is too large to save (the limit is 500 KB of text).' }, { status: 413 });
  }

  // CONFIDENTIAL toggle (rewritten in Version 6.17): only sent when the key
  // 'isConfidential' is present in the body.
  //   mark ON  -> canToggleConfidential (managers, owners, admin): the person
  //               marking becomes confidentialById — the single key that opens
  //               the document from then on.
  //   mark OFF -> the marker or the admin. Another manager cannot unmark what
  //               they cannot see.
  const toggleRequested = body !== null && typeof body === 'object' && 'isConfidential' in body;
  const nextConfidential = toggleRequested ? body.isConfidential === true : undefined;
  if (toggleRequested) {
    if (nextConfidential && !canToggleConfidential(user.role)) {
      return NextResponse.json(
        { error: 'Only managers and owners can change the confidential mark.' },
        { status: 403 }
      );
    }
    if (!nextConfidential && existing.isConfidential && !canUnmarkConfidential(user.role, user.id, existing)) {
      return NextResponse.json(
        { error: 'Only the person who marked this document confidential — or an administrator — can remove the mark.' },
        { status: 403 }
      );
    }
  }

  // Move handling: 'folderId' absent from the body = no move at all (undefined).
  // folderId: "<id>" = file into that folder. folderId: null = back to the
  // matter root. The three-way shape is why we check with 'in' first.
  const moveRequested = body !== null && typeof body === 'object' && 'folderId' in body;
  const nextFolderId = moveRequested
    ? typeof body.folderId === 'string' && body.folderId.length > 0
      ? body.folderId
      : null
    : undefined;

  // Version 6.6 — the Edit-as-document conversion flag. It may only ride
  // along with a content change, and only a real uploaded file can convert:
  // the original bytes stay in the row untouched, so the audit can honestly
  // say the file is preserved.
  const convertRequested = body !== null && typeof body === 'object' && body.convertedFromUpload === true;
  if (convertRequested && !existing.fileName) {
    return NextResponse.json({ error: 'Only uploaded files can be converted into editable documents.' }, { status: 400 });
  }
  if (convertRequested && nextContent === null) {
    return NextResponse.json({ error: 'A conversion must include the converted content.' }, { status: 400 });
  }

  if (nextTitle === null && nextContent === null && !moveRequested && !toggleRequested) {
    return NextResponse.json({ error: 'Nothing to update: provide title, content, folderId and/or isConfidential' }, { status: 400 });
  }

  // Validate the move target before touching the row.
  let moveTargetName: string | null = null;
  if (moveRequested && nextFolderId !== null) {
    const target = await db.folder.findUnique({ where: { id: nextFolderId } });
    if (!target) return NextResponse.json({ error: 'Target folder not found' }, { status: 404 });
    if (target.matterId !== existing.matterId) {
      return NextResponse.json({ error: 'A document can only move to a folder inside its own matter.' }, { status: 400 });
    }
    moveTargetName = target.name;
  }

  const updated = await db.document.update({
    where: { id },
    data: {
      ...(nextTitle !== null ? { title: nextTitle } : {}),
      ...(nextContent !== null ? { content: nextContent } : {}),
      ...(moveRequested ? { folderId: nextFolderId } : {}),
      ...(toggleRequested
        ? nextConfidential
          ? {
              isConfidential: true,
              confidentialById: user.id,
              // A fresh mark needs fresh consent before AI may see it.
              aiOptInById: null,
              aiOptInAt: null,
            }
          : { isConfidential: false, confidentialById: null, aiOptInById: null, aiOptInAt: null }
        : {}),
    },
    include: { matter: { include: { client: true } } },
  });

  if (toggleRequested && updated.isConfidential !== existing.isConfidential) {
    await writeAudit(
      user.name,
      user.role,
      updated.isConfidential ? 'MARKED_CONFIDENTIAL' : 'UNMARKED_CONFIDENTIAL',
      updated.title,
      updated.isConfidential
        ? 'Marked confidential — visible ONLY to the person who marked it and the administrator, until it is unmarked'
        : 'Confidential mark removed — normal access rules apply'
    );
  }
  if (nextTitle !== null && nextTitle !== existing.title) {
    await writeAudit(user.name, user.role, 'RENAMED', updated.title, `Renamed from "${existing.title}" to "${updated.title}"`);
  }
  if (convertRequested) {
    await writeAudit(
      user.name,
      user.role,
      'CONVERTED_TO_DOCUMENT',
      updated.title,
      `Uploaded file "${existing.fileName ?? ''}" converted to an editable document — the original file is preserved and stays downloadable`
    );
  } else if (nextContent !== null) {
    await writeAudit(user.name, user.role, 'UPDATED', updated.title);
  }
  if (moveRequested && nextFolderId !== existing.folderId) {
    const destination = moveTargetName ? `Moved to folder "${moveTargetName}"` : 'Moved to matter root';
    await writeAudit(user.name, user.role, 'MOVED', updated.title, destination);
  }

  return NextResponse.json({ document: updated });
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  if (!canDeleteDocument(user.role)) {
    return NextResponse.json({ error: 'Only managers and owners can delete documents.' }, { status: 403 });
  }

  const existing = await db.document.findUnique({
    where: { id },
    include: { matter: { select: { reference: true, name: true } } },
  });
  if (!existing) return NextResponse.json({ error: 'Document not found' }, { status: 404 });
  if (existing.deletedAt) {
    return NextResponse.json({ error: `"${existing.title}" is already in the Recycle Bin.` }, { status: 409 });
  }

  // Version 6.17 — the marker-only wall applies to deleting too: a marked
  // document can only be binned by its marker or the admin.
  if (existing.isConfidential && existing.confidentialById !== user.id && user.role !== ADMIN) {
    return NextResponse.json({ error: 'Document not found' }, { status: 404 });
  }
  if (user.role < MANAGER && !(await canAccessDocumentMatter(user, { matterId: existing.matterId }))) {
    return NextResponse.json({ error: 'This matter has not been shared with you yet.' }, { status: 403 });
  }

  // Version 6.16 — the Recycle Bin retired the Version 6.5 approval detour:
  // manager and owner alike move the document to the bin, restorable for 30
  // days. Its shares and calendar dates ride along and come back on restore.
  const deletedAt = new Date();
  const batch = await db.recycleBatch.create({
    data: {
      kind: 'DOCUMENT',
      label: existing.title,
      context: `${existing.matter.reference} — ${existing.matter.name}`,
      deletedByName: user.name,
      deletedAt,
      folderCount: 0,
      docCount: 1,
    },
  });
  await db.$transaction(async (tx) => {
    await stampRows(tx, { batchId: batch.id, deletedBy: user.name, deletedAt, folderIds: [], docIds: [existing.id] });
  });

  await writeAudit(user.name, user.role, 'RECYCLED_DOCUMENT', existing.title, `Moved to the Recycle Bin (${existing.matter.reference}) — restorable for ${RETENTION_DAYS} days`);
  return NextResponse.json({
    ok: true,
    message: `"${existing.title}" moved to the Recycle Bin — restorable for ${RETENTION_DAYS} days.`,
  });
}
