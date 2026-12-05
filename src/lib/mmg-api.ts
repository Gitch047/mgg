// Client-side fetch helper for the MGG Drive API.
// Version 6.2: identity rides on the NextAuth session cookie automatically —
// no header needed. The first argument is kept for call-site compatibility
// but no longer decides who you are; the server's cookie check does.
// Error bodies convert into a typed MmgApiError the UI can toast with a
// plain-language message.
import type { BootstrapData, FullDocument, LexUser, AuditRow, DeletionRequestRow, ContentDeletionRequestRow, CalendarEventRow, MatterFactRow, DocumentPersonRow, ClientBillingData, BillingSummaryData, ClientExpenseRow, RecentBillingClientsData, CalendarEventKind, CalendarEventStatus, CourtDirectoryRow, CourtHearingLinkRow, OwnerDashboardData, DraftChargeRow, DraftChargeStatus, MatterFeesData, AroRuleSetRow, AroRuleRow, MatterCostLineRow, BillingRuleSetRow, HolidayConfirmationRow, LegalHoldRow, ClientDepositRow, InvoiceRow, DepartmentRow, MatterHourlyAgreementRow } from '@/lib/mmg-types';
import type { CalendarEventType } from '@/lib/event-types';

export class MmgApiError extends Error {
  status: number;
  errorText: string;

  constructor(status: number, errorText: string) {
    super(errorText);
    this.status = status;
    this.errorText = errorText;
  }
}

export async function mmgFetch<T>(_userId: string | null, path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...(init?.headers as Record<string, string> | undefined),
  };

  const res = await fetch(path, { ...init, headers });

  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: `Request failed (${res.status})` }));
    throw new MmgApiError(res.status, body.error ?? 'Request failed');
  }

  return (await res.json()) as T;
}

export function fetchBootstrap(userId: string | null): Promise<BootstrapData> {
  return mmgFetch(userId, '/api/bootstrap');
}

export function fetchDocument(userId: string, id: string): Promise<{ document: FullDocument }> {
  return mmgFetch(userId, `/api/documents/${id}`);
}

export function createDocument(
  userId: string,
  body: {
    matterId: string;
    templateKey: string;
    title?: string;
    folderId?: string | null;
    isConfidential?: boolean;
    // Version 6.6 — File > Make a copy: duplicate a document's text in one
    // audited step. copyOfTitle feeds the audit row's detail.
    content?: string;
    copyOfTitle?: string;
  }
): Promise<{ document: FullDocument }> {
  return mmgFetch(userId, '/api/documents', { method: 'POST', body: JSON.stringify(body) });
}

// Move a document: pass folderId as a folder id to file it, or null for the
// matter root. The server re-checks the edit gate — moving counts as editing.
export function moveDocument(userId: string, id: string, folderId: string | null): Promise<{ document: FullDocument }> {
  return mmgFetch(userId, `/api/documents/${id}`, { method: 'PATCH', body: JSON.stringify({ folderId }) });
}

// Version 6.2 — place or remove the confidential mark. Server gate:
// canToggleConfidential (managers and owners); audited either way.
export function setConfidential(userId: string, id: string, isConfidential: boolean): Promise<{ document: FullDocument }> {
  return mmgFetch(userId, `/api/documents/${id}`, { method: 'PATCH', body: JSON.stringify({ isConfidential }) });
}

// Open a new matter (top-level folder for a client). Server gate: managers and up.
export function createMatter(
  userId: string,
  body: { clientId: string; name: string; reference?: string; responsibleUserId?: string }
): Promise<{ matter: { id: string; name: string; reference: string; clientId: string } }> {
  return mmgFetch(userId, '/api/matters', { method: 'POST', body: JSON.stringify(body) });
}

// Version 3 — open a brand-new client record (manager gate). The New Folder
// dialog calls this when the user types a client name that is not in the list.
export function createClient(
  userId: string,
  body: { name: string; industry?: string }
): Promise<{ client: { id: string; name: string; industry: string | null } }> {
  return mmgFetch(userId, '/api/clients', { method: 'POST', body: JSON.stringify(body) });
}

// Create a folder (parentId omitted/null) or a subfolder (parentId set).
// Server gate: editors and up.
export function createFolder(
  userId: string,
  body: { matterId: string; name: string; parentId?: string | null }
): Promise<{ folder: { id: string; name: string; matterId: string; parentId: string | null } }> {
  return mmgFetch(userId, '/api/folders', { method: 'POST', body: JSON.stringify(body) });
}

// Version 6.16 — delete a folder into the RECYCLE BIN. The folder may hold
// content: its whole subtree travels with it, restorable for 30 days. The
// old empty-folder 409 and the Version 6.5 approval detour are retired.
export function deleteFolder(userId: string, id: string): Promise<{ ok: boolean; pending?: boolean; message?: string }> {
  return mmgFetch(userId, `/api/folders/${id}`, { method: 'DELETE' });
}

// Manager, Owner and Admin rename. The matter reference never changes.
export function renameFolder(
  userId: string,
  id: string,
  name: string
): Promise<{ folder: { id: string; name: string; matterId: string; parentId: string | null } }> {
  return mmgFetch(userId, `/api/folders/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) });
}

export function renameMatter(
  userId: string,
  id: string,
  name: string
): Promise<{ matter: { id: string; name: string; reference: string; clientId: string } }> {
  return mmgFetch(userId, `/api/matters/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) });
}

