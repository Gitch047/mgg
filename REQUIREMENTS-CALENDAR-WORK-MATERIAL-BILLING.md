# New requirements — calendar, work material, billing, invites and deletion

**Status:** first build complete; smaller build choices still open  
**Date recorded:** 25 Nov 2026  
**Source:** client meeting notes and follow-up decisions

This document records what the firm wants next. It is written in everyday
language on purpose. The first build pass now implements the main direction;
section 11 still lists the smaller choices to settle during build.

---

## 1. Calendar dates

### 1.1 Two kinds of date

Every diary entry must say what kind of date it is.

- **Actual event date** — the real court date, registry visit, filing deadline
  or meeting. Shown as a **solid deep red chip with white text** and a calendar
  icon.
- **Internal prep date** — work done before the real event, such as witness
  prep or file checking. Shown as a **solid deep teal chip with white text** and
  a clock icon.

The calendar must also show the words and an icon, not just the colour. Red and
teal are chosen for strong contrast. Because colour alone is not enough for
every user, the kind stays readable on every chip.

On the month grid, a prep entry is named **Prep Event** followed by the first
three words of its title. An actual event is named by its own **Label**; if the
Label is longer than three words, the chip uses the first three words. The full
Label stays in the chip's tooltip and in the event detail dialog, so shortening
the chip never loses the record.

### 1.2 Timed events

Court dates usually have a time, for example **9:00 AM**. Timed events must
store and show that time in **Nairobi time**.

All-day dates are still needed for things like filing deadlines. They can stay
as plain dates with no time attached.

### 1.3 Prep dates

Both ways of adding a prep date are supported:

- **Manual** — the user adds a prep date and links it to the real event.
- **Automatic** — the user chooses a lead time, such as three days before, and
  the app creates the linked prep date.

If the real event moves, an automatic prep date moves with it. A manual prep
date stays where the user put it.

The automatic/manual fact and the lead time have their own `prepLeadDays` field
on the date — not a hidden tag in Notes. Notes stay human text that the user
owns. The detail view says **Automatic prep — n working day(s) before** or
**Manual prep**. Older records that carried the hidden marker were backfilled
with `npm run db:backfill-prep`; that script can be run again safely.

Prep dates must avoid weekends and Kenyan public holidays:

- automatic prep that lands on a weekend or public holiday moves back to the
  last working day
- manual prep on a weekend or public holiday shows a warning naming the reason,
  and offers to move it back
- the user can still keep that date if they really need to

The working-day rule includes fixed national holidays, Good Friday and Easter
Monday, and a checked list of Idd/Eid and observed dates. Idd/Eid dates depend
on moon sighting, so the list must be reviewed against the Gazette each year.

### 1.4 Virtual court hearings

For virtual court dates, the app should hold a controlled **Court Directory**:

- court
- magistrate or judge
- meeting platform, such as Zoom or Google Meet
- hearing URL
- date last checked
- who updated it

When creating a virtual court event, the user can select the court and the
magistrate/judge, or use the searchable picker: typing a magistrate or judge's
name finds their saved link; typing a court or location such as **Milimani** or
**Nairobi** suggests the officials at that court, grouped by court. Choosing a
result fills the court, official and meeting URL together. The same picker lets
management find a saved link to edit in **Court links**. It searches the curated
directory already loaded in the dialog, so no extra service is needed while the
list stays small.

The user may also paste a meeting URL by hand on one date. That stays on that
date, is labelled **Meeting link (changed)**, and must not silently rewrite the
main directory. If the directory is later updated, existing events using the
directory link can offer a “refresh from directory” prompt.

Only the assigned user, Owner/Admin, and people explicitly invited to that
resource should see the meeting link.

Management can add many links at once by pasting one line per link in the format
`court | magistrate or judge | platform | link | date checked`. The date checked
is optional. The bulk add creates any missing court, saves each official's link,
and keeps an audit row for every link. It does not change existing calendar
dates.

---

## 2. Personal calendars and the master calendar

Every registered internal user gets their own calendar.

The Owner sees a **master calendar** with entries from all users. The Admin has
the same master calendar view. Access is filtered on the server, not just hidden
in the screen.

