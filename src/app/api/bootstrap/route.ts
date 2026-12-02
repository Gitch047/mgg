// GET /api/bootstrap — one call that boots the whole app:
// users, clients (with nested matters and document stubs), latest 50 audit entries,
// the acting user resolved from the session cookie, the grants list for
// managers, this account's notifications, and (for owners) the pending
// deletion requests.
//
// GUEST FILTERING (Version 1 — extended for outside-brief invites): a GUEST
// sees only what has been shared with them. Their shares (ResourceGrant rows)
// are fetched, EXPIRED ROWS ARE dropped first, and the pure functions in
// src/lib/guest-access.ts filter the client > matter > folder > document
// payload to exactly the visible slice. Calendar-event grants surface only
// that date (plus the work-material documents attached to it); they never
// open the whole client or folder behind the date.
//
// STAFF SLICE (Version 6.2 → REWRITTEN in 6.17): the confidential mark is
// now MARKER-ONLY. While a document carries the mark, exactly two parties can
// see it: the person who marked it (confidentialById) and the ADMIN. Every
// other account — commenters, editors, managers, owners — is blind to it in
// every list, and existing shares are suspended until it is unmarked. Owners
// lost their blanket view on purpose: the admin is the oversight guarantee.
// Feeds (audit trail, bells) keep showing titles on purpose — the firm's
// record-keeping stays intact.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getUserFromRequest } from '@/lib/server-auth';
import { ADMIN, canApproveDeletions, canManageAccess, canSeeAllMatters, canSeeBilling, isGuest } from '@/lib/acl';
import { computeGuestVisibility, filterLiveGrants, matterIsVisible } from '@/lib/guest-access';
import { visibleMatterIdsForUser } from '@/lib/matter-access';
import { redactConfidentialAudit } from '@/lib/audit-redaction';
import type { GuestInvitationRow } from '@/lib/mmg-types';

