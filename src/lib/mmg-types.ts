// Shared types for the MGG Drive client.

// The safe account shape: everything EXCEPT the password hash, plus
// hasPassword so the UI can tell a Google-only account apart (Version 6.2).
export interface LexUser {
  id: string;
  name: string;
  email: string;
  role: number;
  isClient: boolean;
  hasPassword?: boolean;
  createdAt: string;
}

export interface DocStub {
  id: string;
  title: string;
  isConfidential: boolean;
  // Version 6.17 — WHO marked it confidential. While the flag is on, this
  // user and the admin are the only eyes on the document.
  confidentialById: string | null;
  // Version 6.28 — explicit, audited marker consent for AI on marked material.
  aiOptInById: string | null;
  aiOptInAt: string | null;
  templateKey: string | null;
  matterId: string;
  // Which folder inside the matter holds this document. Null = matter root.
  folderId: string | null;
  // Version 6.5 — an UPLOADED file (client intake). Null = written in the
  // editor; set = the editor shows a download card instead of the text surface.
  fileName: string | null;
  fileType: string | null;
  fileSize: number | null;
  createdAt: string;
  updatedAt: string;
}

// A folder row exactly as the API returns it: FLAT, one level, with a parentId
// pointing at its parent folder (or null for top-level in the matter).
// The tree shape is built in the browser by buildFolderTree() in folder-tree.ts.
export interface LexFolder {
  id: string;
  name: string;
  matterId: string;
  parentId: string | null;
  createdAt: string;
}


interface LexMatter {
  id: string;
  name: string;
  reference: string;
  clientId: string;
  documents: DocStub[];
  folders: LexFolder[];
  // Version 6.40 — access and fee-editing decisions need the responsible
  // advocate. createdBy is shown for context; neither changes the reference.
  responsibleUser?: { id: string; name: string } | null;
  createdBy?: { id: string; name: string } | null;
}

export interface LexClient {
  id: string;
  name: string;
  industry: string | null;
  matters: LexMatter[];
}

export interface AuditRow {
  id: string;
  actorName: string;
  actorRole: number;
  action: string;
  targetTitle: string;
  detail: string | null;
  createdAt: string;
}

// One per-resource share, as the API returns it to managers. userName is the
// grantee; grantedBy records who authorized the share.
export interface GrantRow {
  id: string;
  userId: string;
  userName: string;
  calendarEventId?: string | null;
  clientId?: string | null;
  matterId?: string | null;
  folderId: string | null;
  documentId: string | null;
  permission?: string | null;
  expiresAt?: string | null;
  invitedBy?: string | null;
  grantedBy: string;
  createdAt: string;
}

// GET /api/invites/accept — the public, id-free description of a claim link.
// It is safe to show before the guest sets a password: no user, grant, client
// or document ids ever ride along.
export interface InviteDetails {
  token: string;
  email: string;
  resourceLabel: string;
  permissionLabel: string;
  invitedBy: string;
  expiresAt: string | null;
  accepted: boolean;
  needsSetup: boolean;
  message: string | null;
}

// GET /api/bootstrap — a guest's live invitations. The label comes from safe
// client/matter/folder/calendar data; a confidential document is never titled.
export interface GuestInvitationRow {
  id: string;
  resourceType: string;
  resourceLabel: string;
  permission: string;
  expiresAt: string | null;
  invitedBy: string | null;
  grantedBy: string;
  createdAt: string;
}

// Version 6.10 — one row of a document's audience, from
// GET /api/documents/[id]/people. "how" says WHY the person can open the
// document: their role alone, a share of this exact document, or a share of
// a folder that reaches it. grantId rides on share rows so a manager can
// revoke exactly that share; grantedByName records who authorized it.
export interface DocumentPersonRow {
  id: string;
  name: string;
  email: string;
  role: number;
  isClient: boolean;
  how: 'role' | 'document-share' | 'folder-share' | 'matter-share' | 'client-share';
  grantId: string | null;
  grantedByName: string | null;
}