// Version 6.40 — change which internal user owns the matter's access and fee
// estimate. The reference stays fixed; the server audits the handover.
export function assignMatterResponsibleUser(
  userId: string,
  id: string,
  responsibleUserId: string | null
): Promise<{ matter: { id: string; name: string; reference: string; clientId: string } }> {
  return mmgFetch(userId, `/api/matters/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ responsibleUserId }),
  });
}

export function patchDocument(
  userId: string,
  id: string,
  body: {
    title?: string;
    content?: string;
    // Version 6.6 — Edit-as-document: marks a content save as the conversion
    // of an UPLOADED file. The server answers 400 unless the document really
    // is an upload, and writes CONVERTED_TO_DOCUMENT instead of UPDATED.
    convertedFromUpload?: boolean;
  }
): Promise<{ document: FullDocument }> {
  return mmgFetch(userId, `/api/documents/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
}

// Version 6.5 — an owner's call deletes outright; a manager's call returns
// 202 with pending: true (a request now waits in the owner inbox).
// Version 6.16 — the Recycle Bin: both roles now move the document to the
// bin (ok + message); the pending flow is retired.
export function deleteDocument(userId: string, id: string): Promise<{ ok: boolean; pending?: boolean; message?: string }> {
  return mmgFetch(userId, `/api/documents/${id}`, { method: 'DELETE' });
}

// Version 6.16 — THE RECYCLE BIN.
//   recycleClientFolder: move a MAIN PARENT folder (a client folder) — every
//     folder and document beneath it — into the bin as one batch.
//   fetchRecycleBin: list the batches (runs the 30-day rule on the way in).
//   restoreFromRecycleBin / purgeFromRecycleBin: the two bin row actions.
export function recycleClientFolder(userId: string, clientId: string): Promise<{ ok: boolean; message: string }> {
  return mmgFetch(userId, '/api/recycle-bin', { method: 'POST', body: JSON.stringify({ clientId }) });
}

export interface RecycleBinBatch {
  id: string;
  kind: 'DOCUMENT' | 'FOLDER' | 'CLIENT' | 'CALENDAR_EVENT';
  label: string;
  context: string | null;
  deletedByName: string;
  deletedAt: string;
  docCount: number;
  folderCount: number;
  eventCount: number;
  daysLeft: number;
  retentionDays: number;
  secure: boolean;
  secureReason: string | null;
  legalHold: boolean;
  scheduledPurgeAt: string | null;
}

export function fetchRecycleBin(
  userId: string
): Promise<{ retentionDays: number; secureRetentionDays: number; batches: RecycleBinBatch[] }> {
  return mmgFetch(userId, '/api/recycle-bin');
}

export function restoreFromRecycleBin(userId: string, batchId: string): Promise<{ ok: boolean; message: string; renamed?: number }> {
  return mmgFetch(userId, '/api/recycle-bin/restore', { method: 'POST', body: JSON.stringify({ batchId }) });
}

export function purgeFromRecycleBin(userId: string, batchId: string): Promise<{ ok: boolean; message: string }> {
  return mmgFetch(userId, '/api/recycle-bin/purge', { method: 'POST', body: JSON.stringify({ batchId }) });
}

export function secureFromRecycleBin(
  userId: string,
  batchId: string,
  reason: string
): Promise<{ ok: boolean; message: string }> {
  return mmgFetch(userId, '/api/recycle-bin/secure', {
    method: 'POST',
    body: JSON.stringify({ batchId, reason }),
  });
}

// Version 4 governance — role changes ride the governed PATCH.
export function patchUserRole(userId: string, targetId: string, role: number): Promise<{ user: LexUser }> {
  return mmgFetch(userId, `/api/users/${targetId}`, { method: 'PATCH', body: JSON.stringify({ role }) });
}

// Version 4 — ask to delete an account. Owners delete outright (200);
// managers get 202 Accepted and the request waits in the owner inbox.
export function requestDeleteUser(userId: string, targetId: string): Promise<{ ok?: boolean; deletionRequest?: { id: string } }> {
  return mmgFetch(userId, `/api/users/${targetId}`, { method: 'DELETE' });
}

// Version 4 — the owner's inbox, and the yes/no answer.
export function fetchDeletionRequests(userId: string): Promise<{ pending: DeletionRequestRow[]; resolved: DeletionRequestRow[] }> {
  return mmgFetch(userId, '/api/deletion-requests');
}

export function resolveDeletionRequest(
  userId: string,
  requestId: string,
  action: 'approve' | 'reject'
): Promise<{ ok: boolean }> {
  return mmgFetch(userId, `/api/deletion-requests/${requestId}`, { method: 'PATCH', body: JSON.stringify({ action }) });
}

// Version 5 — the bell: fetch and mark-read.
export function fetchNotifications(userId: string | null): Promise<{ notifications: BootstrapData['notifications']; unread: number }> {
  return mmgFetch(userId, '/api/notifications');
}

export function markNotificationsRead(userId: string | null, id?: string): Promise<{ ok: boolean }> {
  return mmgFetch(userId, '/api/notifications', { method: 'PATCH', body: JSON.stringify(id ? { id } : {}) });
}

// Share a folder or a document with an account (any role since Version 6.2:
// for guests the share OPENS the drive; for staff below manager it opens one
// confidential document). Send EXACTLY ONE of folderId / documentId — the
// server enforces the either-or rule. Gate: managers and up.
export function createGrant(
  userId: string,
  body: {
    userId: string;
    folderId?: string;
    documentId?: string;
    /** Version 6.40 — EDIT_FEES is internal-only; the server enforces it. */
    permission?: 'VIEW' | 'COMMENT' | 'ADD_MATERIAL' | 'EDIT_FEES';
  }
): Promise<{ grant: { id: string } }> {
  return mmgFetch(userId, '/api/grants', { method: 'POST', body: JSON.stringify(body) });
}

// Revoke a share. Gate: managers and up.
export function revokeGrant(userId: string, grantId: string): Promise<{ ok: boolean }> {
  return mmgFetch(userId, `/api/grants/${grantId}`, { method: 'DELETE' });
}

// Version 6.10 — the audience of ONE document (the editor's People tab):
// only the people who can actually open it, each with the reason they can.
// The server answers only for someone who can open the document themselves;
// everyone else gets a 403.
export function fetchDocumentPeople(
  userId: string,
  docId: string
): Promise<{ people: DocumentPersonRow[]; isConfidential: boolean }> {
  return mmgFetch(userId, `/api/documents/${docId}/people`);
}

export function fetchAudit(userId: string | null, limit = 100): Promise<{ audit: AuditRow[] }> {
  return mmgFetch(userId, `/api/audit?limit=${limit}`);
}

// ── Version 6.5 — the diary (calendar), the file approval inbox, and the
// public intake form. ────────────────────────────────────────────────────────

// The firm calendar: every attached date with its source labels. `view=mine`
// (the default) is the signed-in user's diary; `view=all` is the master view
// and is server-gated to Owner/Admin.
export interface CalendarEventFilters {
  userId?: string;
  departmentId?: string;
  clientId?: string;
  matterId?: string;
  kind?: CalendarEventKind;
  status?: CalendarEventStatus;
  /** One Nairobi date key (YYYY-MM-DD). */
  date?: string;
  /** Inclusive Nairobi date range. */
  dateFrom?: string;
  dateTo?: string;
}

export function fetchCalendarEvents(
  userId: string | null,
  view?: 'mine' | 'all',
  filters?: CalendarEventFilters
): Promise<{ events: CalendarEventRow[]; view?: 'mine' | 'all' }> {
  const params = new URLSearchParams();
  if (view) params.set('view', view);
  if (filters?.userId) params.set('userId', filters.userId);
  if (filters?.departmentId) params.set('departmentId', filters.departmentId);
  if (filters?.clientId) params.set('clientId', filters.clientId);
  if (filters?.matterId) params.set('matterId', filters.matterId);
  if (filters?.kind) params.set('kind', filters.kind);
  if (filters?.status) params.set('status', filters.status);
  if (filters?.date) params.set('date', filters.date);
  if (filters?.dateFrom) params.set('dateFrom', filters.dateFrom);
  if (filters?.dateTo) params.set('dateTo', filters.dateTo);
  const query = params.toString();
  return mmgFetch(userId, query ? `/api/calendar-events?${query}` : '/api/calendar-events');
}

export interface CreateCalendarEventInput {
  title: string;
  date: string;
  notes?: string;
  clientId?: string;
  folderId?: string;
  documentId?: string;
  source?: 'ai-deadline';
  kind?: CalendarEventKind;
  /** Business event type for the advisory hint and billing default. */
  eventType?: CalendarEventType;
  allDay?: boolean;
  startTime?: string | null;
  status?: CalendarEventStatus;
  assignedToId?: string | null;
  departmentId?: string | null;
  courtId?: string | null;
  hearingLinkId?: string | null;
  meetingUrl?: string | null;
  meetingUrlEdited?: boolean;
  requiresWorkMaterial?: boolean;
  parentEventId?: string | null;
  /** Auto prep: create a linked PREP date this many Nairobi days earlier. */
  leadDays?: number;
  physicalFileRef?: string | null;
  /** Retry-safe key: a repeated POST never writes a second CREATED bell. */
  dedupeKey?: string;
}

// Attach a date to exactly ONE source — send exactly one of the three ids.
export function createCalendarEvent(
  userId: string,
  body: CreateCalendarEventInput
): Promise<{ event: CalendarEventRow; prepEvent?: CalendarEventRow | null; replayed?: boolean }> {
  return mmgFetch(userId, '/api/calendar-events', { method: 'POST', body: JSON.stringify(body) });
}

export interface PatchCalendarEventInput {
  title?: string;
  date?: string;
  notes?: string | null;
  kind?: CalendarEventKind;
  allDay?: boolean;
  startTime?: string | null;
  status?: CalendarEventStatus;
  assignedToId?: string | null;
  departmentId?: string | null;
  courtId?: string | null;
  hearingLinkId?: string | null;
  meetingUrl?: string | null;
  meetingUrlEdited?: boolean;
  requiresWorkMaterial?: boolean;
  parentEventId?: string | null;
  physicalFileRef?: string | null;
  reconciled?: boolean | null;
  mismatchNote?: string | null;
  /** 'NOT_NEEDED' with a reason, or 'NONE'/'ADDED' to clear the mark. */
  workMaterialStatus?: 'NONE' | 'ADDED' | 'NOT_NEEDED' | 'CHECKED';
  /** Version 6.43 — assignee proposes; Owner/Admin confirms or sends back. */
  completionAction?: 'PROPOSE' | 'CONFIRM' | 'SEND_BACK';
  needsWorkNote?: string | null;
  notNeededReason?: string | null;
  /** Manager+ verification of the material currently on the event. */
  verifyWorkMaterial?: boolean;
  /** Owner challenging a "not needed" mark. */
  challengeNotNeeded?: boolean;
  /** Business event type used for the usual-material hint and billing default. */
  eventType?: CalendarEventType;
  /** Take the current curated URL again for an event that never edited it. */
  refreshMeetingUrl?: boolean;
}

export function patchCalendarEvent(
  userId: string,
  id: string,
  body: PatchCalendarEventInput
): Promise<{ event: CalendarEventRow }> {
  return mmgFetch(userId, `/api/calendar-events/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
}

/** Record that the user saw and answered the court-link refresh prompt by keeping the current link. */
export function keepCourtLink(userId: string, id: string): Promise<{ ok: boolean }> {
  return mmgFetch(userId, `/api/calendar-events/${encodeURIComponent(id)}/keep-link`, { method: 'POST', body: JSON.stringify({}) });
}

export function deleteCalendarEvent(
  userId: string,
  id: string
): Promise<{ ok: boolean; batchId?: string; message?: string }> {
  return mmgFetch(userId, `/api/calendar-events/${id}`, { method: 'DELETE' });
}

// Work material is linked to one document OR one live folder in the matter —
// no "proof" wording anywhere in the API surface.
export function addCalendarWorkMaterial(
  userId: string,
  eventId: string,
  body: { documentId?: string; folderId?: string; note?: string }
): Promise<{ event: CalendarEventRow; workMaterial: import('@/lib/mmg-types').WorkMaterialRow; replayed?: boolean }> {
  return mmgFetch(userId, `/api/calendar-events/${eventId}/work-material`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function removeCalendarWorkMaterial(
  userId: string,
  eventId: string,
  target: { documentId?: string; folderId?: string }
): Promise<{ ok: boolean }> {
  return mmgFetch(userId, `/api/calendar-events/${eventId}/work-material`, {
    method: 'DELETE',
    body: JSON.stringify(target),
  });
}

/** Idempotent daily reminder sweep; safe to call from every open browser. */
export function runCalendarReminders(userId: string): Promise<{ ok: boolean; dateKey: string; remindersCreated: number; summariesCreated: number }> {
  return mmgFetch(userId, '/api/calendar-events/reminders', { method: 'POST' });
}

// ── Court directory: curated virtual-hearing links ──────────────────────────
export function fetchCourtDirectory(userId: string): Promise<{ courts: CourtDirectoryRow[] }> {
  return mmgFetch(userId, '/api/court-directory');
}

export function createCourt(
  userId: string,
  body: { name: string; location?: string | null }
): Promise<{ court: CourtDirectoryRow }> {
  return mmgFetch(userId, '/api/court-directory', { method: 'POST', body: JSON.stringify(body) });
}

export function saveCourtLink(
  userId: string,
  body: { courtId: string; officialName: string; platform?: string | null; url: string; lastCheckedAt?: string | null }
): Promise<{ link: CourtHearingLinkRow }> {
  return mmgFetch(userId, '/api/court-directory/links', { method: 'POST', body: JSON.stringify(body) });
}

export function patchCourtLink(
  userId: string,
  body: { id?: string; courtId?: string; officialName?: string; url?: string; lastCheckedAt?: string | null }
): Promise<{ link: CourtHearingLinkRow }> {
  return mmgFetch(userId, '/api/court-directory/links', { method: 'PATCH', body: JSON.stringify(body) });
}

/** Record a link check without changing the curated URL or calendar dates. */
export function checkCourtLink(userId: string, id: string): Promise<{ link: CourtHearingLinkRow }> {
  return mmgFetch(userId, '/api/court-directory/links/check', { method: 'POST', body: JSON.stringify({ id }) });
}

export type BulkCourtLinkRow = {
  courtName: string;
  officialName: string;
  platform?: string | null;
  url: string;
  lastCheckedAt?: string | null;
};

export function bulkSaveCourtLinks(
  userId: string,
  rows: BulkCourtLinkRow[]
): Promise<{ saved: number; createdCourts: number }> {
  return mmgFetch(userId, '/api/court-directory/links/bulk', {
    method: 'POST',
    body: JSON.stringify({ rows }),
  });
}

// ── Matter-file check and billing proposals ─────────────────────────────────
export function fetchOwnerDashboard(
  userId: string,
  filters?: { status?: string; userId?: string }
): Promise<OwnerDashboardData> {
  const params = new URLSearchParams();
  if (filters?.status) params.set('status', filters.status);
  if (filters?.userId) params.set('userId', filters.userId);
  const query = params.toString();
  return mmgFetch(userId, query ? `/api/owner-dashboard?${query}` : '/api/owner-dashboard');
}

export function fetchDraftCharges(
  userId: string,
  filters?: { status?: DraftChargeStatus; clientId?: string; matterId?: string }
): Promise<{ charges: DraftChargeRow[] }> {
  const params = new URLSearchParams();
  if (filters?.status) params.set('status', filters.status);
  if (filters?.clientId) params.set('clientId', filters.clientId);
  if (filters?.matterId) params.set('matterId', filters.matterId);
  const query = params.toString();
  return mmgFetch(userId, query ? `/api/billing/draft-charges?${query}` : '/api/billing/draft-charges');
}

export type DraftChargePatch =
  | { id: string; action: 'APPROVE' | 'REJECT'; receiptAmount?: number | null; note?: string | null }
  | { id: string; action: 'UPDATE'; amount?: number; expenseType?: string; note?: string | null; reason?: string; receiptAmount?: number | null }
  | { id: string; action: 'RESET' };

export function patchDraftCharge(userId: string, body: DraftChargePatch): Promise<{ charge: DraftChargeRow }> {
  return mmgFetch(userId, '/api/billing/draft-charges', { method: 'PATCH', body: JSON.stringify(body) });
}

// Version 6.42 — add a billing category ARO/calendar never covered. It becomes
// a PENDING draft, so it still needs manager approval before it is charged.
export function createDraftCharge(
  userId: string,
  body: { clientId: string; matterId?: string | null; expenseType: string; amount: number; note?: string | null }
): Promise<{ charge: DraftChargeRow }> {
  return mmgFetch(userId, '/api/billing/draft-charges', { method: 'POST', body: JSON.stringify(body) });
}

async function downloadBillingPdf(path: string, fallbackName: string): Promise<void> {
  const res = await fetch(path);
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: `Request failed (${res.status})` }));
    throw new MmgApiError(res.status, body.error ?? 'Could not build the document.');
  }
  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') ?? '';
  const match = /filename="?([^"]+)"?/.exec(disposition);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = match?.[1] ?? fallbackName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

// Downloads the posted-ledger statement for one client as a PDF.
export async function downloadClientStatement(
  _userId: string,
  clientId: string,
  range?: { from?: string; to?: string }
): Promise<void> {
  const params = new URLSearchParams({ clientId });
  if (range?.from) params.set('from', range.from);
  if (range?.to) params.set('to', range.to);
  await downloadBillingPdf(`/api/billing/statement?${params.toString()}`, 'MGG-statement.pdf');
}

export async function downloadClientProposal(_userId: string, clientId: string): Promise<void> {
  await downloadBillingPdf(`/api/billing/proposal?clientId=${encodeURIComponent(clientId)}`, 'MGG-proposal.pdf');
}

export async function downloadInvoicePdf(_userId: string, invoiceId: string): Promise<void> {
  await downloadBillingPdf(`/api/billing/invoices/${encodeURIComponent(invoiceId)}`, 'MGG-invoice.pdf');
}

export async function downloadDepositReceipt(_userId: string, depositId: string): Promise<void> {
  await downloadBillingPdf(`/api/billing/deposit-receipt?depositId=${encodeURIComponent(depositId)}`, 'MGG-deposit-receipt.pdf');
}


// ── Version 6.40 — the MGG matter fee estimator ──────────────────────────────
export function fetchMatterFees(userId: string, matterId: string): Promise<MatterFeesData> {
  return mmgFetch(userId, `/api/matters/${encodeURIComponent(matterId)}/fees`);
}

export type MatterFeeProfileInput = Record<string, unknown>;

export function saveMatterFeeProfile(
  userId: string,
  matterId: string,
  body: MatterFeeProfileInput
): Promise<MatterFeesData> {
  return mmgFetch(userId, `/api/matters/${encodeURIComponent(matterId)}/fees`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function generateMatterEstimate(userId: string, matterId: string): Promise<MatterFeesData> {
  return mmgFetch(userId, `/api/matters/${encodeURIComponent(matterId)}/fees`, {
    method: 'POST',
    body: JSON.stringify({ action: 'GENERATE_ESTIMATE' }),
  });
}

// Version 6.45 — Schedule 5 Part I written agreements.
export type MatterHourlyAgreementInput = {
  agreementReference: string;
  writtenAgreement: boolean;
  signedByName?: string | null;
  signedAt?: string | null;
  effectiveFrom: string;
  effectiveTo?: string | null;
  notes?: string | null;
  active?: boolean;
  rates: Array<{
    id?: string;
    label: string;
    userId?: string | null;
    hourlyRate: number;
    effectiveFrom: string;
    effectiveTo?: string | null;
  }>;
};

export function saveMatterHourlyAgreement(
  userId: string,
  matterId: string,
  body: MatterHourlyAgreementInput
): Promise<{ agreements: MatterHourlyAgreementRow[]; agreementId?: string }> {
  return mmgFetch(userId, `/api/matters/${encodeURIComponent(matterId)}/hourly-agreements`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function updateMatterHourlyAgreement(
  userId: string,
  matterId: string,
  agreementId: string,
  body: Partial<MatterHourlyAgreementInput>
): Promise<{ agreements: MatterHourlyAgreementRow[] }> {
  return mmgFetch(userId, `/api/matters/${encodeURIComponent(matterId)}/hourly-agreements`, {
    method: 'PATCH',
    body: JSON.stringify({ agreementId, ...body }),
  });
}

export function deactivateMatterHourlyAgreement(
  userId: string,
  matterId: string,
  agreementId: string
): Promise<{ agreements: MatterHourlyAgreementRow[] }> {
  return mmgFetch(
    userId,
    `/api/matters/${encodeURIComponent(matterId)}/hourly-agreements?agreementId=${encodeURIComponent(agreementId)}`,
    { method: 'DELETE' }
  );
}

export function addMatterCostLine(
  userId: string,
  matterId: string,
  body: {
    label: string;
    kind?: string;
    citation?: string | null;
    quantity?: number;
    unitAmount?: number;
    amount?: number;
    reason?: string;
    date?: string | null;
    expenseType?: string;
    notes?: string | null;
  }
): Promise<{ line: MatterCostLineRow }> {
  return mmgFetch(userId, `/api/matters/${encodeURIComponent(matterId)}/fees/lines`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function patchMatterCostLine(
  userId: string,
  matterId: string,
  lineId: string,
  body: { label?: string; quantity?: number; unitAmount?: number; amount?: number; reason?: string; notes?: string | null; date?: string | null }
): Promise<{ line: MatterCostLineRow }> {
  return mmgFetch(userId, `/api/matters/${encodeURIComponent(matterId)}/fees/lines/${encodeURIComponent(lineId)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export function deleteMatterCostLine(userId: string, matterId: string, lineId: string): Promise<{ ok: boolean }> {
  return mmgFetch(userId, `/api/matters/${encodeURIComponent(matterId)}/fees/lines/${encodeURIComponent(lineId)}`, {
    method: 'DELETE',
  });
}

export function sendMatterCostLineDraft(userId: string, matterId: string, lineId: string): Promise<{ draft: { id: string; status: string } }> {
  return mmgFetch(userId, `/api/matters/${encodeURIComponent(matterId)}/fees/lines/${encodeURIComponent(lineId)}/draft`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function fetchAroRules(userId: string): Promise<{ ruleSets: AroRuleSetRow[]; canManage: boolean }> {
  return mmgFetch(userId, '/api/aro/rules');
}

export function createAroRuleSet(
  userId: string,
  body: { name: string; version: string; source?: string; notes?: string; effectiveFrom?: string; lastCheckedAt?: string; verified?: boolean; active?: boolean }
): Promise<{ ruleSet: AroRuleSetRow }> {
  return mmgFetch(userId, '/api/aro/rules', { method: 'POST', body: JSON.stringify({ ...body, kind: 'RULE_SET' }) });
}

export function createAroRule(
  userId: string,
  body: Record<string, unknown> & { ruleSetId: string; code: string; label: string; category: string }
): Promise<{ rule: AroRuleRow }> {
  return mmgFetch(userId, '/api/aro/rules', { method: 'POST', body: JSON.stringify({ ...body, kind: 'RULE' }) });
}

export function patchAroRuleSet(
  userId: string,
  id: string,
  body: { name?: string; version?: string; source?: string; notes?: string; effectiveFrom?: string; lastCheckedAt?: string; verified?: boolean; active?: boolean }
): Promise<{ ruleSet: AroRuleSetRow }> {
  return mmgFetch(userId, `/api/aro/rules/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ ...body, kind: 'RULE_SET' }),
  });
}

export function patchAroRule(
  userId: string,
  id: string,
  body: Record<string, unknown> & { kind?: string }
): Promise<{ rule: AroRuleRow }> {
  return mmgFetch(userId, `/api/aro/rules/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ ...body, kind: 'RULE' }),
  });
}

// ── Version 6.41 — billing defaults, yearly dates and legal holds ────────────
export function fetchBillingRules(userId: string): Promise<{
  ruleSets: BillingRuleSetRow[];
  departments: { id: string; name: string }[];
  canManage: boolean;
  eventTypes: string[];
  expenseTypes: string[];
}> {
  return mmgFetch(userId, '/api/billing/rules');
}

export function createBillingRuleSet(
  userId: string,
  body: { name: string; version: string; source?: string; notes?: string; effectiveFrom?: string; active?: boolean }
): Promise<{ ruleSet: BillingRuleSetRow }> {
  return mmgFetch(userId, '/api/billing/rules', { method: 'POST', body: JSON.stringify({ ...body, kind: 'RULE_SET' }) });
}

export function createBillingRule(
  userId: string,
  body: {
    ruleSetId: string;
    departmentId?: string | null;
    eventType: string;
    expenseType: string;
    defaultAmount: number;
    feeCode?: string;
    source?: string;
    citation?: string;
    effectiveFrom?: string;
    active?: boolean;
  }
): Promise<{ rule: BillingRuleSetRow['rules'][number] }> {
  return mmgFetch(userId, '/api/billing/rules', { method: 'POST', body: JSON.stringify({ ...body, kind: 'RULE' }) });
}

export function patchBillingRuleSet(
  userId: string,
  id: string,
  body: Record<string, unknown>
): Promise<{ ruleSet: BillingRuleSetRow }> {
  return mmgFetch(userId, `/api/billing/rules/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ ...body, kind: 'RULE_SET' }),
  });
}

export function patchBillingRule(
  userId: string,
  id: string,
  body: Record<string, unknown>
): Promise<{ rule: BillingRuleSetRow['rules'][number] }> {
  return mmgFetch(userId, `/api/billing/rules/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ ...body, kind: 'RULE' }),
  });
}

