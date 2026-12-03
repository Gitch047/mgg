// Version 6.43 — SERVER-ONLY billing scope.
//
// Role decides whether a person may see money at all (canSeeBilling). Billing
// scope decides WHICH money: Owners and Admins get the firm-wide picture;
// Managers get only the matters they are responsible for or hold a live grant
// on. This is deliberately separate from canSeeAllMatters(): changing the
// drive-wide matter rule would silently widen or narrow the document wall.
import { canSeeBilling, canSeeFirmBilling } from '@/lib/acl';
import { db } from '@/lib/db';
import { liveGrantsForUser, type MatterAccessUser } from '@/lib/matter-access';

export interface BillingScope {
  /** Owner/Admin: every live client and matter is visible. */
  all: boolean;
  clientIds: Set<string>;
  matterIds: Set<string>;
}

const EMPTY_SCOPE = (): BillingScope => ({ all: false, clientIds: new Set(), matterIds: new Set() });

/**
 * Resolve the live money scope for one user. Managers are scoped through the
 * same grants that already open the matter elsewhere: responsible advocate,
 * matter/client/folder/document/calendar-event grant. Owners/Admins are global.
 */
export async function billingScopeForUser(user: MatterAccessUser): Promise<BillingScope> {
  if (!canSeeBilling(user.role) || user.isClient) return EMPTY_SCOPE();
  if (canSeeFirmBilling(user.role)) return { all: true, clientIds: new Set(), matterIds: new Set() };

  const scope = EMPTY_SCOPE();
  const addMatter = (row: { id: string; clientId: string }) => {
    scope.matterIds.add(row.id);
    scope.clientIds.add(row.clientId);
  };

  // Responsible advocate.
  const ownMatters = await db.matter.findMany({
    where: { responsibleUserId: user.id },
    select: { id: true, clientId: true },
  });
  for (const matter of ownMatters) addMatter(matter);

  const grants = await liveGrantsForUser(user.id);
  const folderIds: string[] = [];
  const documentIds: string[] = [];
  const eventIds: string[] = [];
  const directClientIds = new Set<string>();

  for (const grant of grants) {
    if (grant.matterId) scope.matterIds.add(grant.matterId);
    if (grant.clientId) directClientIds.add(grant.clientId);
    if (grant.folderId) folderIds.push(grant.folderId);
    if (grant.documentId) documentIds.push(grant.documentId);
    if (grant.calendarEventId) eventIds.push(grant.calendarEventId);
  }

  // Resolve indirect grants to their matter so a folder/document share opens
  // the money for that matter, not the whole client.
  const [folders, documents, events] = await Promise.all([
    folderIds.length
      ? db.folder.findMany({ where: { id: { in: folderIds } }, select: { matterId: true } })
      : Promise.resolve([]),
    documentIds.length
      ? db.document.findMany({ where: { id: { in: documentIds } }, select: { matterId: true } })
      : Promise.resolve([]),
    eventIds.length
      ? db.calendarEvent.findMany({
          where: { id: { in: eventIds } },
          select: {
            clientId: true,
            folder: { select: { matterId: true } },
            document: { select: { matterId: true } },
          },
        })
      : Promise.resolve([]),
  ]);
  for (const row of folders) scope.matterIds.add(row.matterId);
  for (const row of documents) scope.matterIds.add(row.matterId);
  for (const event of events) {
    if (event.folder?.matterId) scope.matterIds.add(event.folder.matterId);
    if (event.document?.matterId) scope.matterIds.add(event.document.matterId);
    if (event.clientId) directClientIds.add(event.clientId);
  }

  // A client-level grant opens every matter under that client.
  if (directClientIds.size > 0) {
    const clientMatters = await db.matter.findMany({
      where: { clientId: { in: [...directClientIds] } },
      select: { id: true, clientId: true },
    });
    for (const matter of clientMatters) addMatter(matter);
    for (const clientId of directClientIds) scope.clientIds.add(clientId);
  }

  // Turn the visible matter ids into client ids for the ledger/statement doors.
  if (scope.matterIds.size > 0) {
    const matterRows = await db.matter.findMany({
      where: { id: { in: [...scope.matterIds] } },
      select: { id: true, clientId: true },
    });
    for (const matter of matterRows) addMatter(matter);
  }

  return scope;
}

export function canSeeClientBilling(scope: BillingScope, clientId: string): boolean {
  return scope.all || scope.clientIds.has(clientId);
}

export function canSeeMatterBilling(scope: BillingScope, matterId: string): boolean {
  return scope.all || scope.matterIds.has(matterId);
}

/** A draft/expense may carry a matter; when it does, require that matter. */
export function canSeeBillingRecord(
  scope: BillingScope,
  record: { clientId: string; matterId?: string | null }
): boolean {
  if (scope.all) return true;
  if (record.matterId) return scope.matterIds.has(record.matterId);
  return scope.clientIds.has(record.clientId);
}

export interface BillingMatterWhere {
  OR?: ({ matterId: null } | { matterId: { in: string[] } })[];
}

/**
 * Prisma where-fragment for money rows that may be client-level or matter-level.
 * Client-level rows (matterId null) are readable by anyone who can see the
 * client; a matter row requires that matter in scope. Owners/Admins get no
 * filter. Use this on every list/aggregate query so a manager with one matter
 * grant never sees another matter's charges, deposits or invoices.
 */
export function billingMatterWhere(scope: BillingScope): BillingMatterWhere {
  if (scope.all) return {};
  return { OR: [{ matterId: null }, { matterId: { in: [...scope.matterIds] } }] };
}

/**
 * An invoice is one money document, but its frozen lines may come from several
 * matters. A scoped manager may only see the invoice when every line is in
 * scope too — otherwise a client-wide invoice would leak another matter's
 * charges simply because the invoice header is client-level.
 */
export function canSeeInvoice(
  scope: BillingScope,
  invoice: {
    clientId: string;
    matterId?: string | null;
    expenses?: Array<{ matterId: string | null }>;
  }
): boolean {
  if (!canSeeBillingRecord(scope, invoice)) return false;
  if (scope.all) return true;
  return (invoice.expenses ?? []).every((expense) =>
    canSeeBillingRecord(scope, { clientId: invoice.clientId, matterId: expense.matterId })
  );
}

/** Empty scope for lower roles — kept explicit so routes can answer zero rows. */
export function emptyBillingScope(): BillingScope {
  return EMPTY_SCOPE();
}
