// scripts/build-training-deck.mjs — builds a self-contained HTML training deck
// from the real screenshots captured by the capture scripts. No CDN, no fonts,
// no external images: every screenshot is embedded as optimised JPEG data.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';

const SHOT_DIR = resolve('training/screenshots');
const OUT = resolve('training/MGG-Drive-Training.html');
const NOTES_OUT = resolve('training/MGG-Drive-Training.notes.json');
const VERSION = '6.41.0';
const CAPTURED = '30 November 2026';

const esc = (value = '') =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const s = (id, label) => ({ id, label });

const slides = [
  {
    type: "hero",
    section: "MGG DRIVE",
    title: "Firm training",
    lede: "A hands-on tour of every feature in the live v6.41.0 build, for advocates, managers, support staff and clients.",
    shots: [s("02-drive", "The live Drive card wall")],
    bullets: [
      "These are real screenshots from the running app, not mock-ups.",
      "Use ← → or the on-screen buttons to move. Press O for the slide index.",
      "Every slide has a short “Try it” path and a role note."
    ],
    role: "Everyone",
    presenter: [
      "Open the deck in a browser before the session.",
      "The screenshots are built in, so the deck works offline."
    ]
  },
  {
    section: "START HERE",
    title: "How to use this deck",
    lede: "This is a working guide, not a policy document — follow along in the app as each screen appears.",
    shots: [s("01-login", "The sign-in screen")],
    try: [
      "Keep MGG Drive open in another tab.",
      "Use ← / → or Space to move on. Home / End jump to the ends.",
      "Press O for the slide index, or ? for shortcut help."
    ],
    bullets: [
      "The screenshots come from the seeded demonstration firm.",
      "The demo accounts and their shared password are in the appendix.",
      "Never use the demo password on a production deployment."
    ],
    role: "Everyone",
    presenter: [
      "This is a hands-on session, not a lecture. Keep MGG Drive open in a second tab and follow along as each screen appears.",
      "The screenshots come from a demonstration firm with sample accounts, so nothing you do here touches real client data. Those demo logins are for training only — never copy them into a live system.",
      "Use the arrow keys or the on-screen buttons to move between slides. Press O for the slide index and ? for the shortcut list."
    ]
  },
  {
    type: "divider",
    section: "01",
    title: "Foundations",
    lede: "We start with sign-in, folders, search, access levels and confidentiality.",
    shots: [s("04-client-folder", "Client → matter → folder")],
    presenter: [
      "We start at the beginning: how people sign in, how files are organised, how search works, and who can see what. Everything later builds on these basics, so take this section slowly if the group is new to the system."
    ]
  },
  {
    section: "FOUNDATIONS",
    title: "Sign in and your account menu",
    lede: "There are two ways into MGG Drive: email + password, or Google once it is set up.",
    shots: [s("01-login", "Sign-in doors"), s("30-account-menu", "Account menu")],
    bullets: [
      "Passwords are scrypt-hashed (scrambled one way) and checked on the server.",
      "New accounts join as Guests until someone moves them up.",
      "The Admin account only uses a password and cannot be linked to Google.",
      "Every request re-reads your role from the database, so a change takes effect straight away.",
      "TOTP/2FA (a second sign-in step) is planned but not switched on in this release."
    ],
    try: [
      "Sign in with your assigned account.",
      "Open the account menu (your initials, top right) and check your name and role."
    ],
    role: "Everyone",
    presenter: [
      "There are two ways in: email and password, or Google sign-in once someone has set it up. New people arrive as Guests and stay there until someone moves them up.",
      "The Admin account is different — password only, and it cannot be linked to Google. We check permissions again on every click, so a role change takes effect straight away. Two-factor sign-in (TOTP/2FA) is planned but is not switched on in this version."
    ]
  },
  {
    section: "FOUNDATIONS",
    title: "First-run setup",
    lede: "A new database has no Admin, so everyone lands on the setup wizard until one is created.",
    shots: [s("32-setup", "First-run Admin wizard")],
    bullets: [
      "Setup needs the one-time SETUP_TOKEN (a code kept in the server environment).",
      "Only an Admin can appoint, change or remove another Admin.",
      "Do not use the seeded evaluation database in a live system: its accounts share a password anyone can find.",
      "In production, create real accounts through /setup and the Access panel."
    ],
    try: [
      "Admins only: check the setup token (SETUP_TOKEN) is available before starting a new installation.",
      "Complete the wizard once, then sign in as usual."
    ],
    role: "Admin / Owner",
    presenter: [
      "A brand-new installation has no Admin, so everyone is sent to the setup screen until one is created. The first Admin needs a one-time code (SETUP_TOKEN) held by the server owner.",
      "Only an Admin can create, change or remove another Admin. Never launch with the sample training database: all its accounts share a password anyone can find. Create real accounts through setup and the Access panel."
    ]
  },
  {
    section: "FOUNDATIONS",
    title: "Client → Matter → Folder → Document",
    lede: "The folder map follows how chambers file work; click a place to narrow the wall.",
    shots: [s("04-client-folder", "A client with subfolders"), s("05-documents-folder", "Documents inside a folder")],
    bullets: [
      "Clients sit at the top, then matters, then folders and documents.",
      "Each row shows how many documents and subfolders are inside.",
      "“Back to all documents” resets the view."
    ],
    try: [
      "Open a client card.",
      "Open a subfolder, then open a document from the list."
    ],
    role: "Everyone",
    presenter: [
      "The filing system mirrors how chambers works: a client at the top, their matters underneath, then folders, then documents.",
      "Click a place to narrow the document wall to that part of the tree, so you are not scrolling through the whole firm. Each row shows the counts for documents and subfolders. “Back to all documents” puts everything back."
    ]
  },
  {
    section: "FOUNDATIONS",
    title: "Card wall and folder map",
    lede: "Every document you can read appears as a card, newest first.",
    shots: [s("02-drive", "Drive card wall")],
    bullets: [
      "Each card shows the client, matter reference, folder path, template and last updated time.",
      "A confidential document gets a badge only if you are allowed to know it is there.",
      "The three-dot menu offers Share access, Move, Mark confidential and Delete, depending on your role.",
      "The sidebar is the folder map. The main area is the narrowed wall."
    ],
    try: [
      "Open a client from the folder map.",
      "Use the breadcrumb (the path trail at the top) or “All documents” to go back."
    ],
    role: "Everyone",
    presenter: [
      "Think of the main area as a shelf of documents you can see, newest first. Each card tells you the client, matter, folder, template and when it last changed.",
      "You only see a confidential badge if you are allowed to know the file exists. The three-dot menu handles sharing, moving, marking confidential and deleting, depending on your role. The sidebar is the map; clicking there filters the shelf."
    ]
  },
  {
    section: "FOUNDATIONS",
    title: "One search bar for everything",
    lede: "One box searches clients, matters, folders and document titles.",
    shots: [s("03-search", "Search results")],
    bullets: [
      "Places show up above documents, with their full folder paths and counts.",
      "Try a client name, a matter reference like CONTRACT, a folder word or a document title.",
      "Click a place to land there and clear the box.",
      "Guests search only the slice shared with them."
    ],
    try: [
      "Type “CONTRACT”.",
      "Click the matter result, then search again for a document title."
    ],
    role: "Everyone",
    presenter: [
      "One search box covers the whole system: client names, matter references, folders and document titles. Places appear first, with their full path, then documents.",
      "Click a place to land there and clear the box. Guests only see the small slice shared with them, so search cannot reveal other people’s files."
    ]
  },
  {
    section: "FOUNDATIONS",
    title: "Six access levels",
    lede: "Permissions come from your role and are checked on the server, not just hidden on screen.",
    shots: [s("25-access-roles", "Access and roles"), s("09-access-panel", "Document Access panel"), s("10-people-panel", "People with access")],
    bullets: [
      "Guest 1 · Commenter 2 · Editor 3 · Manager 4 · Owner 5 · Admin 6.",
      "Managers run levels 1–3. Owners manage Managers and Owners. Only Admin touches Admin.",
      "Nobody can change their own role, and the firm always keeps a manager or owner.",
      "The document rail (the side panel) shows who can open a file and how they got in."
    ],
    try: [
      "Open a document and choose the Access section in the rail (the side panel).",
      "Switch to People to see access inherited from a folder versus access given directly."
    ],
    role: "Managers / Owners / Admin",
    presenter: [
      "There are six rungs on the ladder, from Guest (1) up to Admin (6). Managers look after the lower three. Owners look after Managers and other Owners. Only an Admin can touch another Admin.",
      "Nobody can change their own role, and the firm always keeps at least one manager or owner. The Access rail (side panel) on a document shows who can open it and why — access given directly or inherited from a folder."
    ]
  },
  {
    section: "FOUNDATIONS",
    title: "Confidential documents",
    lede: "A confidentiality mark hides a file from everyone except the person who marked it and the Admin.",
    shots: [s("35-confidential-document", "A confidential document card"), s("34-document-actions", "Document action menu")],
    bullets: [
      "Owners, managers and the Admin can mark a document confidential.",
      "While the mark is on, even other owners and managers cannot see it.",
      "Existing shares pause rather than get deleted. They reopen when the mark is cleared.",
      "Marking and unmarking are audited (recorded in the audit trail)."
    ],
    try: [
      "Open a document’s three-dot menu.",
      "Mark it confidential, then sign in as another senior account to check it is hidden."
    ],
    role: "Managers / Owners / Admin",
    presenter: [
      "Marking a document confidential is like putting it in a sealed envelope: only the person who marked it and the Admin can still open it. Even other senior staff lose sight of it while the mark is on.",
      "Existing shares are paused, not deleted, so they come back when the mark is removed. Every mark and unmark goes into the audit log."
    ]
  },
  {
    section: "FOUNDATIONS",
    title: "The guest experience",
    lede: "Clients see only what we have deliberately shared with them.",
    shots: [s("33-guest-drive", "Guest Drive view")],
    bullets: [
      "Nova starts with exactly two shares: the Correspondence folder and one document.",
      "A guest sees no Upload button and no firm-wide navigation.",
      "Search only covers what has been shared.",
      "Sharing is always a deliberate act. Being named as a client never grants access."
    ],
    try: [
      "Sign in as the demo guest.",
      "Check that only the shared folder and document are visible."
    ],
    role: "Everyone — especially client-facing staff",
    presenter: [
      "Clients sign in as Guests and see only what someone has deliberately shared — in the demo, one folder and one document.",
      "They get no upload button and no firm-wide navigation, and their search covers the same shared slice. Being named as a client does not grant access. Sharing is always a separate, deliberate action."
    ]
  },
  {
    type: "divider",
    section: "02",
    title: "Working with documents",
    lede: "This is how we create, edit, upload, read, share and delete documents.",
    shots: [s("06-editor", "The document editor")],
    presenter: [
      "This section covers the everyday work: creating folders and documents, writing and editing them, uploading files, sharing access and deleting safely. Use a training file for the demo, so mistakes do not matter."
    ]
  },
  {
    section: "DOCUMENTS",
    title: "Create folders and documents",
    lede: "New folders and documents start from the Drive toolbar.",
    shots: [s("18-new-folder", "New folder dialog"), s("19-new-document", "New document dialog")],
    bullets: [
      "Choose where the new item belongs before you create it.",
      "New documents open straight into the editor.",
      "Creating something is recorded in the audit trail (the log of who did what)."
    ],
    try: [
      "Click New Folder, name it, then open it.",
      "Click New Document inside that folder and type a sentence."
    ],
    role: "Editors and above",
    presenter: [
      "Everything starts from the toolbar. Choose where the new item should live before you create it.",
      "A new document opens straight into the editor, ready to type. Creating something is recorded in the audit trail, so we know who made it and when."
    ]
  },
  {
    section: "DOCUMENTS",
    title: "The editor",
    lede: "TipTap (the rich-text editor) sits on the left; the panels on the right open when you click them.",
    shots: [s("06-editor", "Editor with right rail")],
    bullets: [
      "Word count, character count and the last-updated time sit below the page.",
      "Autosave (saving as you type) protects ordinary edits.",
      "Access, People, Delete, Accepted facts and AI assistant stay closed until you click them.",
      "AI answers open beside the page, so you can read both at once."
    ],
    try: [
      "Open the sample Supply Agreement — Executed Copy.",
      "Click each rail heading to see what it holds."
    ],
    role: "Everyone with document access",
    presenter: [
      "The editor works like a word processor you already know. The document sits on the left and the closed panels sit on the right. Word count, character count and the last-saved time sit under the page.",
      "Ordinary typing saves itself, so there is no Save button. Access, People, Delete, Accepted facts and the AI assistant stay tucked away until you click them. AI answers open beside the document, so you can read both together."
    ]
  },
  {
    section: "DOCUMENTS",
    title: "Editor menus",
    lede: "All the familiar word-processing commands live in the top menu bar.",
    layout: "grid",
    shots: [s("07-file-menu", "File"), s("46-menu-edit", "Edit"), s("47-menu-view", "View"), s("48-menu-insert", "Insert"), s("08-format-menu", "Format"), s("49-menu-tools", "Tools"), s("50-menu-ai-assistant", "AI assistant"), s("51-menu-help", "Help")],
    bullets: [
      "File has page setup. Tools has find and replace.",
      "AI assistant opens the workbench only — it does not call the AI provider (the outside service) directly.",
      "Help explains the current rules and shortcuts."
    ],
    role: "Everyone with document access",
    presenter: [
      "The top menu bar holds the standard word-processing commands. File has page setup; Tools has find and replace.",
      "AI assistant opens the supervised workbench, not a direct line to the AI provider. Help explains the current rules and keyboard shortcuts."
    ]
  },
  {
    section: "DOCUMENTS",
    title: "Find and replace",
    lede: "Find and replace helps you work through a long document without losing your place.",
    shots: [s("15-find-replace", "Find and replace dialog")],
    bullets: [
      "Press Ctrl+H, or use the Tools menu.",
      "Replace one match or all of them, then close the dialog and keep editing."
    ],
    try: [
      "Press Ctrl+H.",
      "Search for “liability” and step through the matches."
    ],
    role: "Editors",
    presenter: [
      "When you are working through a long agreement, press Ctrl+H or use the Tools menu to bring up find and replace.",
      "You can step through matches one at a time or replace them all at once. Close the dialog when you are done and carry on editing."
    ]
  },
  {
    section: "DOCUMENTS",
    title: "Page setup",
    lede: "Set the page size and layout before you print or export.",
    shots: [s("16-page-setup", "Page setup dialog")],
    bullets: [
      "Page size, orientation and margins are kept with each document.",
      "The settings are applied after hydration (once the page has loaded), so they survive a reload."
    ],
    try: [
      "Open File → Page setup.",
      "Change the orientation, close the dialog and reopen it to confirm."
    ],
    role: "Editors",
    presenter: [
      "Before you print or export, set the paper size, orientation and margins here. Those choices stay with the document, so they survive closing and reopening it.",
      "Change the orientation, close the dialog and come back to prove the setting held."
    ]
  },
  {
    section: "DOCUMENTS",
    title: "Upload a file or a whole folder",
    lede: "Drag files in from the desktop, or tap Upload on a touch device.",
    shots: [s("17-upload-destination", "Choose the upload destination")],
    bullets: [
      "Drop a folder tree and we rebuild it as real nested folders.",
      "Drop the same tree again and nothing is duplicated.",
      "If you drop loose documents, we ask where they go: an existing folder or a new one.",
      "The same allowlist (the list of allowed file types) and gates (permission checks) apply as in intake. Every file is audited and one bell is sent per batch."
    ],
    try: [
      "Click Upload and choose a small test file.",
      "Pick an existing folder, then find the file in the card wall."
    ],
    role: "Editors and above",
    presenter: [
      "Drag files straight from the desktop, or use the Upload button on a touch device. Drop a whole folder and its structure becomes real folders in the system. Drop the same folder again and you will not get duplicates.",
      "Loose documents trigger a question about where you want them. We use the same file-type checks and permission gates as the intake form, log every file and send one notification per batch."
    ]
  },
  {
    section: "DOCUMENTS",
    title: "Inline PDF reader",
    lede: "Uploaded PDFs open inside MGG Drive with proper pages and text you can select.",
    shots: [s("21-pdf-viewer", "Inline PDF viewer")],
    bullets: [
      "Zoom and fit-width controls are in the reader.",
      "The file bytes come through a guarded route with the same access checks as Download.",
      "Download and “Open PDF” in a new tab still work.",
      "Editable documents still use TipTap (the rich-text editor); PDFs are fixed-layout files that keep their layout.",
      "Scanned PDFs with no text to extract are skipped by the matter corpus (the files the AI reads for a matter) until we decide on OCR (reading words from scanned images)."
    ],
    try: [
      "Open a PDF from the demo firm.",
      "Use zoom and fit-width, then try Download."
    ],
    role: "Everyone with document access",
    presenter: [
      "Uploaded PDFs open inside MGG Drive with proper pages and text you can select. Zoom and fit-width help you read them. You can still download the file or open it in a new tab.",
      "The file comes through a guarded route with the same permission checks as Download, so nobody can fetch a PDF by guessing a link. PDFs keep their fixed layout; editable files still use the editor.",
      "Scanned PDFs with no readable text are left out of the matter corpus until a decision is made about OCR (turning words in an image into real text)."
    ]
  },
  {
    section: "DOCUMENTS",
    title: "Share access",
    lede: "Sharing is a deliberate act, limited by your role and recorded in the audit log.",
    shots: [s("20-share-dialog", "Share access dialog")],
    bullets: [
      "Pick a person and a level: Guest, Commenter, Editor or Manager where your role allows it.",
      "You can revoke a share from the same panel.",
      "A confidential mark pauses shares; it does not delete them."
    ],
    try: [
      "Open a document’s three-dot menu and choose Share access.",
      "Add a colleague at the lowest level they need."
    ],
    role: "Managers / Owners",
    presenter: [
      "Sharing is deliberate. Pick the person and the lowest level they need — Guest, Commenter, Editor or Manager, depending on your role. The same panel lets you take access away again.",
      "If the document is marked confidential later, the shares pause rather than disappear. Every change is recorded."
    ]
  },
  {
    section: "DOCUMENTS",
    title: "Delete, approvals and the recycle bin",
    lede: "A manager asks to delete; an owner or the Admin decides.",
    shots: [s("36-delete-rail", "Delete rail"), s("26-approvals", "Approvals inbox"), s("24-recycle-bin", "Recycle Bin")],
    bullets: [
      "Managers ask. The request lands in every owner’s and the Admin’s Approvals tab.",
      "Approving deletes the account, removes the shares that came with it (cascading shares) and transfers confidentiality markers.",
      "Rejecting sends a note to the manager.",
      "The Recycle Bin holds items we can recover; the audit trail keeps the full history."
    ],
    try: [
      "Open a document and look at the Delete rail section.",
      "As an owner, open Approvals to see the request queue."
    ],
    role: "Managers / Owners / Admin",
    presenter: [
      "Deletion happens in two steps: a manager asks, and an owner or the Admin decides. The request appears in the Approvals tab for those senior staff. Rejecting it sends a note back to the manager.",
      "Once approved, the document is removed, its shares are cleaned up and any confidentiality marker transfers. Recoverable items sit in the Recycle Bin, and the full story stays in the audit log."
    ]
  },
  {
    type: "divider",
    section: "03",
    title: "Diary, money, accountability",
    lede: "Calendar, billing, notifications, the audit trail and client intake.",
    shots: [s("22-calendar", "Calendar")],
    presenter: [
      "Now we move from documents to the rest of the practice: dates, billing, notifications, the audit trail and the public intake form. The theme is accountability — nothing important happens without a record or someone confirming it."
    ]
  },
  {
    section: "OPERATIONS",
    title: "Calendar and deadlines",
    lede: "Dates flow from the files into the diary once someone confirms them.",
    shots: [s("22-calendar", "Calendar"), s("23-add-calendar", "Add to calendar")],
    bullets: [
      "Add a date by hand from the client or matter view.",
      "Search Court links by a magistrate's name or a court/location such as Mombasa; choosing a result fills the court, official and link.",
      "You can paste a meeting link on one date; that changes only that date, not the saved directory.",
      "An automatic prep date keeps its lead time in its own field, so Notes stay human-written.",
      "AI-suggested deadlines reach the diary only after you select the rows and confirm.",
      "Accepted AI dates carry a marker in the audit trail showing they were a proposal.",
      "The trigger date starts the clock; the deadline is the date we actually diarise (put in the diary)."
    ],
    try: [
      "Open Calendar and find a seeded matter date.",
      "From a client, choose Add to calendar, then type Mombasa in the magistrate/judge search to see the saved officials."
    ],
    role: "Everyone — advocates confirm deadlines",
    presenter: [
      "You can add a date by hand from a client or matter screen, or let the AI suggest one. In the date dialog, type a magistrate or judge's name to find their saved hearing link, or type a court or location such as Mombasa to see the officials at that court. Picking a row fills the court, official and link together; typing a link yourself stays on that one date.",
      "Automatic prep dates now say “Automatic prep — n working day(s) before” or “Manual prep”, and Notes are left for people to write. AI suggestions are only candidates; they reach the diary after someone selects them and confirms.",
      "Accepted AI dates carry a marker in the audit trail showing they came from AI. Keep the two dates clear: the trigger date is when the clock starts (for example, service), and the deadline is the date actually entered in the diary."
    ]
  },
  {
    section: "OPERATIONS",
    title: "Court links, prep dates and work material",
    lede: "The diary separates the real date from internal preparation, and checked links stay accountable.",
    shots: [s("22-calendar", "Calendar"), s("23-add-calendar", "Add to calendar")],
    bullets: [
      "An Actual event is deep red with a calendar icon; a Prep event is deep teal with a clock icon. Words say which is which.",
      "Timed court dates show Nairobi time. All-day dates stay plain dates.",
      "Automatic prep keeps its lead time in its own field. Weekends and Kenyan public holidays move back to the previous working day; a manual non-working date warns and you may still keep it.",
      "A chip shows only the first three words of a title; the full title stays in the detail view. Prep chips say whether the date was automatic or manual.",
      "“Usual material for this date” is an amber hint in Matter file check. It is a prompt, not a requirement.",
      "“Check link” records who checked a curated URL and when. “Keep this link” only records the decision. Neither rewrites the directory."
    ],
    try: [
      "Open Calendar and look for the red Actual and teal Prep chips.",
      "On a court date with a stale link, choose Check link, Link checked today or Keep this link and note the difference in the audit trail."
    ],
    role: "Everyone with calendar access — work material is added to the matter file",
    presenter: [
      "The colour is not the only signal: Actual and Prep are written on the chips too. Actual is deep red with a calendar icon; Prep is deep teal with a clock icon. Timed court dates are shown in Nairobi time, while all-day dates stay plain dates.",
      "Automatic prep dates keep their lead time in a separate field, so Notes remain human-written. If the calculated day falls on a weekend or a Kenyan public holiday, it moves back to the previous working day. A person may enter a non-working prep date; the date warns, but we let them keep it.",
      "Matter file check can suggest usual material for an event type. It is advisory: a missing document is an amber warning, never a blocker. We say “Add to matter file” and “Work material”, never “upload proof”.",
      "A link check records the checker and the time. Keeping a link is only an audited decision. Refreshing from the directory changes that one calendar event; a pasted link changes only that event too. The curated directory stays separate."
    ]
  },
  {
    section: "OPERATIONS",
    title: "Billing",
    lede: "Managers and above get a billing overview; each client has its own ledger.",
    shots: [s("28-billing", "Billing snapshot")],
    bullets: [
      "Open Billing from the main navigation.",
      "Inside a client, the button opens that client’s ledger (its record of hours and charges).",
      "Staff can log hours against a client. Accepted matter facts do not flow here automatically."
    ],
    try: [
      "Open Billing and select a client ledger."
    ],
    role: "Managers / Owners / Admin",
    presenter: [
      "Managers and above can see a firm-wide billing snapshot — a quick overview. Opening Billing from inside a client shows that client’s own ledger.",
      "Staff can log hours against a client. Accepted AI facts about money do not become billable entries on their own; someone has to enter them."
    ]
  },
  {
    section: "OPERATIONS",
    title: "Matter fee estimate",
    lede: "A provisional estimate from the details entered at the start of a matter.",
    shots: [s("52-matter-fees", "Fees / Estimate dialog")],
    bullets: [
      "Open a matter's action menu, then choose Fees / Estimate.",
      "The “Most used” and “Other schedules” menu fills the schedule, matter type, court level, side and the amount field to complete. It is our own menu; it copies nothing from another site.",
      "Every input and calculated figure is human-editable. A human edit is marked Human adjusted and keeps the original amount, the new amount, who changed it, when and why.",
      "No matter access, no calculator data. Below Manager, access comes from the responsible advocate field or an explicit matter grant.",
      "Managers are partners with a drive-wide view and may edit calculations. Owners and Admin can too. Outside brief invitees never edit fees.",
      "Common High Court, Subordinate Court, land, security, lease, company, debt and election figures were checked against the Kenya Law consolidated ARO version dated 31 December 2022.",
      "The ARO sets advocate remuneration and taxation rules; many figures are minimums or formulas, and current court fees are separate.",
      "The rule set is marked verified after the 31 December 2022 source check; current court fees are separate and must still be confirmed before quoting them.",
      "This estimate never posts a final charge. Billing still proposes a draft and a Manager, Owner or Admin approves it."
    ],
    try: [
      "Open a matter, choose Fees / Estimate, and find the Human adjusted marker and the original calculated figure.",
      "Try opening the estimate from an account without matter access; the calculator data stays hidden."
    ],
    role: "Responsible advocate and matter grantees; Managers, Owners and Admin",
    presenter: [
      "This calculator lives inside a matter, not on a public firm page. Start with the familiar Most used or Other schedules menu — High Court, Subordinate Court and land first, then security, leases, company, debt and special work. It fills the opening details and highlights the amount to enter.",
      "Role decides what a person may do; matter access decides which matter they may do it to. Managers are partners here, with a drive-wide view and permission to edit calculations. Below that, the responsible advocate or an explicit grant opens the matter. Outside brief invitees never get an editing right for fees.",
      "People may change any input and any calculated figure. When they do, we keep the original calculated amount, the new amount, the person, the time and the reason, and mark the line Human adjusted.",
      "The external ARO site is an aid, not our source of truth. We do not copy its code, page text or curated tables. Our figures were checked on Kenya Law against the consolidated Order as at 31 December 2022; each version records its source, effective date, approver and last-checked date. The starter set is marked verified after that check; current court fees remain separate and must be confirmed before quoting them."
    ]
  },
  {
    section: "OPERATIONS",
    title: "Billing defaults and approval",
    lede: "Versioned, cited rows price a draft; a person decides the charge.",
    shots: [s("53-billing-defaults", "Billing defaults"), s("28-billing", "Billing snapshot")],
    bullets: [
      "Billing defaults are department + event-type figures from one active, cited rule set. Managers, Owners and Admin maintain them; only one set is active at a time.",
      "Completing a calendar date can create one pending draft. The event type must be a real diary type, not an old seed label.",
      "A receipt amount overrides the default. Approval posts one real ClientExpense, keeps the citation and writes an audit entry.",
      "The table is a proposal source, not a ledger. Rejected drafts are recorded and nothing is posted."
    ],
    try: [
      "Open Billing defaults and find the active rule set, its source and its citation.",
      "Complete a court date, then open Billing and approve the draft with the receipt amount. Check the one ClientExpense and the audit entry."
    ],
    role: "Managers / Owners / Admin — only they maintain defaults and approve charges",
    presenter: [
      "Billing defaults are the versioned rows that price a pending draft from the department and event type. They are maintained only by Managers, Owners and Admin, and one active set means a draft never has to choose between versions.",
      "Every default carries a source, an effective date, an approver and the date it was last checked. The starter set has zero amounts. A row without a verified primary source is a working skeleton, not a current-law quotation.",
      "A human still decides. Approval posts one ClientExpense; the receipt amount wins over the default, the citation travels into the ledger, and the decision is audited. Rejection records the decision without posting anything."
    ]
  },
  {
    section: "OPERATIONS",
    title: "Notifications",
    lede: "The bell checks for new items every 60 seconds.",
    shots: [s("29-notifications", "Notifications panel")],
    bullets: [
      "Role changes, deletion requests and their answers appear here.",
      "Unread counts show in the navigation.",
      "A notification tells you where to act; it does not do the action for you."
    ],
    try: [
      "Click the bell and open one notification to see where it leads."
    ],
    role: "Everyone",
    presenter: [
      "The bell polls, or checks on a timer, every minute. Role changes, deletion requests and their outcomes show up here, with an unread count in the navigation.",
      "A notification is a prompt to go and act in the relevant tab. Clicking it does not perform the action itself."
    ]
  },
  {
    section: "OPERATIONS",
    title: "Audit trail",
    lede: "Every material action is logged with the actor, the action, the target and the time.",
    shots: [s("27-audit", "Audit log")],
    bullets: [
      "We log creates, updates, renames, moves, shares, revokes, role changes, confidential marks and deletions.",
      "Managers and owners can browse the log.",
      "AI acceptances, overrides and diary additions are recorded too."
    ],
    try: [
      "Open Audit Log and filter or scan recent entries.",
      "Change a role in a training account, then find the entry."
    ],
    role: "Managers / Owners / Admin",
    presenter: [
      "The audit log is the firm’s record of who did what and when. It covers creating, renaming, moving, sharing, revoking, role changes, confidentiality marks and deletions. Managers, owners and the Admin can browse it.",
      "AI acceptances, overrides and diary additions are recorded there too. Demonstrate by making a role change in a training account and then finding the entry."
    ]
  },
  {
    section: "OPERATIONS",
    title: "Client intake",
    lede: "New clients can tell us about their matter before we open a file.",
    shots: [s("31-intake", "Client intake form")],
    bullets: [
      "The public form creates the first record for us to review.",
      "Right now we limit repeat submissions by IP address (a visitor's internet address), and the count lives only in server memory.",
      "For a public launch we should add WAF (a web firewall) and CAPTCHA (a human check) at the edge."
    ],
    try: [
      "Open /intake in a browser and read the questions before you fill anything in."
    ],
    role: "Everyone — intake is often our first contact.",
    presenter: [
      "Think of the form as our front door. When someone fills it in, that becomes the first draft of their file. The team picks it up from there. Nothing is reviewed until that record exists.",
      "Today the only guard is a count kept in the server's temporary memory. It watches a visitor's internet address (IP address) and slows repeat submissions. If the server restarts, the count is gone. If we run more than one server, they do not share it. That is fine for a small internal setup, not for the open internet.",
      "For a public launch, move the guard to the edge — the front door of the connection, before traffic reaches the app. A WAF (Web Application Firewall) filters out suspicious traffic and known attack patterns. A CAPTCHA asks the visitor to prove they are a person. Together they stop bots from creating junk records for us to sift through and keep attack traffic away."
    ]
  },
  {
    section: "OPERATIONS",
    title: "Idd / Eid yearly check",
    lede: "A date that moves each year is checked by hand, not guessed.",
    shots: [s("54-holiday-check", "Idd / Eid yearly check")],
    bullets: [
      "Managers, Owners and Admin record one confirmed date per year from a Gazette notice or a moon-sighting report.",
      "Until the current year is confirmed, prep dates warn with “Needs yearly check”.",
      "There is no scraping, no calculated date and no silent trust in last year's date.",
      "Each confirmation records the year, date, source, checker, time and a note."
    ],
    try: [
      "Open Idd / Eid check and find the current-year warning, then record a sourced date in a training year."
    ],
    role: "Managers / Owners / Admin",
    presenter: [
      "Idd and Eid dates cannot be hard-coded forever. Each year someone checks the Gazette notice or moon-sighting report and enters the date by hand. Until that is done, the amber warning stays on the calendar.",
      "We do not scrape a date and we do not calculate one from a formula. The confirmation records the source, the person who checked it, the time and a note so the reason can be reviewed later."
    ]
  },
  {
    section: "OPERATIONS",
    title: "Legal hold and the Secure Bin",
    lede: "A hold keeps the record; it never hides it from lawful audit.",
    shots: [s("55-recycle-controls", "Recycle Bin controls"), s("56-legal-hold-dialog", "Reason for a legal hold"), s("57-legal-hold-badge", "Legal hold badge"), s("24-recycle-bin", "Bins overview")],
    bullets: [
      "A normal delete goes to the Recycle Bin for 30 days. The deleting user can Restore while an Owner or Admin reviews.",
      "A final delete goes to the Secure Bin for 60 days. It is Owner/Admin-only, has no Restore, and keeps the audit trail.",
      "Only Owners and Admin place or lift a legal hold, and a reason is mandatory. A hold blocks purge and final delete; normal deletion into the Recycle Bin is still allowed.",
      "The badge reads “Legal hold — deletion blocked”. Every hold, lift and blocked purge is audited.",
      "Delete permanently stays disabled while the Secure Bin wait is live. Confidentiality is access control and restricted retention, not a hidden record."
    ],
    try: [
      "As Owner or Admin, open Recycle Bin and place a hold with a short reason. Find the badge and the audit entry.",
      "Try to restore a Secure Bin batch; there is no Restore button."
    ],
    role: "Owners / Admin — compliance controls",
    presenter: [
      "The Recycle Bin is the 30-day waiting room. The person who deleted a diary date can still restore it, while an Owner or Admin reviews the request. Final deletion is different: it moves the batch to the Owner/Admin Secure Bin for 60 days, with no Restore.",
      "A legal hold is a compliance flag, not a seventh role. Only Owners and Admin may place or lift one, and the reason is required. It blocks purge and final delete, but it does not hide the record from a lawful audit. Normal deletion into the Recycle Bin still works.",
      "The badge says “Legal hold — deletion blocked”. Every change, including a blocked purge, is written to the audit trail. After the hold is lifted, the normal retention rule runs again."
    ]
  },
  {
    type: "divider",
    section: "04",
    title: "AI legal workbench",
    lede: "The AI is supervised and grounded: it reads a narrow slice and writes nothing on its own.",
    shots: [s("13-workbench", "AI legal workbench")],
    presenter: [
      "This section is about the AI assistant. We repeat the key point on the next slide: it is supervised and grounded. It can only read a narrow slice, and everything it produces stays a proposal until a person accepts it."
    ]
  },
  {
    section: "AI SAFETY",
    title: "The AI boundary",
    lede: "The workbench is the only way in to the AI provider, and every answer is just a proposal.",
    shots: [s("13-workbench", "Workbench with reading scope")],
    bullets: [
      "Calls to the provider need viaAgent === true (our internal marker that the request came through the workbench) and must start here.",
      "The AI only proposes: facts wait for Accept, dates wait for diary confirmation, and text waits for Insert then Approve & save.",
      "It cannot search the whole firm, follow links to named resources, or connect facts across matters.",
      "No firm precedents or clause bank, and no Kenya Law material without a licence.",
      "The shared prompt — the instructions sent with each request — tells the assistant to act like an experienced Kenyan advocate and not to invent facts, sections, cases or citations."
    ],
    role: "Everyone — advocates keep the final judgement.",
    presenter: [
      "Think of this as the fence around the AI. The workbench is the only door to the outside provider. A request must be marked as coming from here (our internal viaAgent flag) and must start here. You cannot trigger it from another page or call the provider directly. One supervised door, not an open window.",
      "Nothing the AI says becomes a fact or changes a file by itself. Facts wait for someone to click Accept. Dates wait for diary confirmation. Draft text waits for Insert, then Approve & save. The advocate always decides.",
      "Its reading is deliberately narrow: just the document open in front of you. It cannot search the whole firm, follow named resources, or join up facts from different matters, so it cannot quietly pull in another client's file. It has no access to our precedents or clause bank, and we do not feed in Kenya Law material without a licence.",
      "The shared prompt tells it to behave like an experienced Kenyan advocate and not to invent facts, sections, cases or citations. That is a useful guardrail, but it is not a guarantee. Advocates still check every answer against the real source before relying on it."
    ]
  },
  {
    section: "AI WORKBENCH",
    title: "Landing page and reading scope",
    lede: "Before a run, the workbench shows exactly what it will read.",
    shots: [s("13-workbench", "Workbench task tiles and scope")],
    bullets: [
      "The banner names the client, matter, reference, the anchor document (the file it works from) and the current highlight.",
      "Single tasks cover review, dates, facts, summaries, drafting, research, refinement and questions.",
      "Multi-step goals show a plan you can edit before anything runs.",
      "The API (the way apps talk to the server) refuses calls that did not come through this door."
    ],
    try: [
      "Open a document, then choose AI assistant → AI legal workbench.",
      "Read the READING SCOPE banner before you pick a task."
    ],
    role: "Everyone with document access",
    presenter: [
      "Before any AI task runs, the workbench spells out what it may read: the client, matter, reference, the anchor document (the file it works from) and any highlighted text. Show people this banner first.",
      "Tasks cover review, dates, facts, summaries, drafting, research, refinement and questions. Bigger goals produce a step-by-step plan you can edit. Calls that did not come through this door are refused."
    ]
  },
  {
    section: "AI WORKBENCH",
    title: "Side-by-side answers and the resizable split",
    lede: "Read the document and the AI answer side by side, then decide.",
    shots: [s("12-ai-rail", "AI answer rail"), s("14-resizable-split", "Wider AI split")],
    bullets: [
      "Drag the divider to give the document or the answer more room.",
      "Arrow keys resize, Home restores the default, End opens the wide preset, and double-click resets.",
      "The browser remembers the width you choose.",
      "You can Copy, Save as .txt, Insert at cursor, Replace selection or Discard.",
      "The answer shows which provider actually replied, and nothing enters the document until you click."
    ],
    try: [
      "Open the AI rail and drag the divider.",
      "Press Home, then End, then double-click the divider to reset."
    ],
    role: "Everyone with document access",
    presenter: [
      "We want you to read the source and the AI's suggestion together. Drag the divider to give either side more room. Arrow keys resize too, Home restores the default, End opens a wide AI view, and double-click resets. Your browser remembers the width.",
      "You can copy the answer, save it as a .txt file, insert it at the cursor, replace a selection or discard it. The answer names the provider that actually replied. Nothing goes into the document until you click."
    ]
  },
  {
    section: "AI TASKS",
    title: "Review current matter",
    lede: "We spot issues in the open matter, but only in the documents you may read.",
    shots: [s("37-task-review", "Review current matter task")],
    bullets: [
      "It reads only passages your access list (ACL) allows and that are not confidential.",
      "Each finding gives severity, a practical next step, a verification note and the source passages.",
      "Click a source to open that document at the exact words.",
      "Passage ids the provider cites are checked against an allowlist; made-up (hallucinated) citations are discarded.",
      "Confidential text goes to a provider only after the person who marked it opts in explicitly, and we record that."
    ],
    try: [
      "Open the Review task from the workbench.",
      "Before you run it, check the scope banner lists the right matter."
    ],
    role: "Advocates and reviewers",
    presenter: [
      "This task spots issues in the documents of the matter you have open, as long as you are allowed to read them and they are not confidential. Each finding says how serious it is, suggests a next step, tells you what to check, and points to the exact source words.",
      "Click a source and we open the document at that passage. We check the passage ids the provider cites against an allowlist — a list of allowed references — and drop ones that do not exist. Confidential text is sent to a provider only if the person who marked it explicitly opts in, and we record that."
    ]
  },
  {
    section: "AI TASKS",
    title: "Find dates and deadlines",
    lede: "We suggest dates with their sources, but the diary is only written after you confirm.",
    shots: [s("38-task-dates", "Dates task form")],
    bullets: [
      "Each proposal shows the source words, confidence (how sure the AI is) and a verification note.",
      "Absolute dates can be edited; relative rules ask you for the real trigger date.",
      "“Within 14 days of service” stays a candidate until you supply the trigger.",
      "Tick rows and click “Add selected to diary”; accepted rows are marked in the audit trail as AI proposals.",
      "No Kenya Law material is fetched or ingested."
    ],
    try: [
      "Open the dates task and read the verification notes.",
      "Practise the difference between the trigger date and the deadline to diarise."
    ],
    role: "Advocates — you confirm every date",
    presenter: [
      "The AI can spot dates in the documents. Every result comes with the exact source words and a note on what to check. For an absolute date, you can correct the value. For a phrase like “within 14 days of service”, you must supply the real trigger date before it is usable.",
      "Tick the rows you have checked and click “Add selected to diary”. We mark accepted rows in the audit trail as AI proposals. This task fetches or ingests no Kenya Law material."
    ]
  },
  {
    section: "AI TASKS",
    title: "Add an AI-suggested date to the diary",
    lede: "The full click path: check the proposal, pick it, then approve it in the dialog.",
    shots: [s("38-task-dates", "Dates task"), s("22-calendar", "Diary after confirmation")],
    bullets: [
      "Absolute dates are preselected, but you still check and edit them before adding.",
      "Relative rules start unselected; enter the real “Trigger date — when the clock starts”, then click “Use candidate”.",
      "The button shows the live count: “Add n selected to diary”. It is disabled without editing rights or a valid date.",
      "The final dialog is “Add these dates to the diary?” — check the title, date, document and any duplicate warning.",
      "Click “Add n dates”. The date is attached to the cited document, its notes record the AI proposal you confirmed, and the trigger date is never saved."
    ],
    try: [
      "Open a document → AI assistant → Open AI legal workbench → Find dates & deadlines → Run task.",
      "Click a proposal row to expand it. Read the source passage and the verification note.",
      "For an absolute date, check “Deadline to diarise” and correct the date if the source requires it.",
      "For a relative rule, enter the trigger date, click “Use candidate”, then re-check the calculated deadline.",
      "Tick the checkbox on every proposal you have checked, or untick any preselected absolute date that is wrong.",
      "Click “Add n selected to diary”, review the “Add these dates to the diary?” dialog, then click “Add n dates”.",
      "Open Diary to see the accepted date and confirm it links to the cited document."
    ],
    role: "Advocates / Editors with editing rights",
    presenter: [
      "Use a training matter. Show one absolute date and one relative rule.",
      "Make the point that nothing reaches the diary until the second confirmation button is clicked."
    ]
  },
  {
    section: "AI TASKS",
    title: "Matter facts and the accepted register",
    lede: "Typed facts with their sources stay in the matter until an advocate accepts them.",
    shots: [s("39-task-facts", "Extract matter facts task"), s("11-accepted-facts", "Accepted facts rail")],
    bullets: [
      "Proposals cover money, locations, parties, references and obligations.",
      "No currency conversion, totals, geocoding (turning an address into map coordinates) or contact-detail extraction.",
      "Accepting stores the source wording, the citation and the advocate's name in a register for that matter.",
      "A conflicting second value needs a deliberate override, and both rows stay visible.",
      "Accepted facts stay in the rail after the AI answer closes; removal is a soft delete (hidden, not erased) with an audit entry."
    ],
    try: [
      "Open the facts task, then the Accepted facts rail section.",
      "Confirm there is no global fact bank."
    ],
    role: "Advocates — you accept every fact",
    presenter: [
      "This task pulls out facts such as money, places, parties, references and obligations, each with its source. It deliberately does not convert currencies, add up totals, geocode addresses (turn them into map coordinates) or extract contact details.",
      "When an advocate accepts a fact, we store the original wording, the citation and the advocate's name in a register for that matter only. If a second, conflicting value appears, both rows stay visible and someone must deliberately override. The register stays in the rail after the AI panel closes. Removing an entry hides it rather than erasing it, and we record that in the audit log."
    ]
  },
  {
    section: "AI TASKS",
    title: "Draft agreement from matter",
    lede: "We build a cited draft from the readable, non-confidential files in the matter.",
    shots: [s("40-task-agreement", "Draft agreement task")],
    bullets: [
      "You type the other party and any instructions; these are labelled as your instructions, never as found facts.",
      "A collapsed source map (a list of where each clause came from) separates document-backed clauses from drafting language and instructions.",
      "Missing terms appear as VERIFY placeholders (a note to check this) and open items.",
      "Nothing enters the document until you insert it, and inserted text stays unsaved until you approve it."
    ],
    try: [
      "Open the task and read the source-map explanation.",
      "Draft in a training matter, then reject the proposal."
    ],
    role: "Advocates",
    presenter: [
      "You type the other party and any instructions. We label those as yours, not as facts found in the file. A collapsible source map — where each clause came from — separates clauses backed by documents from drafting language and your instructions.",
      "Missing information shows as VERIFY placeholders rather than being invented. The draft does not go into the document until you insert it, and inserted text stays unsaved until you approve it."
    ]
  },
  {
    section: "AI TASKS",
    title: "Other drafting and writing tasks",
    lede: "We can draft legal documents or help you shape a piece of writing.",
    shots: [s("41-task-draft-legal", "Draft legal document"), s("42-task-help-write", "Help me write")],
    bullets: [
      "Draft an agreement, affidavit, plea document, letter, notice or motion from the matter.",
      "Help me write starts from your instruction, not an invented fact pattern.",
      "Highlight a passage first so any refinement or insertion stays tied to that exact text.",
      "The assistant does not file in court, commission affidavits or write records by itself."
    ],
    role: "Advocates",
    presenter: [
      "The workbench can draft agreements, affidavits, plea documents, letters, notices and motions from the matter. Help me write starts from your own instruction instead of making up a fact pattern.",
      "Highlight a passage first so a refinement or insertion is anchored to that exact text. The assistant does not file anything in court, commission affidavits or write records on its own."
    ]
  },
  {
    section: "AI TASKS",
    title: "Research, refine and ask",
    lede: "These tasks help with a question but still stay inside the open document.",
    shots: [s("43-task-research", "Research legal question"), s("44-task-refine", "Refine selection"), s("45-task-ask", "Ask a question")],
    bullets: [
      "Research answers a Kenyan legal question using the open document and general knowledge.",
      "Refine and Ask work best with a highlighted passage so the answer can be anchored to it.",
      "Verify every point against the cited source before you use it in advice."
    ],
    try: [
      "Highlight one paragraph, reopen the workbench and choose Refine selection.",
      "Compare the anchored result with the original wording."
    ],
    role: "Advocates",
    presenter: [
      "Research answers a Kenyan legal question using the open document and general knowledge. It is not a licence to pull in external law databases.",
      "Refine and Ask work best when you highlight a passage first, so the answer stays tied to those words. Verify every statement against the cited source before anyone uses it in advice."
    ]
  },
  {
    section: "AI WORKBENCH",
    title: "Multi-step goals",
    lede: "Describe an outcome and the agent shows its plan before it runs anything.",
    shots: [s("13-workbench", "Multi-step goal builder")],
    bullets: [
      "For example: review a matter and draft an affidavit, or find filing deadlines and prepare a motion.",
      "The plan lists the steps; you can remove steps before running.",
      "Each step uses the existing audited AI doors — the recorded, supervised routes — one at a time.",
      "Facts, dates and text still need the same human confirmations.",
      "Stop agent cancels the remaining steps."
    ],
    role: "Advocates and supervised staff",
    presenter: [
      "Instead of running one task at a time, you can describe an outcome — for example, review the matter and draft an affidavit. The agent (the helper that lines up the steps) shows its plan first, and you can remove steps before anything runs.",
      "Each step uses the same audited AI doors, one at a time. Facts, dates and text still need the same human confirmations. Stop cancels the remaining steps."
    ]
  },
  {
    section: "AI SAFETY",
    title: "Approval-gated insertion",
    lede: "AI text stays a proposal until you approve it.",
    shots: [s("12-ai-rail", "Answer rail actions"), s("14-resizable-split", "Proposal beside the source")],
    bullets: [
      "Inserted or replaced AI answer text turns blue and stays unsaved.",
      "Autosave pauses until you click Approve in the page chip (the small label on the page) or the AI rail (the side panel).",
      "Reject puts the old wording back in one step.",
      "The menu says “AI assistant” because the reply may come from OpenRouter or Gemini, two AI services."
    ],
    try: [
      "In a training document, insert a short AI proposal, then click Reject.",
      "Try again and click Approve, so you can see both outcomes."
    ],
    role: "Advocates — the final approval is yours",
    presenter: [
      "Writing is the last place we let AI in, and only after a person says yes. When you insert AI text or use it to replace something, it shows up blue and unsaved.",
      "Autosave is deliberately paused until you click Approve in the page chip or the AI rail. Reject puts the old wording back in one step.",
      "The menu says “AI assistant” because the answer may come from OpenRouter rather than Gemini. Both are AI services that supply the reply."
    ]
  },
  {
    section: "AI SAFETY",
    title: "Stop, providers and honest failures",
    lede: "Stop a run and see exactly what happened when the AI service is unavailable.",
    shots: [s("13-workbench", "Workbench controls")],
    bullets: [
      "Stop cancels the browser request and the call to the provider (the AI service that supplies the answer).",
      "A stopped run inserts and saves nothing. No answer arrives later, and no quota is used on work you abandon.",
      "The screen lists what was tried, for example “openrouter: rate-limited → gemini: rate-limited”.",
      "OpenRouter is tried first by default; Gemini is the automatic second try.",
      "Live provider scoring in the test suite is skipped by default, to protect quota."
    ],
    role: "Everyone — especially anyone watching AI spend",
    presenter: [
      "Stop cancels both the browser request and the call to the provider — the AI service that supplies the answer. A stopped run inserts and saves nothing, no answer turns up later, and no quota is used on work that was abandoned.",
      "When a provider is unavailable, the screen shows what was tried — for example “openrouter: rate-limited → gemini: rate-limited” — instead of a vague error. OpenRouter is tried first and Gemini second.",
      "The test suite skips live provider scoring by default, so it does not burn through quota."
    ]
  },
  {
    type: "divider",
    section: "05",
    title: "Quick reference by role",
    lede: "What each seat in the firm needs to remember.",
    shots: [s("25-access-roles", "Access and roles")],
    presenter: [
      "Hand this section to each role in the firm. It covers what Owners and Managers do, what Editors, Commenters and Guests can do, and what makes the Admin account different."
    ]
  },
  {
    section: "ROLES",
    title: "Owners and managers",
    lede: "Owners and Managers handle day-to-day supervision, sharing and approvals.",
    shots: [s("25-access-roles", "Access panel"), s("26-approvals", "Approvals"), s("27-audit", "Audit log")],
    bullets: [
      "Managers share documents and manage access levels 1–3.",
      "Owners manage Managers and Owners; only Admin manages Admin.",
      "Owners and Admin answer deletion requests.",
      "Managers and above can read the audit trail (the record of who did what) and the billing snapshot."
    ],
    role: "Managers / Owners",
    presenter: [
      "Managers handle the daily work: sharing documents and managing access levels 1–3. Owners manage Managers and other Owners; only Admin manages Admin.",
      "Owners and the Admin answer deletion requests. Managers and above can read the audit trail and the billing snapshot."
    ]
  },
  {
    section: "ROLES",
    title: "Editors, commenters and guests",
    lede: "Most people use a much smaller set of tools.",
    shots: [s("33-guest-drive", "Guest view"), s("20-share-dialog", "Shared access"), s("12-ai-rail", "AI rail")],
    bullets: [
      "Editors write and save normal document text.",
      "Commenters can add comments; Guests read only what was shared with them.",
      "No one can skip the workbench (the supervised AI screen) to start an AI task.",
      "Accepted facts stay visible after the AI panel closes."
    ],
    role: "Editors / Commenters / Guests",
    presenter: [
      "Most people live in this smaller world. Editors write and save normal document text, Commenters can add comments, and Guests read only what was shared with them.",
      "Nobody can skip the workbench (the supervised AI screen) to start an AI task. Accepted facts stay in the rail (the side panel) after the AI panel closes."
    ]
  },
  {
    section: "ROLES",
    title: "The Admin seat",
    lede: "The Admin account carries a lot of responsibility and a few deliberate limits.",
    shots: [s("32-setup", "Setup"), s("25-access-roles", "Access control"), s("27-audit", "Audit")],
    bullets: [
      "Only Admin can appoint, change or delete another Admin.",
      "Admin is password-only and created through /setup with a one-time token (a code you can use only once).",
      "Admin can see and recover confidential documents, and answers deletion requests.",
      "Admin 2FA (two-factor sign-in) is not implemented in this release; treat the secret as high-value and rotate it when required."
    ],
    role: "Admin only",
    presenter: [
      "The Admin account carries a lot of responsibility and a few deliberate limits. Only Admin can appoint, change or remove another Admin, and the account uses a password only. It is created through /setup with a one-time token (a code you can use only once).",
      "Admin can see and recover confidential documents and answers deletion requests. Admin 2FA (two-factor sign-in) is not implemented in this release, so treat the secret as high-value and rotate it when required."
    ]
  },
  {
    type: "divider",
    section: "06",
    title: "Go live",
    lede: "What still needs an owner decision before we reach the public internet.",
    shots: [s("01-login", "Login")],
    presenter: [
      "Last section: what still needs a human decision before we expose this to the public internet. The application is shaped the right way, but the deployment (going live) choices belong to the firm."
    ]
  },
  {
    section: "RELEASE",
    title: "Recent hardening",
    lede: "Recent releases tightened security, grounding (AI answers tied to sources), fees and the writing screen.",
    shots: [s("01-login", "Repaired sign-in")],
    bullets: [
      "v6.36 — an origin/CSRF boundary (a check that blocks requests from other sites) and a security regression suite (tests that catch old bugs coming back).",
      "v6.37 — grounded proposals, quote checks and visible citation status (you can see whether the source was checked).",
      "v6.38 — a document/AI split you can resize, with the width saved in the browser.",
      "v6.39 — sign-in works through tunnels, with plain, honest error messages.",
      "v6.40 — an ARO-guided matter fee estimate with rule tables and permission checks.",
      "v6.41 — cited billing defaults, court-link checks, yearly Idd/Eid dates and legal hold with a 60-day Secure Bin.",
      "Prisma (our database library) stays on 6.19.3; a targeted effect override clears the high security warning without a downgrade."
    ],
    role: "Owners / Admin",
    presenter: [
      "A quick history: v6.36 added an origin/CSRF boundary — a check that blocks requests from other sites — plus a security regression suite (tests that catch old bugs coming back). v6.37 kept proposals tied to sources, checked quotes and showed citation status.",
      "v6.38 gave us a document/AI split you can resize, with the width saved in the browser. v6.39 fixed sign-in through tunnels and gave clearer error messages.",
      "v6.40 added the ARO-guided matter fee estimate with rule tables and permission checks. v6.41 added cited billing defaults, court-link checks, yearly Idd/Eid dates and legal hold with a 60-day Secure Bin.",
      "Prisma (our database library) stays on 6.19.3. A targeted effect override clears the high security warning without a downgrade."
    ]
  },
  {
    section: "PRODUCTION",
    title: "Go-live checklist",
    lede: "The app is ready in shape; these are the settings and decisions for going live.",
    bullets: [
      "Set AUTH_URL, NEXTAUTH_URL and APP_ORIGIN to the real HTTPS domain (the secure web address); keep AUTH_TRUST_HOST=true.",
      "allowedDevOrigins is for development only and must not be relied on in production.",
      "Rotate (replace with new values) AUTH_SECRET, SETUP_TOKEN, the Admin password, and the Google, Gemini and OpenRouter secrets before launch.",
      "Start from an empty database; never ship the seeded (preloaded) demo accounts.",
      "Put the service behind a TLS (encrypted connection) reverse proxy (a secure front door) that forwards the Host header and enforces request limits.",
      "Add WAF/CAPTCHA at the edge for the public intake form — a WAF filters bad traffic, and a CAPTCHA asks visitors to prove they are people.",
      "Decide on Admin 2FA (two-factor sign-in), shared rate-limit storage (one count shared across servers) and managed database/object storage for scale."
    ],
    try: [
      "Owner: go through each item with the deployment lead before go-live."
    ],
    role: "Owner / Admin / Deployment lead",
    presenter: [
      "This is the owner’s checklist before launch. Point the sign-in settings at the real HTTPS address — AUTH_URL, NEXTAUTH_URL and APP_ORIGIN — and keep AUTH_TRUST_HOST=true. Leave development-only origins (allowedDevOrigins) behind.",
      "Rotate (replace with new values) AUTH_SECRET, SETUP_TOKEN, the Admin password and the Google, Gemini and OpenRouter secrets. Start with an empty database — never ship the seeded (preloaded) demo accounts.",
      "Put the service behind a TLS (encrypted connection) reverse proxy that forwards the Host header and enforces request limits. Add WAF/CAPTCHA at the edge for the public intake form, and decide about Admin 2FA (two-factor sign-in), shared rate-limit storage and managed database/object storage for scale."
    ]
  },
  {
    section: "LEGAL & SECURITY",
    title: "Boundaries that remain firm decisions",
    lede: "The code enforces access and keeps an audit trail; people must approve the rest.",
    shots: [s("35-confidential-document", "Confidentiality in practice"), s("27-audit", "Audit trail")],
    bullets: [
      "No adding Kenya Law material or RAG (AI search over stored documents) without the required licence and terms.",
      "No firm precedent bank (past cases) or clause bank (reusable wording) is bundled with the AI.",
      "Scanned PDFs with empty extracted text are skipped; OCR (turning images of words into text) is a separate decision.",
      "Strict CSP (browser rules on what can load), shared rate-limit storage and edge throttling (slowing requests before they reach us) are deployment choices.",
      "Free-tier provider routing (sending work to a free AI service) is for testing, not privileged material."
    ],
    role: "Owners / Managing partners",
    presenter: [
      "The system enforces access and keeps an audit trail, but some choices are for the firm. There is no Kenya Law material or RAG (AI search over stored documents) without the right licence, and no bundled precedent or clause bank.",
      "Scanned PDFs with empty extracted text are skipped unless someone decides to add OCR (turning images of words into text). Strict CSP (browser rules), shared rate-limit storage and edge throttling are deployment choices. Free-tier routing is for testing, not for privileged material."
    ]
  },
  {
    section: "APPENDIX",
    title: "Demo accounts and screenshot index",
    lede: "Everything here came from the live v6.41.0 build on " + CAPTURED + ".",
    shots: [s("02-drive", "Live Drive")],
    bullets: [
      "Shared demo password: mgg1234 — training only, never production.",
      "Owners: gicharu.k@mgg.co.ke · kenneth.m@mgg.co.ke · gicharu.m@mgg.co.ke",
      "Manager: david.karanja@mgg.co.ke · Editor: catherine.muthoni@mgg.co.ke",
      "Guest/client: nova.ondari@mgg.co.ke",
      "57 screenshots live in training/screenshots; this HTML embeds optimised copies.",
      "The ARO library has common figures entered from the cited Order; billing defaults still start at zero.",
      "Deck source: scripts/build-training-deck.mjs · capture: scripts/capture-training-*.mjs"
    ],
    role: "Trainers",
    presenter: [
      "Everything shown came from the live v6.41.0 training build on 30 November 2026. The shared demo password is for training only — stress that it must never be used in production.",
      "The appendix lists which account is an Owner, Manager, Editor or Guest, so the trainer can switch roles during the session. The screenshot files and the scripts that built this deck are named here for anyone who needs to update it.",
      "Point out that ARO figures are entered from the cited Order but stay working estimates until later amendments and current court fees are checked. Billing defaults still start at zero."
    ]
  }
];