export function fetchHolidayConfirmations(userId: string): Promise<{
  confirmations: HolidayConfirmationRow[];
  canManage: boolean;
  currentYear: number;
  sources: string[];
}> {
  return mmgFetch(userId, '/api/holiday-confirmations');
}

export function createHolidayConfirmation(
  userId: string,
  body: { year: number; confirmedAt: string; source: string; note?: string }
): Promise<{ confirmation: HolidayConfirmationRow }> {
  return mmgFetch(userId, '/api/holiday-confirmations', { method: 'POST', body: JSON.stringify(body) });
}

export function patchHolidayConfirmation(
  userId: string,
  year: number,
  body: { confirmedAt?: string; source?: string; note?: string }
): Promise<{ confirmation: HolidayConfirmationRow }> {
  return mmgFetch(userId, '/api/holiday-confirmations', { method: 'PATCH', body: JSON.stringify({ ...body, year }) });
}

export function fetchLegalHolds(userId: string): Promise<{ holds: LegalHoldRow[] }> {
  return mmgFetch(userId, '/api/legal-hold');
}

export function applyLegalHold(
  userId: string,
  body: { targetType: string; targetId: string; reason: string; batchId?: string }
): Promise<{ hold: LegalHoldRow }> {
  return mmgFetch(userId, '/api/legal-hold', { method: 'POST', body: JSON.stringify(body) });
}