export async function GET(request: Request) {
  const currentUser = await getUserFromRequest(request);
  const headerId = request.headers.get('x-mmg-user');

  // A stale session id (e.g. after a reseed) must surface as 401 so the client
  // re-syncs the account or returns to the login screen.
  if (headerId && !currentUser) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!currentUser) {
    return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });
  }

  const [users, clients, audit, departments] = await Promise.all([
    db.user.findMany({ orderBy: { createdAt: 'asc' } }),
    db.client.findMany({
      // Version 6.18 — a client card in the Recycle Bin leaves the wall:
      // one where-clause at the source, like its folders and documents.
      where: { deletedAt: null },
      orderBy: { name: 'asc' },
      include: {
        matters: {
          orderBy: { reference: 'asc' },
          include: {
            documents: {
              // Version 6.16 — the Recycle Bin hides its contents from every
              // list by never loading them: one where-clause at the source.
              where: { deletedAt: null },
              orderBy: { updatedAt: 'desc' },
              select: {
                id: true,
                title: true,
                isConfidential: true,
                // Version 6.17 — who holds the mark; decides visibility.
                confidentialById: true,
                // Version 6.28 — the marker's explicit AI opt-in.
                aiOptInById: true,
                aiOptInAt: true,
                templateKey: true,
                matterId: true,
                folderId: true,
                // Version 6.5 — the upload labels (a file document shows a
                // download card instead of an editor surface). fileData is
                // omitted deliberately: bootstrap stays small.
                fileName: true,
                fileType: true,
                fileSize: true,
                createdAt: true,
                updatedAt: true,
                // content omitted deliberately: bootstrap stays small
              },
            },
            // Folders come back FLAT (each row carries its parentId); the
            // browser builds the nested tree with buildFolderTree().
            folders: {
              where: { deletedAt: null },
              orderBy: { name: 'asc' },
              select: { id: true, name: true, matterId: true, parentId: true, createdAt: true },
            },
            // Version 6.40 — the UI shows who owns the matter and uses the id
            // to decide whether the calculator may be edited.
            responsibleUser: { select: { id: true, name: true } },
            createdBy: { select: { id: true, name: true } },
          },
        },
      },
    }),
    // v6.36 — the audit feed is a management record, not a guest payload.
    canSeeBilling(currentUser.role)
      ? db.auditEntry.findMany({ orderBy: { createdAt: 'desc' }, take: 50 })
      : Promise.resolve([]),
    db.department.findMany({ orderBy: [{ active: 'desc' }, { name: 'asc' }] }),
  ]);

  // Grants payload: managers/owners administer shares, so they get the full
  // list with grantee names and the new resource/permission/expiry fields.
  // Everyone else gets an empty array (the field is always present so the
  // client type never has to special-case it).
  const grantRows =
    canManageAccess(currentUser.role)
      ? await db.resourceGrant.findMany({
          orderBy: { createdAt: 'desc' },
          include: { user: { select: { name: true } } },
        })
      : [];

  const grants = grantRows.map((g) => ({
    id: g.id,
    userId: g.userId,
    userName: g.user.name,
    folderId: g.folderId,
    documentId: g.documentId,
    calendarEventId: g.calendarEventId,
    clientId: g.clientId,
    matterId: g.matterId,
    permission: g.permission,
    expiresAt: g.expiresAt?.toISOString() ?? null,
    invitedBy: g.invitedBy,
    grantedBy: g.grantedBy,
    createdAt: g.createdAt.toISOString(),
  }));

  // Notifications for the bell (Version 5) — every account has a bell.
  const [notifications, unread, deletionRequests] = await Promise.all([
    db.notification.findMany({ where: { userId: currentUser.id }, orderBy: { createdAt: 'desc' }, take: 30 }),
    db.notification.count({ where: { userId: currentUser.id, read: false } }),
    canApproveDeletions(currentUser.role)
      ? db.deletionRequest.findMany({ where: { status: 'PENDING' }, orderBy: { createdAt: 'desc' } })
      : Promise.resolve([]),
  ]);

  const safeUsers = users.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    isClient: u.isClient,
    hasPassword: Boolean(u.passwordHash),
    createdAt: u.createdAt,
  }));

  // Guest slice: expiry first, then the three share rules, then prune the tree
  // to what the guest may see. Dates are serialized first so the pure functions
  // receive the same JSON shapes the browser will see.
  let visibleClients = clients;
  let guestCalendarEvents: unknown[] | null = null;
  let guestInvitations: GuestInvitationRow[] | null = null;
  if (isGuest(currentUser.role)) {
    const now = new Date();
    const storedGrants = await db.resourceGrant.findMany({
      where: {
        userId: currentUser.id,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    });
    // The database filter above is the fast path; the pure filter is the
    // defence-in-depth layer a bad or clock-skewed row cannot slip past.
    const myGrants = filterLiveGrants(storedGrants, now);
    const eventIds = [...new Set(
      myGrants
        .map((g) => g.calendarEventId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
    )];

    const grantedEvents = eventIds.length > 0
      ? await db.calendarEvent.findMany({
          where: { id: { in: eventIds }, deletedAt: null },
          orderBy: { date: 'asc' },
          include: {
            client: { select: { id: true, name: true } },
            folder: {
              select: {
                id: true,
                name: true,
                matter: {
                  select: { id: true, reference: true, name: true, client: { select: { id: true, name: true } } },
                },
              },
            },
            document: {
              select: {
                id: true,
                title: true,
                isConfidential: true,
                matter: {
                  select: { id: true, reference: true, name: true, client: { select: { id: true, name: true } } },
                },
              },
            },
          },
        })
      : [];

    // The guest's own invitation list. Labels are rebuilt from the client data
    // already loaded above — never from a confidential document's title.
    const findMatter = (matterId: string) => {
      for (const client of clients) {
        const matter = client.matters.find((m) => m.id === matterId);
        if (matter) return { client, matter };
      }
      return null;
    };
    const findFolder = (folderId: string) => {
      for (const client of clients) {
        for (const matter of client.matters) {
          const folder = matter.folders.find((f) => f.id === folderId);
          if (folder) return { client, matter, folder };
        }
      }
      return null;
    };
    const findDocument = (documentId: string) => {
      for (const client of clients) {
        for (const matter of client.matters) {
          const document = matter.documents.find((d) => d.id === documentId);
          if (document) return { client, matter, document };
        }
      }
      return null;
    };
    guestInvitations = myGrants.map((grant) => {
      let resourceType = 'FOLDER';
      let resourceLabel = 'a folder';
      if (grant.calendarEventId) {
        resourceType = 'CALENDAR_EVENT';
        const event = grantedEvents.find((e) => e.id === grant.calendarEventId);
        const context = event?.client?.name ?? event?.folder?.matter.client.name ?? 'the calendar';
        resourceLabel = event ? `${context} · ${event.title}` : 'a calendar date';
      } else if (grant.clientId) {
        resourceType = 'CLIENT';
        resourceLabel = clients.find((c) => c.id === grant.clientId)?.name ?? 'a client folder';
      } else if (grant.matterId) {
        resourceType = 'MATTER';
        const found = findMatter(grant.matterId);
        resourceLabel = found
          ? `${found.client.name} · ${found.matter.reference} (${found.matter.name})`
          : 'a matter';
      } else if (grant.folderId) {
        resourceType = 'FOLDER';
        const found = findFolder(grant.folderId);
        resourceLabel = found
          ? `${found.client.name} · ${found.matter.reference} · ${found.folder.name}`
          : 'a folder';
      } else if (grant.documentId) {
        resourceType = 'DOCUMENT';
        const found = findDocument(grant.documentId);
        // A marked document is never named to a guest, even if the share was
        // created before the mark went on.
        if (!found) resourceLabel = 'a document';
        else if (found.document.isConfidential) resourceLabel = 'a confidential document';
        else resourceLabel = found.document.title;
      }
      return {
        id: grant.id,
        resourceType,
        resourceLabel,
        permission: grant.permission,
        expiresAt: grant.expiresAt?.toISOString() ?? null,
        invitedBy: grant.invitedBy,
        grantedBy: grant.grantedBy,
        createdAt: grant.createdAt.toISOString(),
      };
    });

    // A calendar-date grant opens that date and the material filed for the
    // brief. Those documents ride as ordinary document grants so the same
    // confidential guard (and expiry) applies to them.
    const expiryFor = (calendarEventId: string) =>
      myGrants.find((g) => g.calendarEventId === calendarEventId)?.expiresAt ?? null;
    const briefGrants: Array<{ documentId?: string; folderId?: string; expiresAt: Date | null; permission: string }> = [];
    for (const event of grantedEvents) {
      if (event.document?.id) {
        briefGrants.push({ documentId: event.document.id, expiresAt: expiryFor(event.id), permission: 'VIEW' });
      }
    }
    if (eventIds.length > 0) {
      const materials = await db.workMaterial.findMany({
        where: { calendarEventId: { in: eventIds } },
        select: { calendarEventId: true, documentId: true, folderId: true },
      });
      for (const material of materials) {
        const expiresAt = expiryFor(material.calendarEventId);
        if (material.folderId) {
          briefGrants.push({ folderId: material.folderId, expiresAt, permission: 'ADD_MATERIAL' });
        } else if (material.documentId) {
          briefGrants.push({ documentId: material.documentId, expiresAt, permission: 'ADD_MATERIAL' });
        }
      }
    }

    guestCalendarEvents = grantedEvents.map((event) => ({
      id: event.id,
      title: event.title,
      date: event.date.toISOString(),
      notes: event.notes,
      createdBy: event.createdBy,
      kind: event.kind,
      allDay: event.allDay,
      startTime: event.startTime,
      status: event.status,
      client: event.client ? { id: event.client.id, name: event.client.name } : null,
      folder: event.folder
        ? {
            id: event.folder.id,
            name: event.folder.name,
            matter: {
              id: event.folder.matter.id,
              reference: event.folder.matter.reference,
              name: event.folder.matter.name,
              client: { id: event.folder.matter.client.id, name: event.folder.matter.client.name },
            },
          }
        : null,
      // A marked document never appears in a guest payload — not even its
      // id — even when the calendar date itself was shared.
      document: event.document && !event.document.isConfidential
        ? {
            id: event.document.id,
            title: event.document.title,
            matter: {
              id: event.document.matter.id,
              reference: event.document.matter.reference,
              name: event.document.matter.name,
              client: { id: event.document.matter.client.id, name: event.document.matter.client.name },
            },
          }
        : null,
    }));

    // Version 6.17 — a marked document is NEVER guest-visible, not even via a
    // direct document grant: remove it from the universe before the share
    // rules run (a dangling grant is then skipped safely downstream).
    const flatFolders = clients
      .flatMap((c) => c.matters.flatMap((m) => m.folders.map((f) => ({ ...f, clientId: c.id, createdAt: f.createdAt.toISOString() }))));
    const flatDocs = clients
      .flatMap((c) => c.matters.flatMap((m) => m.documents.filter((d) => !d.isConfidential).map((d) => ({ ...d, clientId: c.id }))))
      .map((d) => ({ ...d, createdAt: d.createdAt.toISOString(), updatedAt: d.updatedAt.toISOString() }));
    const visibility = computeGuestVisibility([...myGrants, ...briefGrants], flatFolders, flatDocs, now);

    visibleClients = clients
      .map((client) => {
        const matters = client.matters
          .filter((matter) => matterIsVisible({ ...matter, clientId: client.id }, visibility))
          .map((matter) => ({
            ...matter,
            folders: matter.folders.filter((f) => visibility.visibleFolderIds.has(f.id)),
            documents: matter.documents.filter((d) => visibility.visibleDocIds.has(d.id) && !d.isConfidential),
          }));
        return { ...client, matters };
      })
      // A client grant shows the client card even before it holds any files.
      .filter((client) => client.matters.length > 0 || visibility.visibleClientIds.has(client.id));
  } else if (!canSeeAllMatters(currentUser.role)) {
    // Version 6.40 — below MANAGER the drive is matter-scoped. A user sees
    // matters they are responsible for or that a live grant reaches. The
    // confidential mark stays a separate, stricter wall inside those matters.
    const visibleMatterIds = await visibleMatterIdsForUser(currentUser);
    visibleClients = clients
      .map((client) => ({
        ...client,
        matters: client.matters
          .filter((matter) => visibleMatterIds?.has(matter.id) ?? false)
          .map((matter) => ({
            ...matter,
            documents: matter.documents.filter((d) => !d.isConfidential || d.confidentialById === currentUser.id),
          })),
      }))
      .filter((client) => client.matters.length > 0);
  }
  // The ADMIN: the whole drive, every marked document included.
  // Everyone else — including management and the marker's fellow owners —
  // gets the same marker-only wall in the bootstrap feed. The person who
  // marked a document still sees it; nobody else can read its title here.
  if (currentUser.role !== ADMIN) {
    visibleClients = visibleClients.map((client) => ({
      ...client,
      matters: client.matters.map((matter) => ({
        ...matter,
        documents: matter.documents.filter(
          (document) => !document.isConfidential || document.confidentialById === currentUser.id
        ),
      })),
    }));
  }

  // Even management must not read a marked document's title out of the feed.
  const safeAudit = await redactConfidentialAudit(audit, currentUser);

  return NextResponse.json({
    users: safeUsers,
    clients: visibleClients,
    audit: safeAudit,
    departments: departments.map((department) => ({
      id: department.id,
      name: department.name,
      active: department.active,
      createdAt: department.createdAt.toISOString(),
    })),
    currentUser: safeUsers.find((u) => u.id === currentUser.id) ?? null,
    grants,
    notifications,
    unread,
    deletionRequests,
    // Guests have no personal calendar; they see only the date and invitations
    // they were given. Staff (and the admin) get neither of these fields.
    ...(isGuest(currentUser.role)
      ? {
          calendarEvents: guestCalendarEvents ?? [],
          guestInvitations: guestInvitations ?? [],
        }
      : {}),
  });
}