// ---------- Screenshot embedding ----------
const shots = new Map();
for (const slide of slides) {
  for (const shot of slide.shots || []) {
    if (shots.has(shot.id)) continue;
    const png = readFileSync(resolve(SHOT_DIR, `${shot.id}.png`));
    const jpeg = await sharp(png)
      .resize({ width: 1440, withoutEnlargement: true })
      .jpeg({ quality: 82, mozjpeg: true })
      .toBuffer();
    shots.set(shot.id, `data:image/jpeg;base64,${jpeg.toString('base64')}`);
  }
}
console.log(`Embedded ${shots.size} screenshots.`);

// ---------- HTML rendering ----------
const renderShots = (slide) => {
  if (!slide.shots?.length) return '';
  const layout = slide.layout || (slide.shots.length >= 6 ? 'grid' : slide.shots.length >= 3 ? 'trio' : slide.shots.length === 2 ? 'duo' : 'single');
  return `<div class="visual ${layout}">${slide.shots
    .map((shot) => `<figure class="shot"><img data-shot="${esc(shot.id)}" alt="${esc(shoteLabel(slide, shot))}"><figcaption>${esc(shot.label)}</figcaption></figure>`)
    .join('')}</div>`;
};

function shoteLabel(slide, shot) {
  return shot.label ? `${slide.title} — ${shot.label}` : slide.title;
}

