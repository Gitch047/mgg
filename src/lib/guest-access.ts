// Guest visibility — the pure heart of the GUEST access model.
//
// The question this module answers, in one sentence: given the shares a guest
// holds, WHICH clients, matters, folders, documents and calendar dates may
// they see?
//
// It is a PURE module: every function takes data in and returns new data out —
// no database, no fetch, no printing. That is the return-only rule from your
// six-line checklist, and it is what lets the SAME rules run on the server
// (bootstrap and the calendar feed) and be tested with plain arrays.
//
// THE RULES (each maps to one section below):
//   1. A live document grant opens exactly that document — UNLESS the document
//      is confidential: since Version 6.17 a marked document is visible to its
//      marker and the admin only, so no share of any shape reaches it.
//   2. A folder grant opens that folder AND its whole subtree — every
//      subfolder, every normal document inside. Confidential documents are the
//      exception: they never ride along with a folder share.
//   3. A matter or client grant opens the files inside that matter or client
//      (normal documents only). Outside-brief invites use these two shapes as
//      well as the older folder/document ones.
//   4. A calendar-event grant opens THAT date only. It never opens the whole
//      folder or client the date hangs on; work-material documents attached
//      to the date are passed to this module as ordinary document grants by
//      the caller (bootstrap), so the brief still has its material.
//   5. Ancestors of anything visible become "containers" — the sidebar must
//      be able to draw the PATH down to what was shared.
//   6. An expired grant is no grant at all. filterLiveGrants is the one door;
//      computeGuestVisibility runs it again so a stale row can never open a
//      file even if a caller forgets to filter first.

// The minimal share shape this module needs — the Prisma rows satisfy it.
// New resource fields are optional so callers that only know folders and
// documents keep compiling unchanged.
export interface GuestGrant {
  folderId?: string | null;
  documentId?: string | null;
  calendarEventId?: string | null;
  clientId?: string | null;
  matterId?: string | null;
  permission?: string | null;
  expiresAt?: Date | string | null;
}

// The minimal document shape this module needs — DocStub satisfies it.
interface GuestDoc {
  id: string;
  folderId: string | null;
  isConfidential: boolean;
  matterId?: string | null;
  clientId?: string | null;
}

interface GuestFolder {
  id: string;
  matterId: string;
  parentId: string | null;
  clientId?: string | null;
}

export interface GuestVisibility {
  // Folders the guest may open: granted folders, their subtree, and the
  // container ancestors that make the path renderable.
  visibleFolderIds: Set<string>;
  // Documents the guest may open: direct grants + normal docs inside a
  // granted folder/matter/client. Confidential docs ONLY via marker/admin —
  // never via a share.
  visibleDocIds: Set<string>;
  // Direct grants on the new resource types. A client/matter grant also opens
  // the files inside; a calendar-event grant opens only that date.
  visibleClientIds: Set<string>;
  visibleMatterIds: Set<string>;
  visibleCalendarEventIds: Set<string>;
}

export const RESOURCE_TYPES = ['CALENDAR_EVENT', 'CLIENT', 'MATTER', 'FOLDER', 'DOCUMENT'] as const;
export type InviteResourceType = (typeof RESOURCE_TYPES)[number];

export const GRANT_PERMISSIONS = ['VIEW', 'COMMENT', 'ADD_MATERIAL', 'EDIT_FEES'] as const;
export type GrantPermission = (typeof GRANT_PERMISSIONS)[number];

export function isInviteResourceType(value: unknown): value is InviteResourceType {
  return typeof value === 'string' && (RESOURCE_TYPES as readonly string[]).includes(value);
}

export function isGrantPermission(value: unknown): value is GrantPermission {
  return typeof value === 'string' && (GRANT_PERMISSIONS as readonly string[]).includes(value);
}

// The API accepts a plain YYYY-MM-DD from the invite form. Treat it as the end
// of that day in Nairobi (UTC+3) so access does not expire at breakfast time.
// A full ISO timestamp is taken as-is. Invalid input throws; the route turns
// that into a plain 400 instead of silently writing a never-expiring grant.
export function parseGrantExpiry(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw new Error('Enter a valid expiry date.');
  const raw = value.trim();
  if (!raw) return null;
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? new Date(`${raw}T23:59:59.999+03:00`)
    : new Date(raw);
  if (Number.isNaN(parsed.getTime())) throw new Error('Enter a valid expiry date.');
  return parsed;
}

// One shared expiry test for bootstrap, the invite routes and the calendar
// feed. A missing expiry means "until revoked"; an invalid one is treated as
// expired (fail closed).
export function isGrantLive(grant: GuestGrant, now: Date = new Date()): boolean {
  if (!grant.expiresAt) return true;
  const expiry = grant.expiresAt instanceof Date ? grant.expiresAt : new Date(grant.expiresAt);
  return !Number.isNaN(expiry.getTime()) && expiry.getTime() > now.getTime();
}

export function filterLiveGrants<T extends GuestGrant>(grants: T[], now: Date = new Date()): T[] {
  return grants.filter((grant) => isGrantLive(grant, now));
}

// Small helpers for routes that only need one resource type — they never have
// to remember to re-check the expiry themselves.
export function grantedCalendarEventIds(grants: GuestGrant[], now?: Date): Set<string> {
  return new Set(
    filterLiveGrants(grants, now)
      .map((g) => g.calendarEventId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0)
  );
}

export function hasCalendarEventGrant(grants: GuestGrant[], calendarEventId: string, now?: Date): boolean {
  return grantedCalendarEventIds(grants, now).has(calendarEventId);
}