// Version 5 — one bell row, addressed to the signed-in account.
export interface NotificationRow {
  id: string;
  type: 'ROLE_CHANGED' | 'DELETION_REQUESTED' | 'DELETION_RESOLVED' | string;
  message: string;
  read: boolean;
  createdAt: string;
  // Version 6.43 — click-through metadata. actionUrl is an in-app hint such as
  // "/calendar?event=..." or "/billing?client=..."; targetType/targetId are the
  // stable object identity the shell follows.
  targetType?: string | null;
  targetId?: string | null;
  actionUrl?: string | null;
}

// Version 4 — one row of the owner's deletion approval inbox.
export interface DeletionRequestRow {
  id: string;
  targetId: string;
  targetName: string;
  requestedBy: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | string;
  resolvedBy: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

// Version 6.5 — the same inbox, file-and-folder side. context says WHERE the
// target lives ("JAMB-001 — Mombasa Port Concession Dispute"); the list needs
// no relations because the title was snapshotted when the request was filed.
export interface ContentDeletionRequestRow {
  id: string;
  targetType: 'DOCUMENT' | 'FOLDER' | 'CALENDAR_EVENT' | string;
  targetId: string;
  targetTitle: string;
  context: string | null;
  requestedBy: string;
  /** Calendar deletions link to the RecycleBatch so review can restore or finally delete it. */
  batchId?: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | string;
  resolvedBy: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

// ── Next build round — calendar, court directory, work material, billing ────
export type CalendarEventKind = 'ACTUAL' | 'PREP';
export type CalendarEventStatus = 'SCHEDULED' | 'COMPLETED' | 'MISSED';
export type WorkMaterialStatus = 'NONE' | 'ADDED' | 'NOT_NEEDED' | 'CHECKED';
export type DraftChargeStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface CalendarPersonStub {
  id: string;
  name: string;
}

export interface CourtHearingLinkRow {
  id: string;
  courtId: string;
  officialName: string;
  platform: string | null;
  url: string;
  lastCheckedAt: string | null;
  lastCheckedBy: string | null;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CourtDirectoryRow {
  id: string;
  name: string;
  location: string | null;
  createdAt: string;
  updatedAt: string;
  links: CourtHearingLinkRow[];
}

export interface WorkMaterialRow {
  id: string;
  calendarEventId: string;
  documentId: string | null;
  folderId: string | null;
  document: { id: string; title: string; matterId: string } | null;
  folder: {
    id: string;
    name: string;
    matterId: string;
    parentId: string | null;
    documentCount?: number;
    documents?: Array<{ id: string }>;
    matter?: { id: string; reference: string; name: string; client: { id: string; name: string } };
  } | null;
  addedBy: string;
  addedById: string | null;
  addedAt: string;
  note: string | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
}

export interface DraftChargeRow {
  id: string;
  calendarEventId: string | null;
  clientId: string;
  departmentId: string | null;
  expenseType: string;
  amount: number;
  // Version 6.42 — the immutable ARO/rule figure behind the proposal.
  calculatedAmount: number | null;
  receiptAmount: number | null;
  source: string;
  status: DraftChargeStatus;
  note: string | null;
  createdBy: string;
  createdAt: string;
  resolvedBy: string | null;
  resolvedAt: string | null;
  // Version 6.42 — null means the figure still equals the rule estimate.
  adjustedBy: string | null;
  adjustedAt: string | null;
  adjustmentReason: string | null;
  client: { id: string; name: string } | null;
  department: { id: string; name: string } | null;
  calendarEvent: {
    id: string;
    title: string;
    date: string;
    status?: CalendarEventStatus;
    kind?: CalendarEventKind;
    completionProposedAt?: string | null;
    completionProposedBy?: string | null;
    completionConfirmedAt?: string | null;
    completionConfirmedBy?: string | null;
    needsWorkNote?: string | null;
  } | null;
  // Version 6.40 — calculator drafts ride the same approval gate. The line
  // keeps its citation on the ledger when a human approves it.
  matter?: { id: string; reference: string; name: string } | null;
  costLine?: { id: string; label: string; citation: string | null; amount: number } | null;
}

// ── Version 6.41 — controlled reference data and compliance holds ────────────
export interface BillingRuleRow {
  id: string;
  ruleSetId: string | null;
  departmentId: string | null;
  department: { id: string; name: string } | null;
  eventType: string;
  expenseType: string;
  feeCode: string | null;
  defaultAmount: number;
  source: string | null;
  citation: string | null;
  effectiveFrom: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  lastCheckedAt: string | null;
  active: boolean;
  createdAt: string;
}

export interface BillingRuleSetRow {
  id: string;
  name: string;
  version: string;
  source: string | null;
  effectiveFrom: string | null;
  active: boolean;
  approvedBy: string;
  approvedAt: string;
  lastCheckedAt: string | null;
  notes: string | null;
  createdAt: string;
  rules: BillingRuleRow[];
}

export interface HolidayConfirmationRow {
  id: string;
  year: number;
  confirmedAt: string;
  source: 'GAZETTE' | 'MOON_SIGHTING';
  checkedBy: string;
  checkedById: string | null;
  checkedAt: string;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LegalHoldRow {
  id: string;
  targetType: 'CLIENT' | 'MATTER' | 'FOLDER' | 'DOCUMENT' | 'CALENDAR_EVENT' | 'RECYCLE_BATCH';
  targetId: string;
  targetLabel: string;
  batchId: string | null;
  reason: string;
  active: boolean;
  placedBy: string;
  placedById: string | null;
  placedAt: string;
  liftedBy: string | null;
  liftedById: string | null;
  liftedAt: string | null;
  liftReason: string | null;
}

// ── Version 6.40 — MGG's ARO-guided matter fee estimator ─────────────────────
export interface AroRuleRow {
  id: string;
  ruleSetId: string;
  code: string;
  schedule: string | null;
  paragraph: string | null;
  label: string;
  category: string;
  transactionType: string | null;
  courtLevel: string | null;
  side: string | null;
  appliesWhen: string;
  basis: string;
  valueFrom: number | null;
  valueTo: number | null;
  fixedAmount: number;
  ratePercent: number | null;
  minAmount: number | null;
  maxAmount: number | null;
  multiplier: number;
  unit: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AroRuleSetRow {
  id: string;
  name: string;
  version: string;
  source: string | null;
  effectiveFrom: string | null;
  verified: boolean;
  active: boolean;
  approvedBy: string | null;
  approvedAt: string | null;
  lastCheckedAt: string | null;
  notes: string | null;
  createdAt: string;
  rules: AroRuleRow[];
}

export interface MatterFeeProfileRow {
  id: string;
  matterId: string;
  ruleSetId: string | null;
  ruleSet: { id: string; name: string; version: string; verified: boolean; source: string } | null;
  schedule: string | null;
  transactionType: string | null;
  courtLevel: string | null;
  courtName: string | null;
  side: string | null;
  basis: string | null;
  subjectValue: number | null;
  annualRent: number | null;
  debtAmount: number | null;
  securedAmount: number | null;
  termYears: number | null;
  defended: boolean;
  vatApplicable: boolean;
  agreedFee: number | null;
  expectedAttendances: number;
  expectedMentions: number;
  expectedHearings: number;
  // Version 6.45 — Schedule 5 alternative bases and the Part II worksheet.
  billingBasis: string | null;
  partIiWorksheet: string | null;
  electionInWriting: boolean;
  electionReference: string | null;
  assumptions: string | null;
  notes: string | null;
  createdBy: string;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Version 6.45 — the derived answer to "can this profile be quoted from?". */
export interface ProfileCompletenessRow {
  state: 'MISSING' | 'NEEDS_CONFIGURATION' | 'COMPLETE';
  missing: string[];
  schedule: string | null;
  transactionType: string | null;
  criminal: boolean;
  billingBasis: string | null;
}

export interface MatterHourlyRateRow {
  id: string;
  agreementId: string;
  label: string;
  userId: string | null;
  user: { id: string; name: string } | null;
  hourlyRate: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdAt: string;
}

export interface MatterHourlyAgreementRow {
  id: string;
  matterId: string;
  basis: string;
  agreementReference: string;
  writtenAgreement: boolean;
  signedByName: string | null;
  signedAt: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  notes: string | null;
  active: boolean;
  createdBy: string;
  createdById: string | null;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string;
  rates: MatterHourlyRateRow[];
}

/** Version 6.45 — the statutory Part II factors and the separately chargeable
 *  item quantities. The instruction fee is a human assessment. */
export interface PartIiWorksheetRow {
  careLabour: string;
  papers: string;
  importance: string;
  value: string;
  partyInterests: string;
  complexity: string;
  otherCircumstances: string;
  instructionFee: number | null;
  assessedBy?: string;
  assessedAt?: string;
  quantities: {
    drawing: number;
    engrossing: number;
    fairCopying: number;
    perusing: number;
    attendanceQuarterHours: number;
    telephoneQuarterHours: number;
    timeQuarterHours: number;
    letters: number;
    letterFolios: number;
    receivingLetters: number;
    receivingLetterFolios: number;
    formalOpinion: number | null;
    journeyDays: number;
    journeyHours: number;
  };
}

export interface MatterCostLineRow {
  id: string;
  matterId: string;
  profileId: string | null;
  calendarEventId: string | null;
  ruleId: string | null;
  rule: { id: string; code: string; label: string; schedule: string | null; paragraph: string | null } | null;
  draftCharge: { id: string; status: DraftChargeStatus } | null;
  source: 'RULE' | 'MANUAL' | 'CALENDAR';
  kind: string;
  label: string;
  citation: string | null;
  quantity: number;
  unitAmount: number;
  calculatedAmount: number;
  amount: number;
  humanAdjusted: boolean;
  adjustedBy: string | null;
  adjustedAt: string | null;
  adjustmentReason: string | null;
  date: string | null;
  status: 'PROVISIONAL' | 'PENDING' | 'APPROVED' | 'REJECTED';
  expenseType: string;
  notes: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface MatterBillingSummary {
  forecast: number;
  overdueForecast: number;
  awaitingConfirmation: number;
  readyToApprove: number;
  manualProposal: number;
  posted: number;
  unbilled: number;
  depositApplied: number;
  amountDue: number;
  depositsOnMatter: number;
  depositsOnAccount: number;
  invoiceCount: number;
}

export interface MatterFeesData {
  /** Server-computed: true only when this user may change the figures. */
  canEdit: boolean;
  profile: MatterFeeProfileRow | null;
  // Version 6.45 — profile presence/configuration, the Part II worksheet and
  // the written Part I agreements, all in the one payload the dialog needs.
  completeness: ProfileCompletenessRow;
  partIiWorksheet: PartIiWorksheetRow | null;
  hourlyAgreements: MatterHourlyAgreementRow[];
  lines: MatterCostLineRow[];
  ruleSets: AroRuleSetRow[];
  totals: { professional: number; disbursements: number; vat: number; total: number };
  warnings?: string[];
  ruleSet?: AroRuleSetRow;
  // Version 6.43 - forecast/deposit visibility for this matter. Null for a
  // role or scope that may not see money.
  billing?: MatterBillingSummary | null;
  // Version 6.44 — the diary quantities folded into the next estimate.
  events?: {
    used: number;
    attendance: number;
    mention: number;
    filing: number;
    drawing: number;
    total: number;
  };
}

// Version 6.5 — one diary date on the firm calendar, with the labels that say
// WHERE it came from. Exactly one of client/folder/document is non-null.
// The next-build-round fields are always present in API responses (defaults
// come from the schema); older callers simply ignore them.
export interface CalendarEventRow {
  id: string;
  title: string;
  date: string;
  notes: string | null;
  createdBy: string;
  createdAt: string;
  client: { id: string; name: string } | null;
  folder: {
    id: string;
    name: string;
    matter: { id: string; reference: string; name: string; client: { id: string; name: string } };
  } | null;
  document: {
    id: string;
    title: string;
    matter: { id: string; reference: string; name: string; client: { id: string; name: string } };
  } | null;