const renderList = (items, ordered = false) => {
  if (!items?.length) return '';
  const tag = ordered ? 'ol' : 'ul';
  return `<${tag}>${items.map((item) => `<li>${esc(item)}</li>`).join('')}</${tag}>`;
};

const renderNotes = (slide) => {
  if (!slide.bullets?.length && !slide.try?.length && !slide.role) return '';
  return `<aside class="notes">
    ${slide.bullets?.length ? `<section class="card"><h3>What to remember</h3>${renderList(slide.bullets)}</section>` : ''}
    ${slide.try?.length ? `<section class="card try"><h3>Try it</h3>${renderList(slide.try, true)}</section>` : ''}
    ${slide.role ? `<section class="card role"><h3>Role note</h3><p>${esc(slide.role)}</p></section>` : ''}
  </aside>`;
};

const renderSlide = (slide, index, total) => {
  const n = String(index + 1).padStart(2, '0');
  if (slide.type === 'divider') {
    return `<section class="slide divider" data-title="${esc(slide.title)}" data-section="${esc(slide.section)}">
      <div class="slide-inner">
        <div class="divider-copy">
          <div class="section-mark">${esc(slide.section)}</div>
          <h1>${esc(slide.title)}</h1>
          <p class="lede">${esc(slide.lede)}</p>
          <div class="divider-rule"></div>
        </div>
        ${renderShots(slide)}
      </div>
      <footer><span>MGG Drive · v${VERSION}</span><span>${n} / ${total}</span></footer>
    </section>`;
  }
  const heroClass = slide.type === 'hero' ? ' hero' : '';
  return `<section class="slide${heroClass}" data-title="${esc(slide.title)}" data-section="${esc(slide.section)}">
    <div class="slide-inner">
      <header class="slide-head">
        <div class="head-top"><span class="eyebrow">${esc(slide.section)}</span><span class="brand"><span class="brand-dot"></span> MGG DRIVE</span></div>
        <h1>${esc(slide.title)}</h1>
        <p class="lede">${esc(slide.lede)}</p>
      </header>
      <div class="slide-body">
        ${renderShots(slide)}
        ${renderNotes(slide)}
      </div>
    </div>
    <footer><span>MGG Drive · v${VERSION}</span><span>${esc(slide.section)}</span><span>${n} / ${total}</span></footer>
  </section>`;
};