export function computeGuestVisibility(
  grants: GuestGrant[],
  folders: GuestFolder[],
  documents: GuestDoc[],
  now: Date = new Date()
): GuestVisibility {
  const visibleFolderIds = new Set<string>();
  const visibleDocIds = new Set<string>();
  const visibleClientIds = new Set<string>();
  const visibleMatterIds = new Set<string>();
  const visibleCalendarEventIds = new Set<string>();

  // Expiry first — one filter, then every rule below sees only live shares.
  const liveGrants = filterLiveGrants(grants, now);

  // Index once: folder id -> its children, and folder id -> the row itself.
  // One pass to build, many lookups after — the same pattern buildFolderTree
  // uses in folder-tree.ts.
  const childrenOf = new Map<string, string[]>();
  const folderById = new Map<string, GuestFolder>();
  for (const folder of folders) {
    folderById.set(folder.id, folder);
    childrenOf.set(folder.id, []);
  }
  for (const folder of folders) {
    if (folder.parentId !== null && childrenOf.has(folder.parentId)) {
      childrenOf.get(folder.parentId)!.push(folder.id);
    }
  }

  // Helper: walk UP from a folder to the matter root, marking every ancestor
  // as a container. A while loop walking a parentId chain — the same shape as
  // folderPathLabel.
  const markAncestors = (folderId: string) => {
    let current = folderById.get(folderId) ?? null;
    while (current) {
      visibleFolderIds.add(current.id);
      current = current.parentId ? (folderById.get(current.parentId) ?? null) : null;
    }
  };

  // Helper: walk DOWN from a granted folder through every descendant,
  // collecting the whole subtree. A stack of ids; pop one, keep its children —
  // this loop is the "visited set" pattern you will meet properly on Day 3+.
  // The seen-set guarantees every folder is collected exactly once.
  const collectSubtree = (rootId: string) => {
    const subtree = new Set<string>();
    const stack = [rootId];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (subtree.has(id)) continue; // seen-set: never collect twice
      subtree.add(id);
      visibleFolderIds.add(id);
      for (const childId of childrenOf.get(id) ?? []) {
        stack.push(childId);
      }
    }
    return subtree;
  };

  // Direct grants on the new resource types (RULE 3 + event dates).
  for (const grant of liveGrants) {
    if (grant.clientId) visibleClientIds.add(grant.clientId);
    if (grant.matterId) visibleMatterIds.add(grant.matterId);
    if (grant.calendarEventId) visibleCalendarEventIds.add(grant.calendarEventId);
  }

  // A client or matter grant reaches every folder inside it. Folder grants
  // are collected in the same pass so the three shapes share one subtree walk.
  const grantedFolderIds = new Set<string>();
  for (const grant of liveGrants) {
    if (grant.folderId !== null && grant.folderId !== undefined && folderById.has(grant.folderId)) {
      grantedFolderIds.add(grant.folderId);
    }
  }
  for (const folder of folders) {
    if (folder.clientId && visibleClientIds.has(folder.clientId)) grantedFolderIds.add(folder.id);
    if (visibleMatterIds.has(folder.matterId)) grantedFolderIds.add(folder.id);
  }
  for (const folderId of grantedFolderIds) {
    const subtree = collectSubtree(folderId);
    markAncestors(folderId);
    // Normal documents anywhere in the subtree ride along with the share.
    // Confidential ones do NOT — they wait for their own marker/admin view.
    for (const doc of documents) {
      if (doc.folderId !== null && subtree.has(doc.folderId) && !doc.isConfidential) {
        visibleDocIds.add(doc.id);
      }
    }
  }

  // Client/matter grants also reach root-level documents (no folder to walk).
  for (const doc of documents) {
    if (doc.isConfidential) continue;
    const viaClient = doc.clientId !== null && doc.clientId !== undefined && visibleClientIds.has(doc.clientId);
    const viaMatter = doc.matterId !== null && doc.matterId !== undefined && visibleMatterIds.has(doc.matterId);
    if (viaClient || viaMatter) {
      visibleDocIds.add(doc.id);
      if (doc.folderId !== null) markAncestors(doc.folderId);
    }
  }

  // RULE 1: direct document grants — always visible, confidential or not.
  // Version 6.17 correction: a MARKED document is never guest-visible (the
  // marker-only rule outranks every share). The grant simply waits; when the
  // document is unmarked it opens again with no further action.
  for (const grant of liveGrants) {
    if (grant.documentId === null || grant.documentId === undefined) continue;
    const doc = documents.find((d) => d.id === grant.documentId);
    if (!doc) continue; // the grant outlived its document? ignore safely
    if (doc.isConfidential) continue; // marked documents: no share reaches them
    visibleDocIds.add(doc.id);
    // The folder holding it (if any) becomes a container so the document has
    // a visible home in the sidebar tree.
    if (doc.folderId !== null) markAncestors(doc.folderId);
  }

  return { visibleFolderIds, visibleDocIds, visibleClientIds, visibleMatterIds, visibleCalendarEventIds };
}

// Which matters and clients survive the filter? A matter is visible when it
// was granted directly, or when at least one visible folder/document sits in
// it; a client is visible when it was granted directly or one of its matters
// survives. clientId is optional so older callers keep working unchanged.
export function matterIsVisible(
  matter: {
    id: string;
    clientId?: string | null;
    folders: Array<{ id: string }>;
    documents: Array<{ id: string }>;
  },
  visibility: GuestVisibility
): boolean {
  return (
    (matter.clientId !== null && matter.clientId !== undefined && visibility.visibleClientIds.has(matter.clientId)) ||
    visibility.visibleMatterIds.has(matter.id) ||
    matter.folders.some((f) => visibility.visibleFolderIds.has(f.id)) ||
    matter.documents.some((d) => visibility.visibleDocIds.has(d.id))
  );
}