Users invited in only to hold a brief do **not** get a personal calendar. They
see only the resource they were invited to.

The master calendar should filter by:

- user
- department
- client or matter
- event type
- date
- status

---

## 3. Notifications

Calendar events should behave much like a phone calendar.

Notifications are needed:

- when an event is created
- the day before an event
- on the morning of an all-day event
- 30 minutes before a timed event and at its start time
- when an event is changed or cancelled
- when work material is added, showing what was added

Assigned users get immediate personal reminders.

The Owner gets **one daily summary**, not a separate bell for every calendar
entry. The summary should include:

- new entries created the day before
- today’s events
- work material added
- events marked “not needed”
- events with no work material after they elapsed
- overdue items

---

## 4. Work material

### 4.1 Name

Do not call it “upload proof” in the interface.

Use:

- **Add to matter file** for the button
- **Work material** for the section
- **Matter file check** for the Owner dashboard
- statuses such as **Nothing added yet**, **Added**, **Checked**, **Marked not
  needed**, **Needs checking**

### 4.2 What counts

Court and registry events should normally require work material. Internal prep
dates should not, otherwise people will upload documents just to clear the
flag.

The work material is the documents added to the **matter file**. The calendar
entry should show what was added and link to it. Notifications should show the
same thing. From the date itself, the user can:

- pick a document already in the matter;
- pick a whole folder in the matter as one **live** work-material item; or
- upload a new file straight into the matter and link it.

A live folder link shows the folder name and how many documents are inside it.
Documents added to that folder later stay part of the work material. Opening the
item opens the folder, not a copied list.

**Overdue** and **Added** can both be true at once. Overdue says the date has
passed. Added says the work material has been linked. One does not replace the
other; both must remain visible in the event detail and the Owner dashboard.
When an overdue date has work material linked, the **Added** badge must be
highlighted too — it must not sit there unstyled as if nothing happened.

The real date and the prep date must always keep their own words and colours.
A work-material status such as **Checked** is shown beside the event kind; it
never replaces the words **Actual event** or **Prep Event**.

Work material has its own quieter palette so it cannot be mistaken for a date
kind: **Checked** is blue, **Marked not needed** and **Challenge sent** are
grey/slate, and **Nothing added yet** has no strong colour. Amber stays for
warnings such as **Overdue** and a mismatch note, not for prep dates.

The upload control must look and feel like a real **Upload and add to matter
file** button, not a line of text. For a single file, the dialog asks two plain
questions before saving:

- “Create a new folder for this file?” with a folder name.
- “Rename this file before adding it?” with the current name filled in.

If a new folder is requested, the file is filed there inside the matter and the
folder is linked to the date. If no folder is requested, the file itself is
linked. When several files are later supported, they can share one optional new
folder name; per-file renaming is not required for a batch.

Managers, Owners and the Admin can change the assigned user and department from
the date itself, not only when creating the date.

### 4.3 “Not needed”

If a user says an event does not need work material, that must not make the
entry disappear.

The Owner dashboard must show **Marked not needed** with:

- who marked it
- when they marked it
- the reason, if one is required
- whether the Owner has challenged it

### 4.4 Checking

Work material can be checked by Manager, Owner and Admin. The record must keep:

- verified by
- verified at

### 4.5 Owner dashboard

The Owner must be able to click any dashboard entry and see:

- event title
- date and time
- event type
- assigned user
- client or matter
- court
- magistrate/judge
- virtual meeting link, if any
- whether work material is required
- documents added to the matter file
- who added them and when
- checked/not checked status
- verified by and verified at
- “not needed” reason, if marked

Quick buttons: **Open matter**, **Open document**, **Checked**, **Ask again**,
**Challenge not needed**.

### 4.6 Physical and virtual files

The system must help the firm check that virtual files stay in sync with the
physical file.

Each relevant event should carry:

- physical file reference or location
- reconciled yes/no, with date and user
- a mismatch report when the two do not agree

An audit trail alone is not enough for this check.

---

## 5. Roles and permissions

There are still **six roles**. Work material does not become a seventh role.