export function liftLegalHold(
  userId: string,
  body: { holdId?: string; targetType?: string; targetId?: string; reason: string }
): Promise<{ ok: boolean }> {
  return mmgFetch(userId, '/api/legal-hold', { method: 'PATCH', body: JSON.stringify(body) });
}

// Version 6.32 — the lawyer-accepted, per-matter fact register.
export function fetchMatterFacts(userId: string, matterId: string): Promise<{ facts: MatterFactRow[] }> {
  return mmgFetch(userId, `/api/matter-facts?matterId=${encodeURIComponent(matterId)}`);
}

export function createMatterFact(
  userId: string,
  body: {
    matterId: string;
    sourceDocumentId?: string | null;
    type: string;
    label: string;
    rawValue: string;
    normalizedValue?: string | null;
    currency?: string | null;
    period?: string | null;
    confidence: string;
    citationPassageId?: string | null;
    sourceQuote?: string | null;
    verification?: string | null;
    notes?: string | null;
    /** v6.37 — set only after the advocate confirms the conflict dialog. */
    overrideConflict?: boolean;
  }
): Promise<{ fact: MatterFactRow }> {
  return mmgFetch(userId, '/api/matter-facts', { method: 'POST', body: JSON.stringify(body) });
}

export function deleteMatterFact(userId: string, id: string): Promise<{ ok: boolean }> {
  return mmgFetch(userId, `/api/matter-facts/${id}`, { method: 'DELETE' });
}

