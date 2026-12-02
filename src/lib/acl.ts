// MGG Drive permission engine.
// Shared by the server routes and the UI so both sides always agree.
// Two shapes of rule: exact matches name ONE role; floors admit that role and everyone above.
//
// GUEST (formerly called VIEWER) is the blank-slate role: a guest sees NO
// folder and NO document until a manager or owner explicitly shares one with
// them (see the ResourceGrant table + src/lib/guest-access.ts).
//
// Version 6.40 — MATTER ACCESS. A COMMENTER or EDITOR no longer gets the whole
// drive by role alone. They see matters where they are the responsible advocate
// or hold a live resource grant reaching that matter. MANAGER, OWNER and ADMIN
// keep the drive-wide view: managers are firm partners in this build. Role
// decides WHAT a person may do; matter access decides WHICH matter they may
// do it to.
export const GUEST = 1;
export const COMMENTER = 2;
export const EDITOR = 3;
export const MANAGER = 4;
export const OWNER = 5;
// Version 6.17 — the ADMIN sits ABOVE the owner: the supreme-oversight seat
// (compliance / managing partner). One admin account per firm, created by the
// first-run /setup wizard, password-only (never Google-linked; TOTP is a
// planned addition, not enforced in v6.22). Admins see
// EVERYTHING — confidential documents included — can unmark any document, and
// only an admin can appoint or demote another admin.
export const ADMIN = 6;

export const ROLE_NAMES: Record<number, string> = { 1: 'GUEST', 2: 'COMMENTER', 3: 'EDITOR', 4: 'MANAGER', 5: 'OWNER', 6: 'ADMIN' };

// Floor key: COMMENTER and everyone above may read.
export const canComment = (userRole: number): boolean => userRole >= COMMENTER;
// Floor key: MANAGER and everyone above may see billing.
export const canSeeBilling = (userRole: number): boolean => userRole >= MANAGER;
// Two exact keys: only these roles may delete (=== named keys, not floors).
export const canDeleteDocument = (userRole: number): boolean =>
  userRole === MANAGER || userRole === OWNER || userRole === ADMIN;

// Floor key: EDITOR and above may write document content.
export const canEditFloor = (userRole: number): boolean => userRole >= EDITOR;
// Policy (Version 6.17): a NORMAL document needs the EDITOR floor; a MARKED
// document is marker-only territory — the visibility helpers above decide who
// is even allowed to look, and this floor stays for the general case.
export const canEditDocument = (userRole: number, docIsConfidential: boolean): boolean =>
  docIsConfidential ? canDeleteDocument(userRole) : canEditFloor(userRole);
// Floor key: MANAGER and above manage the access panel — role changes AND
// per-resource shares for guests. One floor, two doors, same key.
export const canManageAccess = (userRole: number): boolean => userRole >= MANAGER;

// ── Version 4: role GOVERNANCE — extended for the ADMIN in 6.17 ────────────
// A MANAGER may run the access panel INSIDE the staff levels below them
// (Guests, Commenters, Editors). Owners reach managers and owners. The ADMIN
// outranks everyone and is the ONLY account that may appoint, touch or
// demote another admin. Exact-key comparisons on the rung NUMBER, same style
// as canDeleteDocument — not floors.
export const canManageUserRole = (requesterRole: number, targetCurrentRole: number): boolean =>
  targetCurrentRole === ADMIN
    ? requesterRole === ADMIN
    : requesterRole === OWNER || requesterRole === ADMIN || targetCurrentRole <= EDITOR;
export const canAssignRole = (requesterRole: number, newRole: number): boolean =>
  newRole === ADMIN
    ? requesterRole === ADMIN
    : requesterRole === OWNER || requesterRole === ADMIN || newRole <= EDITOR;

// Exact key: approval of a manager's deletion request is an OWNER decision —
// the whole point of the Version 4 approval flow. A manager requests; an
// owner (or the admin, who outranks every owner) says yes or no.
export const canApproveDeletions = (userRole: number): boolean => userRole === OWNER || userRole === ADMIN;

// Exact-key check used by the guest share system. A guest is always grant-only.
export const isGuest = (userRole: number): boolean => userRole === GUEST;

// Exact key: only the ADMIN passes the doors that are closed to owners.
export const isAdmin = (userRole: number): boolean => userRole === ADMIN;

// ── Version 6.17: CONFIDENTIAL — MARKER-ONLY VISIBILITY ────────────────────┐
// The 6.2 rule (“hidden below manager, reachable via direct share”) is
// replaced. While a document carries the mark, it is visible to exactly two
// parties: the person who marked it (confidentialById) and an ADMIN. Every
// other account — commenters, editors, managers, owners, guests — is blind
// to it, and every existing share is suspended until it is unmarked. The
// floors (who may MARK at all) are unchanged: managers and owners, plus the
// admin who outranks them.
export const canSeeMarkedDocument = (
  userRole: number,
  userId: string,
  doc: { isConfidential: boolean; confidentialById?: string | null }
): boolean => !doc.isConfidential || userRole === ADMIN || doc.confidentialById === userId;