const total = slides.length;
const shotObject = Object.fromEntries(shots);

// Speaker notes no longer appear on the slide. They are exported here and
// written into the real PowerPoint/Google Slides notes area by the PPTX export.
const notes = slides.map((slide, i) => {
  const paragraphs = Array.isArray(slide.presenter) ? slide.presenter : slide.presenter ? [slide.presenter] : [];
  return {
    number: i + 1,
    section: slide.section ?? '',
    title: slide.title ?? '',
    paragraphs,
  };
});
writeFileSync(NOTES_OUT, JSON.stringify(notes, null, 2), 'utf8');

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>MGG Drive — Firm Training (v${VERSION})</title>
<style>
:root{--bg:#f1f5f7;--surface:#ffffff;--surface2:#eaf0f4;--line:#c5d1d9;--text:#102132;--muted:#46596a;--gold:#8c1d2c;--gold2:#6f1623;--teal:#0c5d59;--red:#a62433;--radius:16px}
*{box-sizing:border-box}
html,body{height:100%;margin:0}
body{background:linear-gradient(180deg,#f8fafb 0%,var(--bg) 100%);color:var(--text);font-family:Segoe UI,Aptos,Inter,system-ui,-apple-system,sans-serif;overflow:hidden}
.deck{position:relative;width:100vw;height:100vh;overflow:hidden}
.slide{position:absolute;inset:0;display:none;padding:26px 30px 52px;animation:fade .2s ease}
.slide.active{display:block}
@keyframes fade{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:none}}
.slide-inner{height:100%;max-width:1560px;margin:0 auto;display:flex;flex-direction:column;gap:16px;min-height:0}
.slide-head{flex:0 0 auto}
.head-top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px}
.eyebrow,.brand{font-size:11px;letter-spacing:.16em;text-transform:uppercase;font-weight:800;color:var(--gold)}
.brand{color:var(--muted);display:flex;align-items:center;gap:8px;letter-spacing:.12em}
.brand-dot{width:9px;height:9px;border-radius:50%;background:var(--gold);box-shadow:0 0 0 4px rgba(140,29,44,.1)}
h1{font-size:clamp(29px,3vw,46px);line-height:1.1;margin:0 0 7px;letter-spacing:-.02em;color:var(--text)}
.lede{margin:0;color:var(--muted);font-size:clamp(14px,1.15vw,18px);line-height:1.5;max-width:105ch}
.slide-body{flex:1 1 auto;min-height:0;display:grid;grid-template-columns:minmax(0,1.55fr) minmax(330px,.8fr);gap:16px}
.visual{min-height:0;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:12px;display:flex;align-items:center;justify-content:center;gap:10px;box-shadow:0 12px 30px rgba(31,54,72,.08)}
.visual.single .shot{width:100%;height:100%}
.visual.duo{display:grid;grid-template-columns:1fr 1fr}
.visual.trio{display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}
.visual.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));grid-auto-rows:1fr;gap:8px;padding:10px}
.shot{display:flex;flex-direction:column;align-items:center;justify-content:center;min-width:0;min-height:0;margin:0;gap:6px}
.shot img{width:100%;height:100%;min-height:0;object-fit:contain;border-radius:9px;background:#e7edf1;border:1px solid var(--line);box-shadow:0 5px 16px rgba(31,54,72,.12)}
.shot figcaption{font-size:11px;color:var(--muted);text-align:center;letter-spacing:.01em;font-weight:600}
.visual.grid .shot figcaption{font-size:10px}
.notes{min-height:0;overflow:auto;display:flex;flex-direction:column;gap:9px;padding-right:4px;scrollbar-width:thin;scrollbar-color:#94a9b9 transparent}
.card{background:var(--surface);border:1px solid var(--line);border-left:4px solid var(--gold);border-radius:12px;padding:11px 14px;box-shadow:0 6px 18px rgba(31,54,72,.06)}
.card h3{margin:0 0 6px;font-size:11px;letter-spacing:.13em;text-transform:uppercase;color:var(--gold)}
.card p,.card li{font-size:13px;line-height:1.45;color:#1d3042}
.card ul,.card ol{margin:0;padding-left:18px}
.card li+li{margin-top:4px}
.card.try{border-left-color:var(--teal)}
.card.try h3{color:var(--teal)}
.card.role{border-left-color:#356a8f;background:#f4f9fc}
.card.role p{margin:0;color:#244e6c;font-weight:700}
footer{position:absolute;left:30px;right:30px;bottom:14px;display:flex;justify-content:space-between;gap:12px;font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);border-top:1px solid var(--line);padding-top:8px}
.divider .slide-inner{flex-direction:row;align-items:center;justify-content:space-between;gap:40px}
.divider-copy{flex:1 1 45%;max-width:720px}
.section-mark{display:inline-flex;align-items:center;justify-content:center;width:64px;height:64px;border-radius:16px;border:2px solid var(--gold);color:var(--gold);background:#fff;font-weight:900;font-size:20px;letter-spacing:.05em;margin-bottom:22px}
.divider h1{font-size:clamp(46px,6vw,82px);letter-spacing:-.035em;margin-bottom:16px;color:var(--gold)}
.divider .lede{font-size:clamp(16px,1.6vw,21px);max-width:46ch}
.divider-rule{width:110px;height:5px;border-radius:5px;background:linear-gradient(90deg,var(--gold),var(--teal));margin-top:24px}
.divider .visual{flex:1 1 48%;height:72%;border-radius:20px}
.hero .slide-body{grid-template-columns:minmax(0,1.3fr) minmax(330px,.7fr)}
.hero h1{font-size:clamp(44px,5.2vw,74px);letter-spacing:-.035em;color:var(--gold)}
.hero .lede{max-width:60ch}
.nav{position:fixed;z-index:20;left:50%;bottom:14px;transform:translateX(-50%);display:flex;align-items:center;gap:6px;background:rgba(255,255,255,.96);border:1px solid var(--line);border-radius:999px;padding:6px 8px;box-shadow:0 10px 28px rgba(31,54,72,.18)}
.nav button{appearance:none;border:0;background:transparent;color:var(--text);font:inherit;font-size:12px;font-weight:800;letter-spacing:.04em;padding:7px 11px;border-radius:999px;cursor:pointer}
.nav button:hover{background:#eef2f5;color:var(--gold)}
.nav button:focus-visible,.overview button:focus-visible{outline:2px solid var(--teal);outline-offset:2px}
.counter{min-width:66px;text-align:center;color:var(--muted);font-variant-numeric:tabular-nums;font-size:12px;font-weight:700}
.progress{position:fixed;z-index:21;left:0;top:0;height:4px;background:linear-gradient(90deg,var(--gold),var(--teal));transition:width .25s ease}
.overlay{position:fixed;z-index:40;inset:0;background:rgba(239,244,247,.94);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;padding:30px}
.overlay[hidden]{display:none}
.panel{width:min(1120px,100%);max-height:86vh;overflow:auto;background:var(--surface);border:1px solid var(--line);border-radius:18px;padding:24px;box-shadow:0 24px 70px rgba(31,54,72,.22)}
.panel-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:18px}
.panel-head h2{margin:0;font-size:22px;color:var(--gold)}
.panel-head button,.help-close{background:var(--surface2);border:1px solid var(--line);color:var(--text);border-radius:10px;padding:8px 12px;cursor:pointer;font:inherit;font-size:12px;font-weight:700}
.index{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px}
.index button{text-align:left;background:#f6f9fa;border:1px solid var(--line);color:var(--text);border-radius:10px;padding:10px 12px;cursor:pointer;font:inherit;font-size:12px;line-height:1.35}
.index button:hover{border-color:var(--gold);color:var(--gold)}
.index button span{display:block;color:var(--muted);font-size:10px;letter-spacing:.1em;text-transform:uppercase;margin-bottom:4px}
.keys{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:10px;margin:0}
.keys div{background:#f6f9fa;border:1px solid var(--line);border-radius:12px;padding:12px 14px;font-size:13px;color:var(--muted)}
.keys kbd{display:inline-block;background:#fff;border:1px solid var(--line);border-bottom-width:2px;border-radius:6px;padding:1px 7px;color:var(--gold);font:inherit;font-size:12px;margin-right:6px}
@media (max-width:1100px){.slide{padding:18px 18px 50px}.slide-body,.hero .slide-body{grid-template-columns:1fr;grid-template-rows:minmax(0,1.25fr) minmax(0,.75fr)}.notes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));overflow:auto}.divider .slide-inner{flex-direction:column;justify-content:center}.divider .visual{height:42%;width:100%}.divider h1{font-size:clamp(38px,7vw,62px)}footer{left:18px;right:18px}}
@media (max-width:720px){body{overflow:auto}.slide{padding:16px 12px 76px}.slide-body,.hero .slide-body{grid-template-columns:1fr;grid-template-rows:auto auto}.notes{display:flex}.visual.duo,.visual.trio,.visual.grid{grid-template-columns:1fr 1fr}.visual.grid{grid-template-columns:1fr 1fr;grid-auto-rows:auto}.visual img{max-height:42vh}.nav{bottom:8px;width:calc(100% - 20px);justify-content:center}.divider .visual{display:none}footer{bottom:54px}}
@media print{@page{size:landscape;margin:0}body{overflow:visible;background:#fff}.deck{height:auto}.slide,.slide.active{position:relative;display:block!important;width:100%;height:100vh;page-break-after:always;break-after:page;animation:none}.nav,.progress,.overlay{display:none!important}.slide-inner{height:calc(100vh - 40px)}}
</style>
</head>
<body>
<div class="progress" id="progress"></div>
<main class="deck" id="deck">
${slides.map((slide, i) => renderSlide(slide, i, total)).join('\n')}
</main>
<div class="nav" role="navigation" aria-label="Slideshow controls">
  <button id="prev" type="button" aria-label="Previous slide">← PREV</button>
  <span class="counter" id="counter">01 / ${total}</span>
  <button id="next" type="button" aria-label="Next slide">NEXT →</button>
  <button id="indexBtn" type="button" aria-label="Open slide index">INDEX</button>
  <button id="helpBtn" type="button" aria-label="Keyboard help">?</button>
</div>
<div class="overlay" id="indexOverlay" hidden>
  <div class="panel" role="dialog" aria-modal="true" aria-labelledby="indexTitle">
    <div class="panel-head"><h2 id="indexTitle">Slide index</h2><button id="indexClose" type="button">Close</button></div>
    <div class="index" id="indexGrid"></div>
  </div>
</div>
<div class="overlay" id="helpOverlay" hidden>
  <div class="panel" role="dialog" aria-modal="true" aria-labelledby="helpTitle">
    <div class="panel-head"><h2 id="helpTitle">Keyboard shortcuts</h2><button id="helpClose" type="button" class="help-close">Close</button></div>
    <div class="keys">
      <div><kbd>→</kbd><kbd>Space</kbd>Next slide</div>
      <div><kbd>←</kbd>Previous slide</div>
      <div><kbd>Home</kbd><kbd>End</kbd>First / last slide</div>
      <div><kbd>O</kbd>Slide index</div>
      <div><kbd>?</kbd>This help</div>
      <div><kbd>Esc</kbd>Close an overlay</div>
    </div>
  </div>
</div>
<script>
const SHOTS=${JSON.stringify(shotObject)};
document.querySelectorAll('img[data-shot]').forEach((img)=>{const src=SHOTS[img.dataset.shot];if(src)img.src=src;});
const slideEls=[...document.querySelectorAll('.slide')];
const progress=document.getElementById('progress');
const counter=document.getElementById('counter');
const prev=document.getElementById('prev');
const next=document.getElementById('next');
const indexOverlay=document.getElementById('indexOverlay');
const helpOverlay=document.getElementById('helpOverlay');
let current=0;
function show(i){
  current=Math.max(0,Math.min(slideEls.length-1,i));
  slideEls.forEach((el,n)=>el.classList.toggle('active',n===current));
  counter.textContent=String(current+1).padStart(2,'0')+' / '+slideEls.length;
  progress.style.width=((current+1)/slideEls.length*100)+'%';
  prev.disabled=current===0;
  next.disabled=current===slideEls.length-1;
  const title=slideEls[current].dataset.title||'MGG Drive training';
  document.title=title+' — MGG Drive v${VERSION}';
  history.replaceState(null,'','#slide-'+(current+1));
}
function toggle(overlay,force){
  const open=force===undefined?overlay.hidden:force;
  overlay.hidden=!open;
  if(open){const b=overlay.querySelector('button');if(b)b.focus();}
}
document.getElementById('indexGrid').innerHTML=slideEls.map((el,i)=>'<button type="button" data-go="'+i+'"><span>'+(el.dataset.section||'')+'</span>'+String(i+1).padStart(2,'0')+' · '+(el.dataset.title||'')+'</button>').join('');
document.getElementById('indexGrid').addEventListener('click',(e)=>{const b=e.target.closest('button[data-go]');if(b){toggle(indexOverlay,false);show(Number(b.dataset.go));}});
prev.addEventListener('click',()=>show(current-1));
next.addEventListener('click',()=>show(current+1));
document.getElementById('indexBtn').addEventListener('click',()=>toggle(indexOverlay,true));
document.getElementById('helpBtn').addEventListener('click',()=>toggle(helpOverlay,true));
document.getElementById('indexClose').addEventListener('click',()=>toggle(indexOverlay,false));
document.getElementById('helpClose').addEventListener('click',()=>toggle(helpOverlay,false));
[indexOverlay,helpOverlay].forEach((o)=>o.addEventListener('click',(e)=>{if(e.target===o)toggle(o,false);}));
document.addEventListener('keydown',(e)=>{
  if(!indexOverlay.hidden||!helpOverlay.hidden){if(e.key==='Escape'||e.key==='o'||e.key==='O'||e.key==='?'){toggle(indexOverlay,false);toggle(helpOverlay,false);}return;}
  if(['ArrowRight','PageDown',' ','Enter'].includes(e.key)){e.preventDefault();show(current+1);}
  else if(['ArrowLeft','PageUp'].includes(e.key)){e.preventDefault();show(current-1);}
  else if(e.key==='Home'){e.preventDefault();show(0);}
  else if(e.key==='End'){e.preventDefault();show(slideEls.length-1);}
  else if(e.key==='o'||e.key==='O'){e.preventDefault();toggle(indexOverlay,true);}
  else if(e.key==='?'){e.preventDefault();toggle(helpOverlay,true);}
});
const hash=Number((location.hash.match(/slide-(\\d+)/)||[])[1]);
show(Number.isFinite(hash)&&hash>0?hash-1:0);
</script>
</body>
</html>
`;

writeFileSync(OUT, html, 'utf8');
console.log(`Wrote ${OUT} (${(Buffer.byteLength(html) / 1024 / 1024).toFixed(2)} MB, ${total} slides).`);