// The file-and-folder half of the owner's approval inbox.
export function fetchContentDeletionRequests(userId: string): Promise<{ pending: ContentDeletionRequestRow[]; resolved: ContentDeletionRequestRow[] }> {
  return mmgFetch(userId, '/api/content-deletion-requests');
}

export function resolveContentDeletionRequest(
  userId: string,
  requestId: string,
  action: 'approve' | 'reject'
): Promise<{ ok: boolean }> {
  return mmgFetch(userId, `/api/content-deletion-requests/${requestId}`, { method: 'PATCH', body: JSON.stringify({ action }) });
}

// The public intake form sends multipart/form-data (files ride along), so it
// cannot go through mmgFetch — that helper always stamps a JSON content-type.
export async function submitIntake(form: FormData): Promise<{ ok: boolean; reference: string; name: string; email: string }> {
  const res = await fetch('/api/intake', { method: 'POST', body: form });
  const data = (await res.json().catch(() => ({}))) as { error?: string; ok?: boolean; reference?: string; name?: string; email?: string };
  if (!res.ok) throw new MmgApiError(res.status, data.error ?? 'Could not send the form. Please try again.');
  return { ok: true, reference: data.reference ?? '', name: data.name ?? '', email: data.email ?? '' };
}

// ── Version 6.15 — drag-and-drop upload into the drive ──────────────────────