// Clearing the mark is the marker’s decision; an admin may also clear it
// (supreme oversight is never silent — the unmark is audited). Another
// manager cannot: they cannot even see the document while it is marked.
export const canUnmarkConfidential = (
  userRole: number,
  userId: string,
  doc: { isConfidential: boolean; confidentialById?: string | null }
): boolean => doc.confidentialById === userId || userRole === ADMIN;

// ── Version 6.2: CONFIDENTIAL VISIBILITY — the flag now HIDES, not just locks ┐
// Until now a confidential document was only harder to EDIT (managers and
// owners); every staff role could still see it. The law-firm rule from
// Version 6.2 is stricter:
//
//   A confidential document is INVISIBLE to everyone below MANAGER unless a
//   manager or owner shared THAT document with them directly. Managers and
//   owners always see every confidential document — owners are the
//   guarantee, managers need the reach to run the share system.
//
// Three consequences worth saying in plain words:
//   - a FOLDER share never carries a confidential document (that rule existed
//     for guests since Version 5; it now covers staff grants too);
//   - SHARING a document never clears its confidential flag — access and the
//     flag are independent things (the flag marks the paper; the grant opens
//     the door);
//   - the flag itself is managed by managers and owners (same floor as the
//     access panel) — an editor cannot mark a document confidential and
//     accidentally lock everyone out of their own work.
// hasDirectGrant is TRUE when a ResourceGrant row points at THIS document
// for THIS user (folder grants are decided before this key is asked).
export const canToggleConfidential = (userRole: number): boolean => userRole >= MANAGER;

// ── Next build round — calendar, work material, directory and billing ────────
// The master calendar is the Owner's day-to-day firm view; the Admin (who sits
// above the Owner) has the same view. Both are OWNER and above.
export const canSeeMasterCalendar = (userRole: number): boolean => userRole >= OWNER;
// Checking matter-file material is a management decision (Manager, Owner, Admin).
export const canVerifyWorkMaterial = (userRole: number): boolean => userRole >= MANAGER;
// Final deletion of a record is the two compliance seats only — not every
// manager. See canApproveDeletions for the older, equivalent exact-key rule.
export const canPermanentlyDelete = (userRole: number): boolean => userRole === OWNER || userRole === ADMIN;
// Curating which magistrate/judge has which hearing URL is management work.
export const canManageCourtDirectory = (userRole: number): boolean => userRole >= MANAGER;
// Billing stays a proposal until a human with billing rights says yes.
// Version 6.43 — Managers still approve, but only on matters they can see.
export const canApproveDraftCharge = (userRole: number): boolean => userRole >= MANAGER;
// The firm-wide money picture is Owner/Admin territory. A Manager sees the
// billing for their responsible/granted matters, never every client's ledger.
export const canSeeFirmBilling = (userRole: number): boolean => userRole >= OWNER;
// Completion is proposed by the person who did the work; an Owner/Admin
// confirms it before an ARO calendar draft can be approved.
export const canConfirmCalendarCompletion = (userRole: number): boolean => userRole >= OWNER;
// Departments are a firm directory, not a per-date free-text field.
export const canManageDepartments = (userRole: number): boolean => userRole >= OWNER;
// Version 6.43 — client money is a compliance ledger. Recording, correcting,
// applying or unapplying a Payment/Deposit is Owner/Admin work; managers see
// the balance on matters inside their billing scope.
export const canManageDeposits = (userRole: number): boolean => userRole >= OWNER;

// ── Version 6.40: MATTER ACCESS + FEE ESTIMATOR ─────────────────────────────
// Managers are partners in this build, so Manager, Owner and Admin keep the
// drive-wide matter view. Everyone below that floor needs matter access: being
// an Editor is not permission to open every client's file.
export const canSeeAllMatters = (userRole: number): boolean => userRole >= MANAGER;

// Fee figures are editable by anyone who can see the matter at management
// level, or by a lower-role user with an explicit EDIT_FEES matter grant. The
// server applies the grant part; this helper is the role floor only.
export const canEditFeeCalculations = (userRole: number): boolean => userRole >= MANAGER;

// Versioned ARO rule sets are legal-reference data. Version 6.43 — the
// calculator and rule-set editor are Owner/Admin only. Managers still see the
// ARO figures that price their drafts, but not the rule-maintenance screen.
export const canManageAroRules = (userRole: number): boolean => userRole >= OWNER;

// Version 6.41 — billing defaults are another controlled reference table.
// Managers are partners in this build, so they may maintain them along with
// owners and admin. They still only produce DRAFT charges: the approval gate is
// unchanged and sits with the same three roles.
export const canManageBillingDefaults = (userRole: number): boolean => userRole >= MANAGER;

// A legal hold is a compliance restriction, not a seventh role. Only the two
// compliance seats may place or lift one, and every change is audited.
export const canManageLegalHold = (userRole: number): boolean => userRole === OWNER || userRole === ADMIN;

// Idd/Eid dates are entered by hand from a Gazette or moon-sighting report.
// Management confirms each year; the date never silently trusts a calculation.
export const canManageHolidayConfirmation = (userRole: number): boolean => userRole >= MANAGER;

// ResourceGrant.permission values. EDIT_FEES opens the calculator for editing
// on an explicitly granted matter; it never opens another role's confidential
// document and it is never given to an outside brief guest by this build.
export const MATTER_EDIT_PERMISSION = 'EDIT_FEES';