  // Actual court/registry date (deep red) or prep date (deep teal).
  kind: CalendarEventKind;
  /** Business event type for the advisory hint and billing default. */
  eventType: string;
  legalHold: boolean;
  allDay: boolean;
  startTime: string | null; // Nairobi "HH:mm"
  status: CalendarEventStatus;
  // Version 6.43 — the assignee proposes completion; Owner/Admin confirms.
  completionProposedBy: string | null;
  completionProposedById: string | null;
  completionProposedAt: string | null;
  completionConfirmedBy: string | null;
  completionConfirmedById: string | null;
  completionConfirmedAt: string | null;
  needsWorkNote: string | null;
  needsWorkBy: string | null;
  needsWorkAt: string | null;
  assignedToId: string | null;
  assignedTo: CalendarPersonStub | null;
  departmentId: string | null;
  department: { id: string; name: string } | null;
  parentEventId: string | null;
  parentEvent: { id: string; title: string; date: string; kind: CalendarEventKind } | null;
  /** Set only on automatic prep dates; null means the prep date was entered by hand. */
  prepLeadDays: number | null;
  prepEvents: {
    id: string;
    title: string;
    date: string;
    kind: CalendarEventKind;
    status: CalendarEventStatus;
    notes: string | null;
    prepLeadDays: number | null;
  }[];