// One file rides as multipart/form-data, so it bypasses mmgFetch (which
// always stamps a JSON content-type) exactly like submitIntake does. The
// server answers with the created file document in the FullDocument shape,
// so the caller can refresh the wall the same way a template creation does.
export async function uploadDriveFile(_userId: string | null, form: FormData): Promise<{ document: FullDocument }> {
  const res = await fetch('/api/drive/upload', { method: 'POST', body: form });
  const data = (await res.json().catch(() => ({}))) as { error?: string; document?: FullDocument };
  if (!res.ok || !data.document) {
    throw new MmgApiError(res.status, data.error ?? 'The upload failed. Please try again.');
  }
  return { document: data.document };
}

// The one-bell-row-per-drop summary. Fire AFTER the last file of a batch;
// a network hiccup here must never fail the whole drop, so callers
// fire-and-forget with .catch(() => undefined).
export function summarizeDriveUpload(
  userId: string,
  body: { uploaded: number; skipped: number; failed: number; destinationLabel: string }
): Promise<{ ok: boolean; recorded: boolean }> {
  return mmgFetch(userId, '/api/drive/upload-summary', { method: 'POST', body: JSON.stringify(body) });
}

// Find-or-create a folder (the folder-mirroring primitive). Returns the
// folder's row plus `created` so the mirroring can count honestly.
export function ensureFolder(
  userId: string,
  body: { matterId: string; name: string; parentId?: string | null }
): Promise<{ folder: { id: string; name: string; matterId: string; parentId: string | null }; created: boolean }> {
  return mmgFetch(userId, '/api/folders/ensure', { method: 'POST', body: JSON.stringify(body) });
}

// ── Version 6.8 — the editor's Gemini assistant ─────────────────────────────
// The browser never sees the API key; it asks our server, which asks Google.
export type AiChatTurn = { role: 'user' | 'model'; text: string };

// Version 6.28 — a cited review of every readable document in the open
// matter. The documentId is still required: it anchors the request to the
// matter and to the ACL door the caller already passed.
export type AiReviewSeverity = 'High' | 'Medium' | 'Low' | 'Info';

// v6.37 — deterministic grounding flags. A claim is "grounded" only when the
// server has verified at least one passage id and its quoted wording. "Mixed"
// means some supplied citations failed that check; "instruction" is wording
// supplied by the advocate or general drafting guidance, never a source fact.
export type AiClaimGrounding = 'grounded' | 'mixed' | 'unsupported' | 'instruction';

export type AiGroundingReport = {
  status: 'grounded' | 'review' | 'unsupported' | 'not-applicable';
  checked: number;
  grounded: number;
  needsReview: number;
  unsupported: number;
  rejectedCitations: number;
  warnings: string[];
};

export type AiReviewCitation = {
  passageId: string;
  documentId: string;
  documentTitle: string;
  folderLabel: string;
  label: string;
  quote: string;
};

export type AiReviewFinding = {
  id: string;
  category: string;
  severity: AiReviewSeverity;
  title: string;
  detail: string;
  citations: AiReviewCitation[];
  suggestion?: string;
  verification: string;
  /** v6.37 — citation post-check result for this finding. */
  claimGrounding?: AiClaimGrounding;
  rejectedCitations?: number;
};

export type AiReviewResult = {
  findings: AiReviewFinding[];
  documentsReviewed: number;
  omittedDocuments: string[];
  totalChars: number;
  /** The provider returned prose we could not parse into cited findings. */
  parseError: boolean;
  /** v6.37 — aggregate citation post-check. */
  grounding?: AiGroundingReport;
};

// Version 6.31 — dates and time limits found in the same ACL-filtered matter
// corpus. These are PROPOSALS: only the explicit "Add selected to diary" click
// writes a calendar event, through the same audited diary route as manual dates.
export type AiDeadlineProposal = {
  id: string;
  title: string;
  category: string;
  /** Absolute date stated in the passage, YYYY-MM-DD, or null. */
  statedDate: string | null;
  /** Exact wording of a relative time limit, or null. */
  triggerRule: string | null;
  /** True when the rule is relative and the lawyer must supply the trigger date. */
  needsTriggerDate: boolean;
  /** v6.37 — whether this proposal already has a diarisable date or needs an anchor. */
  anchorStatus?: 'absolute' | 'needs-anchor' | 'ready';
  /** v6.37 — plain-language reason the anchor is missing, when it is. */
  anchorNote?: string | null;
  confidence: 'High' | 'Medium' | 'Low';
  citations: AiReviewCitation[];
  verification: string;
  claimGrounding?: AiClaimGrounding;
  rejectedCitations?: number;
};

export type AiDeadlinesResult = {
  proposals: AiDeadlineProposal[];
  documentsReviewed: number;
  omittedDocuments: string[];
  totalChars: number;
  parseError: boolean;
  grounding?: AiGroundingReport;
};

