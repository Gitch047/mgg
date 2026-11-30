// GET /api/documents/[id]/people — WHO can open this document, and HOW.
// Version 6.10: the editor's People tab used to show the whole firm directory
// (every user account). At a hundred users and up that is neither useful nor
// prudent inside a single document, so the tab now asks THIS endpoint for the
// document's actual audience — a handful of rows, never the directory.
//
// Gate (mirrors GET /api/documents/[id] exactly — if you can open the
// document, you may see who else can):
//   VERSION 6.17 — the marker-only wall comes first: a confidential document
//   and its audience are visible to the person who marked it and the ADMIN
//   only; everyone else gets 404.
//   MANAGER and above: always (normal documents).
//   GUESTS: need a share — a direct document share, or a folder share that
//   reaches this document (normal documents only).
//   STAFF below manager: read every NORMAL document by role (the V6.10 fix).
//
// Each row says HOW the person got in:
//   role            — their access level alone opens every document like this
//                     one (staff floor: COMMENTER+ on a normal document;
//                     on a MARKED document only the admin holds the door by
//                     role, plus the marker — listed alongside);
//   document-share  — a ResourceGrant points at THIS document. While the
//                     mark is on these shares are SUSPENDED (nobody but the
//                     marker/admin gets in); they reactivate on unmark —
//                     that is why they keep being listed;
//   folder-share    — a ResourceGrant on a folder that reaches this document
//                     (normal documents only, by the confidential rule).
// grantId rides along on share rows so a manager/owner can revoke exactly
// that share; grantedByName records who authorized it.
//
// Read-only and quiet: like the bootstrap, listing the audience is not an
// event worth an audit row (sharing and revoking ARE audited, on the
// grants routes).
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { MANAGER, ADMIN } from '@/lib/acl';
import { getUserFromRequest } from '@/lib/server-auth';
import { canAccessDocumentMatter } from '@/lib/matter-access';

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  const doc = await db.document.findUnique({
    where: { id },
    select: {
      id: true,
      folderId: true,
      matterId: true,
      isConfidential: true,
      confidentialById: true,
      deletedAt: true,
      matter: { select: { clientId: true } },
    },
  });
  if (!doc) return NextResponse.json({ error: 'Document not found' }, { status: 404 });
  if (doc.deletedAt) return NextResponse.json({ error: 'Document not found' }, { status: 404 });

  // Version 6.17 — the marker-only wall, first, for every role.
  if (doc.isConfidential && doc.confidentialById !== user.id && user.role !== ADMIN) {
    return NextResponse.json({ error: 'Document not found' }, { status: 404 });
  }

  // The folder chain from the document's folder up to the matter root — a
  // grant on ANY of these folders reaches this document. Empty when the
  // document sits at the matter root.
  const folderChain: string[] = [];
  if (doc.folderId) {
    let cursorId: string | null = doc.folderId;
    while (cursorId) {
      folderChain.push(cursorId);
      const row = await db.folder.findUnique({ where: { id: cursorId }, select: { parentId: true } });
      cursorId = row?.parentId ?? null;
    }
  }

  if (user.role < MANAGER) {
    // Same door the document GET opens. This also honours matter/client grants
    // and expiry, which the old direct-only walk did not.
    if (!(await canAccessDocumentMatter(user, { matterId: doc.matterId }))) {
      return NextResponse.json(
        { error: 'This matter has not been shared with you yet. Ask a manager to add you to the matter.' },
        { status: 403 }
      );
    }
  }

  // Every share that touches this document: direct ones (documentId match)
  // always; folder ones only on a NORMAL document (confidential never rides
  // a folder share). Direct wins over folder when a person holds both.
  const relevantGrants = await db.resourceGrant.findMany({
    where: doc.isConfidential
      ? { documentId: doc.id }
      : {
          OR: [
            { documentId: doc.id },
            { folderId: { in: folderChain } },
            { matterId: doc.matterId },
            { clientId: doc.matter.clientId },
          ],
        },
    select: { id: true, userId: true, documentId: true, folderId: true, matterId: true, clientId: true, grantedBy: true },
  });

  // The staff floor: the role that sees this document WITHOUT any share.
  // COMMENTER and above see every normal document. A MARKED document: only
  // the admin holds the door by role; the marker sits beside them (listed
  // below via the marker seat), and the suspended shares ride the list so
  // they reactivate visibly on unmark.
  const staffFloor = doc.isConfidential ? ADMIN : MANAGER;

  const granteeIds = [...new Set(relevantGrants.map((g) => g.userId))];
  const people = await db.user.findMany({
    where: {
      OR: [
        { role: { gte: staffFloor } },
        ...(doc.isConfidential && doc.confidentialById ? [{ id: doc.confidentialById }] : []),
        { id: { in: granteeIds } },
      ],
    },
    select: { id: true, name: true, email: true, role: true, isClient: true },
    orderBy: [{ role: 'desc' }, { name: 'asc' }],
  });

  // Index the grants per person: direct grant first, then folder grant.
  const directByUser = new Map(relevantGrants.filter((g) => g.documentId === doc.id).map((g) => [g.userId, g]));
  const folderByUser = new Map(relevantGrants.filter((g) => g.folderId !== null).map((g) => [g.userId, g]));
  const matterByUser = new Map(relevantGrants.filter((g) => g.matterId === doc.matterId).map((g) => [g.userId, g]));
  const clientByUser = new Map(relevantGrants.filter((g) => g.clientId === doc.matter.clientId).map((g) => [g.userId, g]));

  const rows = people.map((p) => {
    const direct = directByUser.get(p.id);
    const viaFolder = folderByUser.get(p.id);
    const viaMatter = matterByUser.get(p.id);
    const viaClient = clientByUser.get(p.id);
    // A person above the staff floor holds their seat by ROLE even if a
    // redundant share exists — the badge must tell the true story. On a
    // marked document the marker also holds the door (next to the admin).
    const holdsByRole = p.role >= staffFloor || (doc.isConfidential && p.id === doc.confidentialById);
    const grant = direct ?? viaFolder ?? viaMatter ?? viaClient;
    const how = holdsByRole
      ? ('role' as const)
      : direct
        ? ('document-share' as const)
        : viaFolder
          ? ('folder-share' as const)
          : viaMatter
            ? ('matter-share' as const)
            : viaClient
              ? ('client-share' as const)
              : ('role' as const);
    return {
      id: p.id,
      name: p.name,
      email: p.email,
      role: p.role,
      isClient: p.isClient,
      how,
      grantId: !holdsByRole && grant ? grant.id : null,
      grantedByName: !holdsByRole && grant ? grant.grantedBy : null,
    };
  });

  return NextResponse.json({ people: rows, isConfidential: doc.isConfidential });
}