  // Virtual hearing directory. meetingUrl is null to anyone who may not see it.
  courtId: string | null;
  court: { id: string; name: string; location: string | null } | null;
  hearingLinkId: string | null;
  hearingLink: CourtHearingLinkRow | null;
  meetingUrl: string | null;
  meetingUrlEdited: boolean;

  // Work material / matter-file check.
  requiresWorkMaterial: boolean;
  workMaterialStatus: WorkMaterialStatus;
  notNeededReason: string | null;
  notNeededBy: string | null;
  notNeededAt: string | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
  workMaterials: WorkMaterialRow[];

  // Version 6.43 — the ARO draft this date owns. Present only for a role that
  // may see billing; absent (not empty) for everyone else.
  draftCharges?: {
    id: string;
    status: string;
    source: string;
    amount: number;
    calculatedAmount: number | null;
    expenseType: string;
    note: string | null;
    adjustedAt: string | null;
    adjustmentReason: string | null;
    createdAt: string;
  }[];

  // Physical file reconciliation.
  physicalFileRef: string | null;
  reconciled: boolean | null;
  reconciledBy: string | null;
  reconciledAt: string | null;
  mismatchNote: string | null;
}

// GET /api/owner-dashboard — every event with the oversight labels attached.
export interface OwnerDashboardEventRow extends CalendarEventRow {
  clientName: string | null;
  matterLabel: string | null;
  /** True when the owner has challenged a "not needed" mark on this date. */
  challengedNotNeeded: boolean;
}

export interface OwnerDashboardData {
  events: OwnerDashboardEventRow[];
  counts: {
    total: number;
    needsAttention: number;
    added: number;
    notNeeded: number;
    verified: number;
    overdue: number;
  };
  draftCharges: {
    total: number;
    pending: number;
    approved: number;
    rejected: number;
    recent: DraftChargeRow[];
  };
}

// Version 6.32 — one lawyer-accepted fact stored in a per-matter register.
// It keeps the source words and citation so the value never loses its trail.
export interface MatterFactRow {
  id: string;
  matterId: string;
  sourceDocumentId: string | null;
  type: string;
  label: string;
  rawValue: string;
  normalizedValue: string | null;
  currency: string | null;
  period: string | null;
  confidence: string;
  citationPassageId: string | null;
  sourceQuote: string | null;
  verification: string | null;
  notes: string | null;
  acceptedBy: string;
  acceptedAt: string;
  sourceDocument: { id: string; title: string } | null;
  /** v6.37 — set when another accepted row has the same label but a different value. */
  conflictWithValue?: string | null;
}

// Version 6.19 — BILLING. One logged-hours row: hours a staff member worked
// for a client on one all-day date (noon-UTC storage). rateAtEntry snapshots
// the client's rate at logging time; loggedById lets the server offer
// "remove my own entry" to staff below manager.
export interface TimeEntryRow {
  id: string;
  date: string;
  hours: number;
  minutes: number | null;
  description: string | null;
  rateAtEntry: number | null;
  loggedBy: string;
  loggedById: string | null;
  createdAt: string;
  // Version 6.45 — matter attribution and the written Part I rate snapshot.
  matterId: string | null;
  matter: { id: string; reference: string; name: string } | null;
  hourlyAgreementId: string | null;
  hourlyAgreement: { id: string; agreementReference: string } | null;
  hourlyRateId: string | null;
  hourlyRate: { id: string; label: string; hourlyRate: number } | null;
  invoiceId: string | null;
}

// Version 6.19 — one charged-through disbursement (court filing, land
// registry fee, administrative cost, travel). type is one of the preset
// buckets the Add-cost form offers.
export interface ClientExpenseRow {
  id: string;
  date: string;
  type: string;
  description: string | null;
  amount: number;
  matterId: string | null;
  matter: { id: string; reference: string; name: string } | null;
  addedBy: string;
  addedById: string | null;
  createdAt: string;
  // Version 6.43 — invoice and deposit state of this posted charge.
  invoiceId: string | null;
  invoiceNumber: string | null;
  invoicedAt: string | null;
  invoiceStatus: string | null;
  depositApplied: number;
  balance: number;
  depositApplications: Array<
    DepositApplicationRow & {
      deposit: {
        id: string;
        receivedAt: string;
        reference: string | null;
        amount: number;
        method: string | null;
      };
    }
  >;
}

export interface DepositApplicationRow {
  id: string;
  depositId: string;
  clientExpenseId: string | null;
  amount: number;
  appliedAt: string;
  appliedBy: string;
  appliedById: string | null;
  notes: string | null;
  reversedAt: string | null;
  reversedBy: string | null;
  reversalReason: string | null;
  clientExpense?: {
    id: string;
    description: string | null;
    type: string;
    date: string;
  } | null;
}

export interface ClientDepositRow {
  id: string;
  clientId: string;
  matterId: string | null;
  matter: { id: string; reference: string; name: string } | null;
  amount: number;
  receivedAt: string;
  method: string | null;
  reference: string | null;
  notes: string | null;
  createdBy: string;
  createdById: string | null;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string;
  applied: number;
  available: number;
  applications: DepositApplicationRow[];
}

export interface InvoiceRow {
  id: string;
  number: string;
  from: string;
  to: string;
  totalFees: number;
  totalCosts: number;
  depositApplied: number;
  amountDue: number;
  status: string;
  createdAt: string;
  createdBy: string;
  sentAt: string | null;
  sentBy: string | null;
}

// GET /api/clients/[id]/billing — the client's whole ledger, managers and up.
export interface ClientBillingData {
  client: { id: string; name: string; hourlyRate: number | null };
  entries: TimeEntryRow[];
  expenses: ClientExpenseRow[];
  deposits: ClientDepositRow[];
  invoices: InvoiceRow[];
  matters: Array<{
    id: string;
    reference: string;
    name: string;
    // Version 6.45 — enough to decide whether logging time needs a written
    // Part I agreement and which rate applies.
    feeProfile: { billingBasis: string | null; schedule: string | null; transactionType: string | null } | null;
    hourlyAgreements: Array<{
      id: string;
      agreementReference: string;
      writtenAgreement: boolean;
      signedByName: string | null;
      signedAt: string | null;
      effectiveFrom: string;
      effectiveTo: string | null;
      rates: Array<{
        id: string;
        label: string;
        hourlyRate: number;
        userId: string | null;
        effectiveFrom: string;
        effectiveTo: string | null;
      }>;
    }>;
  }>;
  draftSummary: {
    forecast: number;
    overdueForecast: number;
    awaitingConfirmation: number;
    readyToApprove: number;
    manualProposal: number;
    notBillable: number;
    posted: number;
  };
  // Version 6.43 — the queue of posted charges that still need an invoice, and
  // the gross/remaining figures for charges already invoiced.
  unbilled: { count: number; amount: number };
  postedCharges: { count: number; amount: number; balance: number };
  totals: {
    hours: number;
    fees: number;
    costs: number;
    total: number;
    depositAvailable: number;
    depositApplied: number;
    amountDue: number;
  };
}

// GET /api/billing — the firm-wide snapshot behind the drive's Billing
// button, ordered by billable value. Recycled clients never appear.
export interface BillingSummaryRow {
  id: string;
  name: string;
  hourlyRate: number | null;
  hours: number;
  fees: number;
  costs: number;
  total: number;
  // Version 6.44 — scheduled/incurred drafts are visible before approval, so a
  // client with only forecast work no longer disappears from the firm view.
  forecast: number;
  incurred: number;
  readyToApprove: number;
  proposed: number;
  // Version 6.43 — deposit money already received and the net amount due.
  depositAvailable: number;
  depositApplied: number;
  amountDue: number;
}

export interface BillingSummaryData {
  totals: {
    hours: number;
    fees: number;
    costs: number;
    total: number;
    forecast: number;
    incurred: number;
    readyToApprove: number;
    proposed: number;
    depositAvailable: number;
    depositApplied: number;
    amountDue: number;
    clients: number;
    billedClients: number;
  };
  clients: BillingSummaryRow[];
}

// GET /api/billing/recent — the three client folders the CURRENT user stood
// in most recently (v6.22). Ids only here: the dialog maps them onto its
// BillingSummaryRow rows, which carry the actual money figures, so money
// numbers still have exactly one source.
export interface RecentBillingClientsData {
  clients: { id: string; name: string; visitedAt: string }[];
}

export interface DepartmentRow {
  id: string;
  name: string;
  active: boolean;
  createdAt: string;
  counts?: { users: number; calendarEvents: number; billingRules: number; draftCharges: number };
}

export interface BootstrapData {
  users: LexUser[];
  clients: LexClient[];
  // Version 6.43 — the maintained department directory. Active rows feed the
  // pickers; archived rows stay visible in management screens only.
  departments?: DepartmentRow[];
  audit: AuditRow[];
  currentUser: LexUser | null;
  // Populated for managers and owners (they administer shares). Guests receive
  // an empty array — their shares are already APPLIED to clients/folders/docs.
  grants: GrantRow[];
  // Version 5: the bell. Version 4: the owner's deletion inbox (empty for
  // everyone else).
  notifications: NotificationRow[];
  unread: number;
  deletionRequests: DeletionRequestRow[];
  // Guests only: their live invitations and the one calendar date they were
  // invited to. Staff (and the admin) receive neither field.
  guestInvitations?: GuestInvitationRow[];
  calendarEvents?: unknown[];
}

export interface FullDocument extends DocStub {
  content: string;
  matter: {
    id: string;
    name: string;
    reference: string;
    clientId: string;
    client: {
      id: string;
      name: string;
      industry: string | null;
    };
  };
}