// Version 6.32 — typed facts for a per-matter register. Like deadlines, these
// are PROPOSALS: the advocate accepts a row before it is stored.
export type AiFactType = 'Monetary amount' | 'Location' | 'Party' | 'Reference' | 'Obligation';

export type AiExtractedFact = {
  id: string;
  type: AiFactType;
  label: string;
  /** The exact wording in the source passage. */
  rawValue: string;
  /** A careful normalization, never a guess or a conversion. */
  normalizedValue: string | null;
  currency: string | null;
  period: string | null;
  needsReview: boolean;
  confidence: 'High' | 'Medium' | 'Low';
  citations: AiReviewCitation[];
  verification: string;
  claimGrounding?: AiClaimGrounding;
  rejectedCitations?: number;
};

export type AiFactsResult = {
  facts: AiExtractedFact[];
  documentsReviewed: number;
  omittedDocuments: string[];
  totalChars: number;
  parseError: boolean;
  grounding?: AiGroundingReport;
};

// Version 6.33 — a cited agreement drafted from the whole matter. The plain
// `text` is the insertable draft; `clauses` is the read-only source map.
export type AiAgreementClause = {
  id: string;
  heading: string | null;
  text: string;
  /** document = grounded in cited passages; advice/user-instruction = not. */
  source: 'document' | 'advice' | 'user-instruction';
  citations: AiReviewCitation[];
  verification: string;
  claimGrounding?: AiClaimGrounding;
  rejectedCitations?: number;
};

export type AiAgreementResult = {
  title: string;
  parties: string;
  clauses: AiAgreementClause[];
  openItems: string[];
  verificationNote: string;
  text: string;
  documentsReviewed: number;
  omittedDocuments: string[];
  totalChars: number;
  parseError: boolean;
  scopeLabel: string;
  grounding?: AiGroundingReport;
};

// Version 6.34 — the same cited section map, generalised beyond agreements.
// Affidavits, pleas, notices and motions use exactly the same provenance rules;
// only the required structure and verification checklist change.
export const AI_DOCUMENT_KINDS = [
  'Agreement',
  'Affidavit',
  'Plea agreement',
  'Letter',
  'Notice',
  'Motion',
  'Other legal document',
] as const;
export type AiDocumentKind = (typeof AI_DOCUMENT_KINDS)[number];

export type AiDocumentDraftResult = AiAgreementResult & { kind: AiDocumentKind };

export type AiRequestBody = {
  action: 'summarize' | 'draft' | 'research' | 'chat' | 'refine' | 'review' | 'deadlines' | 'facts' | 'draft-agreement' | 'draft-document';
  /** v6.35 — set only by the supervised agent; the API refuses provider calls without it. */
  viaAgent?: boolean;
  documentId: string;
  /** Version 6.34 — structure to use for `draft-document`. */
  documentKind?: AiDocumentKind;
  /** draft brief / research question / chat message */
  prompt?: string;
  /** highlighted passage captured with its editor anchor (Version 6.27) */
  selection?: string;
  /** refine mode: improve | formal | grammar | shorten */
  mode?: string;
  /** 'whole' | 'selection' — which part of the document to summarise */
  target?: string;
  /** chat conversation so far (oldest first) */
  history?: AiChatTurn[];
};

export type AiStatus = {
  configured: boolean;
  model: string;
  provider?: 'gemini' | 'openrouter' | null;
  providers?: { gemini: boolean; openrouter: boolean };
};

export type AiAnswer = {
  text: string;
  model: string;
  provider?: 'gemini' | 'openrouter';
  review?: AiReviewResult;
  deadlines?: AiDeadlinesResult;
  facts?: AiFactsResult;
  agreement?: AiAgreementResult;
  documentDraft?: AiDocumentDraftResult;
};

export function aiStatus(): Promise<AiStatus> {
  return mmgFetch(null, '/api/ai/gemini');
}

export function askGemini(userId: string, body: AiRequestBody, signal?: AbortSignal): Promise<AiAnswer> {
  return mmgFetch(userId, '/api/ai/gemini', { method: 'POST', body: JSON.stringify(body), signal });
}

/** Version 6.30 — an aborted fetch is a deliberate Stop, not a provider error. */
export function isCancelledRequest(err: unknown): boolean {
  return Boolean(err) && (err as { name?: string }).name === 'AbortError';
}

/** Version 6.28 — the marker's explicit AI consent for a confidential document. */
export function setDocumentAiOptIn(
  userId: string,
  documentId: string,
  enabled: boolean
): Promise<{ document: import('@/lib/mmg-types').FullDocument }> {
  return mmgFetch(userId, `/api/documents/${documentId}/ai-opt-in`, {
    method: 'POST',
    body: JSON.stringify({ enabled }),
  });
}

// The applied receipt — Version 6.8. The suggestion itself is audited on the
// server when Gemini answers; THIS tiny note is filed when the writer
// actually accepts it (Insert / Replace selection / a chat answer landing).
// Together the two rows tell the whole story in the audit trail: who asked
// the AI for what, and which suggestions became real words in the document.
// Fire-and-forget: if the note fails, the autosave's own audit row still
// records the change itself.
export function notifyAiApplied(userId: string, documentId: string, mode: 'insert' | 'replace' | 'panel' | 'approve' | 'reject', chars: number): void {
  void mmgFetch(userId, '/api/ai/gemini', {
    method: 'POST',
    body: JSON.stringify({ action: 'applied', documentId, mode, chars }),
  }).catch(() => undefined);
}

// ── Version 6.19 — BILLING: the per-client ledger and the firm snapshot ─────
// Money doors: GET ledger + rate + expenses + firm summary are manager-and-up
// (canSeeBilling); logging HOURS is a staff floor (every account except
// guests records the hours they worked). The server re-checks everything.

// The preset cost buckets the Add-cost form offers. The server validates
// against the same list (COURT_FILING | LAND_REGISTRY | ADMINISTRATIVE |
// TRAVEL | OTHER).
export const BILLING_EXPENSE_TYPES = [
  { value: 'COURT_FILING', label: 'Court filing' },
  { value: 'LAND_REGISTRY', label: 'Land registry fee' },
  { value: 'ADMINISTRATIVE', label: 'Administrative' },
  { value: 'TRAVEL', label: 'Travel' },
  { value: 'OTHER', label: 'Other' },
] as const;

export function fetchClientBilling(userId: string, clientId: string): Promise<ClientBillingData> {
  return mmgFetch(userId, `/api/clients/${clientId}/billing`);
}

// New helper to fetch ARO estimate for a matter
export function fetchAroEstimate(userId: string, matterId: string) {
  return mmgFetch(userId, `/api/aro/calculate?matterId=${matterId}`);
}

// Fetch ARO estimates for all visible matters
export function fetchAllAroEstimates(userId: string) {
  return mmgFetch(userId, `/api/aro/calculateAll`);
}