| Action | Who can do it |
|---|---|
| Add a calendar date | Editor and above |
| Add work material to their own event | The assigned internal user, including a Commenter |
| Add work material to another person’s event | Editor and above, Manager, Owner, Admin |
| Mark an event “not needed” | Assigned user or Editor and above |
| See “not needed” entries | Owner and Admin on the dashboard |
| Check/verify work material | Manager, Owner, Admin |
| Permanently delete work material | Owner and Admin only |
| Confirm a proposed calendar completion | Owner and Admin |
| Record, correct, apply, unapply or refund a Payment/Deposit | Owner and Admin |
| Issue, send or cancel an invoice | Manager, Owner, Admin (within billing scope) |
| Edit ARO rules or manage departments | Owner and Admin |
| Outside brief user | Only if invited to that resource with “add brief material” permission |

Outside users do not get checking rights, billing rights or a personal
calendar.

---

## 6. Billing

Billing may read calendar dates, but it must not post final charges silently.

The flow is:

1. an ACTUAL date is added (or later completed) on a client or matter
2. the app resolves the matter's ARO rule set and fee profile and creates a
   **draft charge** from the matching attendance, mention or filing rule;
   prep dates are never billable
3. a matter without opening fee details, a client-only date, or a rule gap
   still creates a draft, at zero, marked **Needs pricing**
4. a manager may correct the draft amount (with a short reason) or **reset** it
   to the ARO estimate; the rule figure stays recorded separately
5. a custom billing category and amount may be added by hand for work ARO and
   the diary do not cover; it enters the same pending queue
6. an actual receipt amount overrides the rule figure only when no human has
   corrected it
7. Manager/Owner/Admin approves the draft; only then does it become a real
   charge, and a rejection posts nothing
8. the client ledger can download a PDF statement for a chosen period; it lists
   approved, posted charges only, never pending drafts

Registry visits by clerks and departments must be handled the same way.

### v6.43 additions

- **Completion confirmation.** Marking an ACTUAL date completed proposes it;
  an Owner or Admin confirms or sends it back with a note. Only a confirmed
  completion makes the ARO draft approvable. A status change alone never posts
  money.
- **Derived stages.** Each draft is shown as Forecast, Overdue Forecast,
  Awaiting Confirmation, Ready to Approve, Posted, Not Billable or Manual
  Proposal. Scheduled dates carry forecast figures; completed dates carry
  incurred figures; only approved drafts are posted.
- **Payment/Deposit is an explicit ledger.** Deposits and charges are separate
  balances. A deposit reduces the amount due only after an Owner/Admin applies
  it to a posted charge. Apply, unapply, correct and refund actions are audited;
  approving a draft never consumes client money automatically. A matter-earmarked
  deposit may only pay that matter's charges, and its matter cannot be changed
  while live applications exist.
- **Four client documents.** Billing offers exactly four horizontal outputs:
  **Proposal/Forecast Sheet** (marked DRAFT — NOT AN INVOICE), **Invoice**,
  **Deposit Receipt** and **Statement**. The statement lists posted ledger
  activity only; invoices freeze posted charges and uninvoiced hours, less
  deposits explicitly applied, and show the amount due.
- **Invoice lifecycle.** Only posted/approved charges can be invoiced. An
  invoice carries a unique number, sent tracking, and a cancel action that
  returns its rows to the unbilled queue without deleting its history. Forecast
  or incurred drafts cannot be invoiced.
- **Money scope.** Owner/Admin see the firm-wide ledger. Managers see only the
  matters they are responsible for or hold a live grant on, including ledger
  rows, statements, proposals, deposits, receipt and invoice PDFs, invoice
  send/cancel, and the calendar's ARO cue. A client-wide invoice is visible to a
  manager only when every frozen line is inside their scope.

This follows the same rule as the AI work: propose first, then get human
confirmation.

---

## 7. Outside user invitations

An invite form should be available from:

- calendar event
- client or matter
- folder
- document

Fields:

- email address
- resource
- permission: view / comment / add brief material
- expiry date
- invited by

For brief holding, use an expiring **guest account**, not just a link. The
guest sees only the shared resource and the documents needed for the brief.
Access auto-expires after the event plus a short grace period. It can be revoked
earlier, and all activity is audited.