export function setClientRate(
  userId: string,
  clientId: string,
  hourlyRate: number | null
): Promise<{ ok: boolean; hourlyRate: number | null }> {
  return mmgFetch(userId, `/api/clients/${clientId}/billing`, { method: 'PATCH', body: JSON.stringify({ hourlyRate }) });
}

export function logHours(
  userId: string,
  clientId: string,
  body: {
    date: string;
    hours?: number;
    minutes?: number;
    description?: string;
    matterId?: string | null;
    hourlyAgreementId?: string | null;
    hourlyRateId?: string | null;
  }
): Promise<{
  entry: {
    id: string;
    date: string;
    hours: number;
    minutes: number | null;
    description: string | null;
    matterId: string | null;
  };
}> {
  return mmgFetch(userId, `/api/clients/${clientId}/billing`, { method: 'POST', body: JSON.stringify({ kind: 'time', ...body }) });
}

export function addClientExpense(
  userId: string,
  clientId: string,
  body: { type: string; description?: string; amount: number; date: string }
): Promise<{ expense: ClientExpenseRow }> {
  return mmgFetch(userId, `/api/clients/${clientId}/billing`, { method: 'POST', body: JSON.stringify({ kind: 'expense', ...body }) });
}

export function deleteBillingEntry(
  userId: string,
  clientId: string,
  kind: 'time' | 'expense',
  id: string
): Promise<{ ok: boolean }> {
  return mmgFetch(userId, `/api/clients/${clientId}/billing?kind=${kind}&id=${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// v6.21 — edit a billing row in place. Fields absent from the body stay
// untouched; the server re-checks the floor (managers any row, lower staff
// their own time rows) and writes the BILLING_ENTRY_EDITED audit line.
// rateAtEntry is immutable — the server never accepts a rate here.
export function editBillingEntry(
  userId: string,
  clientId: string,
  kind: 'time' | 'expense',
  id: string,
  body: { date?: string; hours?: number; minutes?: number; description?: string | null; type?: string; amount?: number }
): Promise<{ ok: boolean; changed: boolean }> {
  return mmgFetch(userId, `/api/clients/${clientId}/billing`, { method: 'PUT', body: JSON.stringify({ kind, id, ...body }) });
}

export function fetchBillingSummary(userId: string): Promise<BillingSummaryData> {
  return mmgFetch(userId, '/api/billing');
}

// ── Version 6.43 — Payment/Deposit ledger and explicit applications ──────────
export type DepositInput = {
  amount: number;
  receivedAt: string;
  method?: string | null;
  reference?: string | null;
  notes?: string | null;
  matterId?: string | null;
  kind?: 'deposit' | 'refund';
};

export function createClientDeposit(
  userId: string,
  clientId: string,
  body: DepositInput
): Promise<{ deposit: ClientDepositRow }> {
  return mmgFetch(userId, `/api/clients/${clientId}/deposits`, { method: 'POST', body: JSON.stringify(body) });
}

export function correctClientDeposit(
  userId: string,
  clientId: string,
  depositId: string,
  body: Partial<DepositInput>
): Promise<{ deposit: ClientDepositRow; changed: boolean }> {
  return mmgFetch(userId, `/api/clients/${clientId}/deposits`, {
    method: 'PATCH',
    body: JSON.stringify({ depositId, ...body }),
  });
}

export function deleteClientDeposit(userId: string, clientId: string, depositId: string): Promise<{ ok: boolean }> {
  return mmgFetch(userId, `/api/clients/${clientId}/deposits?depositId=${encodeURIComponent(depositId)}`, {
    method: 'DELETE',
  });
}

export function applyDeposit(
  userId: string,
  body: { depositId: string; clientExpenseId: string; amount: number; notes?: string | null }
): Promise<{ application: { id: string } }> {
  return mmgFetch(userId, '/api/billing/deposits/apply', { method: 'POST', body: JSON.stringify(body) });
}

export function unapplyDeposit(
  userId: string,
  applicationId: string,
  reason?: string | null
): Promise<{ application: { id: string } }> {
  return mmgFetch(userId, '/api/billing/deposits/apply', {
    method: 'PATCH',
    body: JSON.stringify({ applicationId, reason }),
  });
}

// ── Version 6.43 — invoices ──────────────────────────────────────────────────
export function fetchClientInvoices(
  userId: string,
  clientId: string
): Promise<{ invoices: InvoiceRow[] }> {
  return mmgFetch(userId, `/api/clients/${clientId}/invoices`);
}

export function createInvoice(
  userId: string,
  clientId: string,
  body: { from: string; to: string; matterId?: string | null; notes?: string | null }
): Promise<{ invoice: InvoiceRow }> {
  return mmgFetch(userId, `/api/clients/${clientId}/invoices`, { method: 'POST', body: JSON.stringify(body) });
}

export function patchInvoice(
  userId: string,
  invoiceId: string,
  action: 'SEND' | 'CANCEL'
): Promise<{ invoice: InvoiceRow }> {
  return mmgFetch(userId, `/api/billing/invoices/${invoiceId}`, {
    method: 'PATCH',
    body: JSON.stringify({ action }),
  });
}

// ── Version 6.43 — department directory ─────────────────────────────────────
export function fetchDepartments(userId: string): Promise<{ departments: DepartmentRow[] }> {
  return mmgFetch(userId, '/api/departments');
}

export function createDepartment(userId: string, name: string): Promise<{ department: DepartmentRow }> {
  return mmgFetch(userId, '/api/departments', { method: 'POST', body: JSON.stringify({ name }) });
}

export function patchDepartment(
  userId: string,
  body: { id: string; name?: string; active?: boolean }
): Promise<{ department: DepartmentRow; changed?: boolean }> {
  return mmgFetch(userId, '/api/departments', { method: 'PATCH', body: JSON.stringify(body) });
}

export function deleteDepartment(
  userId: string,
  id: string
): Promise<{ ok: boolean; archived: boolean; message?: string }> {
  return mmgFetch(userId, `/api/departments?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// v6.22 — the billing dialog's "Recent clients" strip: the three client
// folders the signed-in user stood in most recently. Ids + names + visit
// times; the dialog maps them onto its billing summary rows for figures.
export function fetchRecentBillingClients(userId: string): Promise<RecentBillingClientsData> {
  return mmgFetch(userId, '/api/billing/recent');
}

// v6.22 — the drive view stamps this fire-and-forget on arriving anywhere
// inside a client's folder. Failure is swallowed by the caller: a recents
// hiccup must never disturb the wall.
export function recordClientVisit(userId: string | null, clientId: string): Promise<{ ok: boolean }> {
  return mmgFetch(userId, `/api/clients/${clientId}/visit`, { method: 'POST' });
}