When the invite is created, the app records exactly which calendar date, client,
matter, folder or document was shared, with the permission, expiry and who sent
it. The inviter gets an invite link to send. When the guest opens that link, the
app goes straight to the **Create account** tab with their email already filled
in and a short note saying what they were invited to. Setting a password opens
the existing guest account — it does not create a second account and it does not
widen access. If they already set a password, the link sends them to Sign in
instead. The link is one-use and expires with the grant, or after 14 days when no
expiry was set.

There is no email delivery service wired in yet, so the invite link is copied
and sent by the inviter. The invitation itself stays in the app's audit trail.

---

## 8. Deletion and permanent retention

There are three distinct states.

### 8.1 Normal delete

- hidden from normal users
- held in the **Recycle Bin** for 30 days
- restorable during that time
- audited

### 8.2 Archived or legal hold

- kept permanently
- not purgeable while the hold is on
- used where the firm must retain the record

### 8.3 Final delete

- Owner and Admin only
- moves the record to a **Secure Bin**
- stays there for 60 days
- after 60 days it is permanently gone
- blocked if the record is on legal hold
- audited when moved in and when finally removed

### 8.4 Deleting a calendar event

Deleting a diary date is a two-step decision, not a silent removal:

- the user who deletes it sees it in **their own Recycle Bin** and can choose
  **Restore** there;
- the delete raises a notification and a review item for Owners and the Admin;
- an Owner or Admin looks at the binned date before anything becomes final and
  chooses **Restore** or **Permanent delete**;
- **Permanent delete** by an Owner or Admin moves the date to the **Secure Bin**
  for 60 days, then final purge follows the same rule as documents and folders;
- once the Owner or Admin decides, the deleting user's Recycle Bin item is
  synced: it no longer offers Restore;
- every delete, restore and permanent delete is audited with who acted and when.

Nothing here hides a date from lawful audit. The audit trail keeps the fact of
the deletion even after the event record itself is finally purged.

The wording in the confirmation must be clear:

> “This moves the record to the Secure Bin for 60 days. After that it cannot be
> restored.”

The audit keeps the fact that a deletion happened. Once the record is finally
purged, the file content itself is gone.

We are not hiding records from lawful audit or forensic investigation. If the
aim is confidentiality, the answer is access control, encryption and restricted
retention.

---

## 9. Owner and Admin

Both see the master calendar. The difference is oversight.

| Owner | Admin |
|---|---|
| Runs the day-to-day firm view | Sits above the Owner |
| Sees all users’ calendar entries | Sees the same calendar entries |
| Sees the work material dashboard | Sees the same dashboard |
| Approves routine deletion requests | Can see confidential documents even when marked |
| Can move records to the Secure Bin | Can manage admin-level accounts and override access |
| Gets the daily calendar summary | Does not need the daily calendar summary by default |

In plain terms: the Owner runs the firm’s work view; the Admin is the higher
compliance and safety seat.

---

## 10. Boundaries that remain

- No Kenya Law ingestion, scraping or RAG without a written licence.
- Juribase may be linked out to, but its content must not be ingested without
  licence or API permission.
- AI suggestions stay proposals. Dates, facts and text still need human
  acceptance.
- No feature may hide records from lawful audit or forensic investigation.

---

## 11. Still to settle during build

These are smaller build choices, not changes to the agreed direction:

1. Kenyan public holidays are now included in the prep-date working-day rule.
   The Idd/Eid dates still need a yearly Gazette check.
2. Should directory URL changes update existing events automatically, or only
   offer a refresh prompt?
3. What exact document types count as work material for each event type?
4. Which billing rules and default amounts apply to each department?
5. What should the Owner daily summary include first — all items, or only items
   that need action?
6. What should the 60-day Secure Bin be called in the interface?

---

## 12. Renaming folders and matters

Managers, Owners and the Admin can rename folders and matters.

- **Rename folder** sits in the folder's existing 3-dot menu.
- **Rename matter** sits in the matter's existing 3-dot menu.
- The matter reference (for example `JAMB-003`) stays fixed. Renaming changes
  the name only.
- Names must be unique among folders in the same parent folder, and among
  matters for the same client.
- Renaming changes the name everywhere it is shown. Existing documents, links,
  calendar entries and audit history stay attached to the same folder or matter.
- Every rename is audited with the old name, the new name, who did it and when.
