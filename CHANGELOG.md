# Changelog

All notable changes to MGG Drive are recorded here, newest first. This is the
running log requested during the 23 Nov 2026 review pass; older release history
lives in `CHANGES-GOOGLE-AUTH-AND-SETUP.md`.

---

## 2026-12-05 — v6.45.1: verbatim criminal-cost provisions and source check

- **Paragraph 49A transcribed verbatim.** The Fees dialog now quotes the
  paragraph in full, with its amendment history, instead of paraphrasing it.
  `src/lib/aro-statute.ts` is the single source of the wording.
- **Section 45(1)(c) transcribed verbatim.** A criminal Part I agreement shows
  the statutory requirement that the agreement be in writing and signed by the
  client or an agent duly authorised in that behalf.
- **Post-2022 position checked.** Kenya Law lists the 31 December 2022
  consolidation (24th Annual Supplement, Legal Notice 221 of 2023) as the latest
  version of the Order; no later amendment was published at the date checked.
  The Advocates Act text is the 26 April 2024 version, and section 45(1)(c) is
  unchanged by the 2024 miscellaneous amendments.
- **Rule set source-checked.** The seeded rule set is now marked verified with
  the consolidated source recorded. The inactive court-filing placeholder still
  needs the current Judiciary fee schedule entered before it can be used.

---

## 2026-12-05 — v6.45: universal fee profiles and Schedule 5 Part I / Part II

- **Every matter opens with one fee profile.** `POST /api/matters`, the public
  intake route and the seed all create the opening `MatterFeeProfile` in the
  same transaction as the matter. A profile with no Schedule or matter type is
  deliberately blank: the Fees screen marks it as needing configuration instead
  of inventing a classification. `npm run db:backfill-fee-profiles` creates only
  missing profiles and is safe to run repeatedly; `--dry-run` writes nothing.
- **Criminal work is Schedule 5, whatever the court.** A `CRIMINAL` matter is
  forced to Schedule 5 and defaults to Part II alternative assessment; the court
  level can no longer redirect it to Schedule 6 or 7. Schedule-aware rule
  matching keeps other schedules out of a criminal bill, and keeps the inclusive
  debt-collection scale separate from the Part II assessment items.
- **Part II is a structured, human-assessed worksheet.** Care and labour,
  papers, importance, value, party interests, complexity, other circumstances
  and each chargeable item quantity are stored together. The authorised
  instruction fee must be entered by a human; the calculator never invents it.
  Exact Schedule 5 figures, units and citations are produced per work item.
- **Part I hourly billing is the alternative basis.** A written, signed
  agreement (section 45(1)(c) of the Advocates Act for criminal work) carries
  multiple effective-dated rates, staff attribution, the agreement reference
  and signing dates. Billing records hours + minutes, description, matter,
  agreement and rate, and freezes `rateAtEntry` so `rate × time` is auditable.
- **The two bases cannot double-bill.** A Part I matter refuses Part II
  professional drafts and professional ARO cost lines while still allowing
  court-filing and registry disbursements. Hours are refused on Part II/debt
  matters, invoiced time is frozen, and one time entry cannot be invoiced twice.
- **Verification.** The new `scripts/acceptance-schedule5.mjs` suite passes all
  checks against a freshly seeded throwaway database: universal profiles,
  criminal classification, exact Part II figures, Part I agreements and rates,
  invoice freezing, double-billing guards and CRIM-001. `npx tsc --noEmit`,
  `npm run lint` and `npm run build` pass on this release.

---

## 2026-12-03 — v6.44: the diary feeds ARO and Billing

- **The ARO calculator reads the diary.** `calculateMatterEstimate` now accepts
  event quantities, and `feeEventCounts` turns live ACTUAL dates into
  attendance, mention, filing and drawing counts. The per-matter estimate,
  `GENERATE_ESTIMATE`, `/api/aro/calculate` and `/api/aro/calculateAll` all pass
  those counts, so the figure on the fee screen includes work already entered
  on the calendar.
- **One event-to-matter resolver.** Calendar pricing and ARO estimation load
  events the same way: an explicit folder/document matter wins; a client-only
  date joins the estimate only when that client has exactly one live matter.
  With several matters the date stays at client level and says why, instead of
  silently pricing the wrong file.
- **Missing drafts repair themselves.** Billing, the firm snapshot and a matter
  fee save all reconcile pending drafts. Seeded or imported dates, and dates
  added before ARO pricing existed, get their one draft and untouched proposals
  re-price when the fee profile changes. `npm run db:backfill-calendar-drafts`
  runs the same repair without opening the UI.
- **Forecast work reaches the firm dashboard.** `/api/billing` now returns
  scheduled, overdue, incurred, ready-to-approve and proposed totals beside
  posted money, and clients whose only work is a diary forecast no longer drop
  out of the snapshot. The firm dialog shows both the posted billable figure and
  the forecast/proposed pipeline.
- **Corrected drafts follow the date.** A human-adjusted draft keeps its amount,
  but it now follows the date if the event moves to another matter, client or
  department, so Billing never shows the corrected figure under the old file.
- **The October gap is named.** A date whose matter has no opening fee details
  now produces an explicit "No opening fee details are saved ..." note in the
  draft instead of a silent zero. The backfill report lists every such draft.
- **Verification.** `npx tsc --noEmit`, `npx eslint .` and `npm run build` pass
  on this release.

---

## 2026-12-03 — v6.43: the billing ledger, completion confirmation and scoped money

- **Every charge has one derived stage.** `src/lib/billing-stage.ts` reads the
  calendar date and the draft decision to label a charge Forecast, Overdue
  Forecast, Awaiting Confirmation, Ready to Approve, Posted, Not Billable or
  Manual Proposal. The stage is never stored, so Billing, the diary and the PDFs
  cannot disagree about whether money is forecast, incurred or posted.
- **Completion is a two-key decision.** The assignee proposes a completed date;
  an Owner or Admin confirms it, or sends it back with a note. Only a confirmed
  completion makes an ARO draft approvable. Re-proposing a confirmed date is
  blocked, and every action is audited and notified.
- **Payment/Deposit is an explicit ledger.** Deposits and charges are separate
  balances. An Owner/Admin records a Payment/Deposit (positive) or refund
  (negative), corrects a mistyped row in place, and applies money to a posted
  charge only through a separate audited application. Unapplying restores both
  balances and keeps the history; approving a draft never consumes client money
  automatically. Applying KES 30,000 to a KES 50,000 charge leaves KES 20,000
  due; an unused KES 60,000 deposit keeps KES 30,000 available after the same
  application.
- **Four client documents, one desk.** The billing dialog now has exactly four
  horizontal outputs: **Proposal/Forecast Sheet** (draft, not an invoice),
  **Invoice**, **Deposit Receipt** and **Statement**. Invoices freeze posted
  charges and uninvoiced hours, less deposits already applied, and carry a
  unique number, sent/cancel tracking and an unbilled-charge queue. A cancelled
  invoice returns its rows to that queue without deleting its history.
- **Matter-level visibility.** The matter fee dialog shows forecast, overdue,
  confirmation and approval stages, posted and unbilled charges, amount due,
  invoices, and matter/on-account deposit balances without leaving the matter.
- **Department management.** Seven departments are seeded and Owner/Admin can
  add, edit and archive them from the sidebar; archived rows stop taking new
  work but keep their history.
- **Notifications deep-link.** Bell rows route to the exact calendar date or
  billing invoice that raised them instead of opening an undifferentiated list.
- **Money scope is enforced on every read.** Owners and Admins see the firm
  wide; managers see only the matters they are responsible for or hold a live
  grant on. Ledger lists, statements, proposals, deposits, receipt and invoice
  PDFs, invoice send/cancel, and the calendar's ARO cue all filter by that
  scope. A client-wide invoice is hidden from a manager unless every frozen line
  is inside their scope, and a deposit's matter cannot be changed while live
  applications still pay the old matter's charges.
- **Verification.** `npx tsc --noEmit`, `npx eslint .` and `npx next build`
  pass on this release.

---

## 2026-12-01 — ARO prices the diary, and Billing becomes a review desk

- **One pricing engine.** Calendar dates now price from the matter's ARO rule
  set instead of the retired flat `BillingRule` defaults. A completed or newly
  added ACTUAL date resolves its matter and fee profile, matches an
  attendance / mention / filing rule, and lands in Billing as a PENDING draft.
  Prep dates are never billed. A client-only date, a matter without opening fee
  details, or a rule gap lands as a zero draft marked **Needs pricing** so a
  human can fill it in rather than guessing.
- **Drafts are editable — with a trail.** `DraftCharge` now keeps the immutable
  `calculatedAmount` beside the editable `amount`. A manager can correct the
  figure (a short reason is required) or press **Reset to ARO** to restore the
  rule estimate. The correction records who changed it, when and why.
- **Approve once, post once.** Approval still posts exactly one `ClientExpense`.
  An actual receipt now overrides the rule figure only when no human has
  corrected it, whether that correction happened in Billing or on the
  calculator line. Rejecting a draft posts nothing.
- **Custom billing items.** **Add billing item** in Billing adds a category ARO
  and the diary never covered (preset bucket or a custom label) with its own
  amount. It enters the same PENDING approval gate.
- **PDF client statement.** The client ledger now downloads a period statement
  listing approved, posted hours and disbursements, with totals and a statement
  reference. Pending drafts are deliberately excluded.
- **Completion is an action.** The calendar detail view now has a Status control
  (Scheduled / Completed / Missed), so the date that makes a draft due can be
  marked without leaving the diary. Binning a date withdraws its open draft.
- **Verification.** `npx tsc --noEmit` and `npx eslint` passed on every changed
  file; the dependency-free PDF writer was smoke-tested with pdf.js (including
  multi-page output) and `prisma db push` applied the new nullable columns.

---

## 2026-11-30 — ARO figures checked and Google Slides notes fixed

- **ARO answer recorded.** The ARO does set out figures, but not all of them are
  fixed charges: some are fixed bands, some are percentages or minimums, and
  court fees are separate. The common figures were checked against the Kenya
  Law consolidated Order as at 31 December 2022, with L.N. 35/2014 page
  references kept. The rule set still stays unverified until later changes and
  current court fees are checked.
- **Subordinate Court higher scale added.** Schedule 7 defended-matter bands now
  run KES 15,000 / 30,000 / 40,000 / 65,000 / 90,000 / 120,000, then KES 120,000
  plus 2.5% above KES 2,000,000. The matter's defended tick selects them;
  undefended matters keep the lower scale.
- **Training deck moved fully to Google Slides.** The live deck is now
  https://docs.google.com/presentation/d/11mPeUOxgc_EzbpTBDZn2vpIrbn0jHmBmSVcgGwWBycQ/edit
  The visible **Presenter Notes** block was removed from the slides, and the
  presenter text was exported into the PPTX notes pages so it appears in the
  Google Slides **Speaker notes** area. The local HTML and PPTX are build
  sources only.
- **Verification.** `npm run lint`, `npx tsc --noEmit --pretty false` and
  `npm run build` passed. All smoke suites passed, including a 21-check
  ARO rule-library check for the Kenya Law source and both Subordinate Court
  scales. The deck verifier passed 55 slides and 57 screenshots; the PPTX
  carries 55 notes pages; and speaker notes were confirmed visible in the
  signed-in Google Slides file. `verify-http` passed 6/6 after reseeding.

---

## 2026-11-25 — Human-readable prep dates and searchable court links

- **The prep marker is no longer hidden in Notes.** Automatic prep dates now keep their lead time in a real `prepLeadDays` field. Notes are human text again, and the detail view says **Automatic prep — n working day(s) before** or **Manual prep**. A one-time backfill (`npm run db:backfill-prep`) moved the old `[AUTO_PREP_LEAD_DAYS:n]` tags into the field on 2 existing rows. Moving an actual date still moves automatic prep dates and leaves manual ones alone.
- **Court hearing links are searchable.** In **New event**, **Add to calendar** and **Court links**, type a magistrate or judge's name to find their saved link, or type a court/location such as **Milimani** or **Nairobi** to see that court's officials grouped together. Choosing a result fills the court, official and URL in one step. Keyboard arrow keys, Enter and Escape work in the picker.
- **Manual paste stays untouched.** A link pasted into **Meeting link** still applies only to that date, shows **Meeting link (changed)**, and never rewrites the curated directory. Directory writes remain manager/Owner/Admin only and audited.
- **Training deck refreshed.** All 51 live screenshots were recaptured from this build on 25 Nov 2026, the deck was rebuilt with the new court-search and prep wording on the Calendar slide, and `scripts/verify-training-deck.mjs` passes (50 slides, 79 embedded images all decoded).
- **Verification.** `npm run lint`, `npx tsc --noEmit` and `npm run build` pass. `scripts/smoke-prep-field.mjs` (13/13) covers the lead-time field, clean Notes and automatic/manual movement; `scripts/smoke-court-search.mts` (12/12) covers name, court and location search plus the manual-paste boundary. `scripts/verify-http.mjs` (6/6), `scripts/smoke-nextauth.mjs` (19/19), `scripts/smoke-invite-claim-flow.mjs` (11/11), `scripts/smoke-calendar-fixes.mjs` (17/17) and `scripts/smoke-calendar-deletion.mjs` (20/20) still pass. The production server was restarted on this build; the version stays `6.39.0`.

---

## 2026-11-25 — Clearer calendar chips and reviewed date deletion

- **Calendar chips say what they are in words.** A prep chip reads **Prep Event — first 3 words** of its title; an actual event chip uses its own Label, shortened to the first three words with an ellipsis only when it is longer. The full title stays in the tooltip and detail dialog. Prep chips and the detail dialog now say **Automatic prep** with the lead time, or **Manual prep**, so no one has to guess how the date arrived.
- **Overdue and Added stay both visible.** A past dated event keeps its amber **Overdue** warning even when its work material is highlighted as **Added**. The Owner dashboard uses the same wording.
- **Deleting a date is now a reviewed two-step decision.** **Move to Recycle Bin** hides the date from the calendar and keeps it in the deleting user's own bin with **Restore**. It raises a notification and a review card in **Approvals** for Owners and the Admin. **Restore date** gives it back; **Delete permanently** moves it to the Secure Bin for 60 days, then the normal final purge applies. Legal hold still blocks that final step.
- **The deleting user's bin follows the decision.** Once an Owner or Admin restores or approves the date, the deleting user's Restore row disappears, and everyone gets a notification. Every delete, review, restore and final deletion is audited with the actor and time. The Recycle Bin is now in the sidebar for every internal user; it shows them only dates they deleted, while managers keep the firm-wide view.
- **Verification.** `npm run lint`, `npx tsc --noEmit` and `npm run build` pass. `scripts/verify-http.mjs` (6/6), `scripts/smoke-nextauth.mjs` (19/19), `scripts/smoke-invite-claim-flow.mjs` (11/11), `scripts/smoke-calendar-fixes.mjs` (17/17) and the new `scripts/smoke-calendar-deletion.mjs` (20/20) pass. The production server was restarted on this build. The application version stays `6.39.0`.

---

## 2026-11-25 — Whole folders as work material, upload prompts and renaming

- **A whole folder can now be work material.** **Add to matter file** offers documents and folders from the event's matter. A folder row shows the folder name and live document count; opening it opens the folder itself, not a copied list. Documents filed there later stay included. Outside brief grants follow the linked folder so invited guests keep the same live view.
- **The upload control looks and behaves like an upload button.** The dialog has a file picker with an upload icon; after choosing a single file it asks whether to create a new folder for it and whether to rename the file before adding it. A rename keeps the checked file extension.
- **Overdue and Added are both visible.** A past dated event keeps its amber **Overdue** warning even after work material is linked and the matter-file state reads **Added**. Neither label replaces the other.
- **Folders and matters can be renamed.** Managers, Owners and the Admin get **Rename** in the folder three-dot menu. The matter name has its own three-dot menu in the drive heading, because matters are otherwise hidden from the wall. Matter references never change; duplicate names are refused among a parent's folders or a client's matters. Every rename is audited with the old name, new name, who and when.
- **Owner view follows the live folder.** The Owner dashboard shows folder work material with its document count, an **Open folder** action, and the same audit-visible status labels as the calendar.
- **Verification.** `npm run lint`, `npx tsc --noEmit` and `npm run build` pass. `scripts/verify-http.mjs` (6/6), `scripts/smoke-nextauth.mjs` (19/19), `scripts/smoke-invite-claim-flow.mjs` (11/11) and `scripts/smoke-calendar-fixes.mjs` (17/17) pass. The production server was restarted with the new build.

---

## 2026-11-25 — Bulk court links and clearer calendar dates

- **Court links can be added in bulk.** Under **Court links**, paste one line per link as `court | magistrate or judge | platform | link | date checked`. The date checked is optional. Every row is checked before anything is written; missing courts are created, each official's link is saved, and every link is audited. Existing calendar dates are not rewritten.
- **Actual event and prep date can no longer be confused.** **Actual event** is now a solid deep red chip with white text and a calendar icon; **Prep date** is a solid deep teal chip with white text and a clock icon. Work-material states are shown separately: **Checked** is blue, **Marked not needed** and **Challenge sent** are grey/slate. Amber is left for warnings such as **Overdue**. The calendar and Owner dashboard both say plainly: 'Deep red dates are the real event. Deep teal dates are internal prep dates for the firm.'
- **Status wording is clearer.** **Not added** is now **Nothing added yet**, and the event detail explains that **Scheduled** means the date is still on the calendar.
- **Managers, Owners and the Admin can assign and set department from the date itself**, not only when creating the date.
- **Work material can be uploaded from the date.** The **Add to matter file** dialog now also lets the user add a new file into the same matter and link it as work material. Picking an existing document still works.
- **Verification.** `npm run lint`, `npx tsc --noEmit` and `npm run build` pass. `scripts/verify-http.mjs` (6/6), `scripts/smoke-nextauth.mjs` (19/19), `scripts/smoke-invite-claim-flow.mjs` (11/11) and the new `scripts/smoke-calendar-fixes.mjs` (11/11) all pass. The production server was restarted with the new build.

---

## 2026-11-25 — Public holidays and the outside-invite sign-up door

- **Prep dates now avoid Kenyan public holidays.** The working-day rule skips weekends, fixed national holidays, Good Friday/Easter Monday and a reviewed table of Idd/Eid and observed dates for 2026–2030. Manual prep warnings name the reason and offer to move back.
- **Outside invites now have a real sign-up path.** Each invite stores a one-use hashed claim token against the exact event, client, matter, folder or document. The inviter gets a link to send; opening it lands on Create account with the email filled in and the invitation explained. Setting a password opens the same guest account and keeps the same grant. Already-set-up guests are sent to Sign in.
- **Guest payload now names the invitations.** A guest's bootstrap includes the shared resource, permission, expiry and who invited them, so the app can show “Shared with you” instead of relying on the manager's memory.
- **Documentation updated.** `REQUIREMENTS-CALENDAR-WORK-MATERIAL-BILLING.md` now records the holiday rule and the invite claim flow.
- **Verification.** `npm run lint`, `npx tsc --noEmit` and `npm run build` pass. `scripts/verify-http.mjs` (6/6), `scripts/smoke-nextauth.mjs` (19/19), the new-endpoint smoke check, a direct working-day check, and the new `scripts/smoke-invite-claim-flow.mjs` (11/11) all pass. The production server was restarted with the new build.

---

## 2026-11-25 — First build of the new calendar, work material and deletion requirements

- **Prisma schema and live database extended.** Added departments, courts and curated magistrate/judge hearing links, timed calendar events, prep-event links, assigned users, work-material links, billing rules, draft charges, reminder/summary ledgers, richer resource grants with permission and expiry, and Secure Bin/legal-hold fields. Reference data was added without wiping the firm's existing users or files.
- **Calendar rebuilt around the new rules.** Actual vs prep dates, Nairobi times, weekend-safe prep dates, personal/master views, colour plus word labels, court-link autofill with per-event override, work-material actions, physical-file reconciliation and verification are now wired through the UI and API.
- **Notifications and Owner oversight added.** Idempotent reminders for created/upcoming/on-the-day events, one Owner daily summary, and an Owner dashboard with click-through event details, counts and quick actions.
- **Billing drafts added.** Completing a client calendar event creates a PENDING draft charge from department and event type; Manager/Owner/Admin approve or reject it, with receipt override. Only a human approval posts the charge to the client ledger, once, and the decision is audited.
- **Outside brief invites added.** Managers and above can invite an email to an event, client, matter, folder or document with VIEW/COMMENT/ADD_MATERIAL permission and expiry. Guests see only live grants and get no personal calendar.
- **Deletion model upgraded.** Normal delete still rests 30 days in the Recycle Bin; Owner/Admin can move a batch to a 60-day Secure Bin; legal hold blocks final purge. Final purge is Owner/Admin only.
- **Verification.** `npm run lint`, `npx tsc --noEmit`, `npm run build`, `scripts/verify-http.mjs` (6/6), `scripts/smoke-nextauth.mjs` (19/19), and a new-endpoint smoke check (all passed). The production server was restarted and is serving the new build.

---

## 2026-11-25 — New requirements recorded for calendar, work material and billing

- **Added `REQUIREMENTS-CALENDAR-WORK-MATERIAL-BILLING.md`.** It records the agreed client direction for dual date kinds, timed court dates in Nairobi time, virtual hearing URL directory, weekend-safe prep dates, personal and master calendars, smartphone-style notifications, work material inside the six existing roles, Owner dashboard detail view, draft billing from calendar entries, expiring outside-brief invites, and the 30-day Recycle Bin / 60-day Secure Bin deletion model.
- **No application code or schema changed in this pass.** The document is the source of truth for the next build round; it keeps the existing legal boundaries, including no Kenya Law ingestion without a licence and no concealment from lawful audit.
- **README updated** to point to the new requirements document.

---

## 2026-11-24 — Training deck: explicit AI-date acceptance walkthrough

- **Added a dedicated slide answering “how do I add dates suggested by the AI?”**
  `Add an AI-suggested date to the diary` now sits immediately after the dates
  task overview in `training/MGG-Drive-Training.html`. It gives the exact click
  path: open the workbench task, expand a proposal, check the source passage and
  verification note, edit **Deadline to diarise**, enter **Trigger date — when
  the clock starts** for relative rules, click **Use candidate**, tick the
  verified rows, click **Add n selected to diary**, review **Add these dates to
  the diary?**, and finally click **Add n dates**. It also states that accepted
  dates are attached to the cited document with an audit note, while the trigger
  date is never saved.
- **Strengthened deck verification.** `scripts/verify-training-deck.mjs` now
  expects 50 slides and asserts that the new slide contains all five key UI
  markers, so a future rebuild cannot silently drop the walkthrough.
- **Lint cleanup.** Removed an unused `openExampleDocument` helper from
  `scripts/capture-training-screens.mjs`; `npm run lint` is clean again.
- **Documentation updated.** `README.md` and `training/README.md` now point to
  the walkthrough. No application, ACL or AI boundary code changed; app version
  remains `6.39.0`.

**Verification.** Rebuilt the app and the deck; deck verification passed with
50 slides, 79/79 embedded image placements decoded, navigation and index
working, and all AI-date markers present. `npm run lint` passed. The standalone
server was restarted and returned HTTP 200; `verify-http` passed 6/6 and
`smoke-nextauth` passed 19/19.

---

## 2026-11-24 — Training deck: 49 HTML slides from 51 live screenshots

- **Delivered the firm-wide training slideshow.** `training/MGG-Drive-Training.html`
  is a self-contained 4.96 MB HTML deck with 49 slides: overview, foundations,
  documents, operations, the AI legal workbench, role quick reference and a
  production go-live section. Every screenshot is a real capture from the
  running v6.39.0 application, embedded as optimised JPEG data — no CDN, fonts
  or external image files are needed.
- **Capture tooling added.** `scripts/training-cdp.mjs` is a small Chrome/Edge
  DevTools Protocol driver using Node's built-in WebSocket.
  `scripts/capture-training-screens.mjs` and
  `scripts/capture-training-extras.mjs` sign in through the CSRF flow and
  capture 51 states including login, setup, card wall, folder map, search,
  editor menus, upload destination, PDF reader, access/people/facts/delete
  rails, workbench task forms, calendar, billing, audit, intake, approvals,
  notifications, recycle bin and the guest view.
- **Deck build and verification added.** `scripts/build-training-deck.mjs`
  embeds the screenshots and writes the deck; `scripts/verify-training-deck.mjs`
  opens it in headless Chrome, decodes all 77 image placements and exercises
  next, End and index navigation. Verification passed.
- **Documentation.** Added `training/README.md` with trainer instructions and
  a refresh procedure; README.md now points to the deck. Temporary DOM
  reconnaissance scripts were removed. No application or AI boundary code
  changed, so no version bump was made.

**Verification.** 49 slides, 77/77 embedded images decoded, navigation and
slide index passed in-browser. The application server was restarted and the
HTTP regression suite rerun after the documentation pass.

---

## 2026-11-24 — v6.39.0: Sign-in works through tunnels, honest errors

- **Fixed the login failure “Failed to construct 'URL': Invalid URL”.** The
  v6.36 CSRF guard accepted only `request.nextUrl.origin` (the local bind
  address) plus configured env origins. Behind ngrok or a preview gateway the
  browser’s `Origin` is the public tunnel hostname, so every credentials POST
  was refused with `403 {"error":"Cross-site requests are not allowed."}`.
  `next-auth/react` then called `new URL(undefined)` and showed that cryptic
  browser error instead of the real reason.
- **Server side:** `src/proxy.ts` now also accepts the public origin derived
  from the forwarded/actual `Host` and `X-Forwarded-Proto` headers. A browser
  cannot forge those headers cross-site, so the CSRF protection is unchanged;
  the same-origin rule simply uses the hostname the user actually visited.
- **Client side:** `src/lib/auth.ts` performs the double-submit-CSRF POST
  itself, validates `data.url` before parsing it, and surfaces the server’s
  real message (rate limit, CSRF refusal, handshake problem). Only
  `CredentialsSignin` still means “wrong email or password”.
- **Regression coverage:** `scripts/verify-http.mjs` now signs in with tunnel
  Host/Origin headers and asserts a clean JSON answer.

**Verification.** TypeScript and ESLint clean; production build and the full
HTTP suite, including the new tunnel sign-in check, pass on the rebuilt server.

---

## 2026-11-24 — v6.38.0: Resizable document / AI split

- **The advocate now owns the split.** A draggable divider between the writing
  surface and the AI rail lets either card get more room. The rail has a 320px
  minimum and stops at 900px (or earlier on narrow screens) so the document
  stays usable.
- **Keyboard and reset included.** The divider is a labelled separator:
  arrow keys resize by 24px, Home restores the 350px default, End opens the
  620px wide preset, and double-click resets. The existing wide/narrow toggle
  still works and preserves a hand-dragged width.
- **Preference persists safely.** Width and wide/narrow state are stored in
  `localStorage` and loaded after hydration, following the page-setup pattern.
  It is browser presentation only — no matter data or server state changes.
- Version markers and documentation moved to 6.38.0.

**Verification.** TypeScript and ESLint clean; production build and HTTP
regression suites rerun on the rebuilt server.

---

## 2026-11-24 — v6.37.0: Grounded, transparent agent proposals

- **Reading scope is visible before any run.** The workbench now names the
  client, matter, reference, anchor document and current highlight, so the
  advocate can see exactly what the agent is allowed to infer before approving
  a plan. No new resource lookup was added: `documentId` still supplies the
  matter server-side.
- **Plans are editable.** Steps can be moved up/down or removed before a run.
  Step ids are now stable, so checkbox selections, statuses, summaries and
  archived results are not shuffled when the plan changes.
- **Unsupported claims are called out.** Citation validation now reports
  rejected passage ids and quotes that fail verification. Every finding,
  proposal, fact and draft clause carries a grounded / mixed / unsupported /
  instruction badge, with an aggregate grounding report above the result list.
  The old silent quote substitution is gone from the shared validator path.
- **Deadline anchors are explicit.** Relative rules are labelled “Anchor
  needed”, with a plain-language note explaining that the advocate must supply
  the trigger date; no anchor is guessed by the assistant.
- **Accepted facts are conflict-checked.** The server refuses a second accepted
  row with the same label but a different value (409 `FACT_CONFLICT`). The
  advocate may deliberately override it; that choice is audited and the
  register visibly marks conflicting rows after the AI panel closes.
- **Clause source map is labelled.** Draft clauses keep their per-clause source
  badge and now also show the grounding result for their cited passages.
- **Evaluation harness.** `scripts/test-ai-eval.mjs` checks the seeded golden
  corpus and hard scope gates without spending provider quota. `--live` applies
  the same rubric to structured answers when a provider is configured.
- Version markers and documentation moved to 6.37.0.

**Verification.** `tsc --noEmit`, `npm run lint`, `npm run build`,
`verify-http.mjs`, `smoke-nextauth.mjs` (19/19), `test-pdf-viewer.mjs` (16/16),
`test-drive-upload.mjs` (20/20), `test-agent-only.mjs`,
`test-security-hardening.mjs` (7/7), the new `test-ai-eval.mjs` (10 passed,
4 live-provider cases skipped) and the fact-conflict probe (4/4) all passed on
the rebuilt server. `npm audit` reports 0 vulnerabilities.

---

## 2026-11-24 — v6.36.0: Production security hardening

- **Upload/XSS door closed.** Uploads now need the extension, the declared MIME
  and the real leading bytes to agree. The canonical MIME from that check is
  what gets stored; browser-supplied `file.type` is never authoritative.
  `/view` serves a real PDF inline and forces every other byte stream to
  `application/octet-stream` + attachment, so a forged legacy row cannot run
  script on the app origin. Preview selection follows the filename, not a
  stored MIME string.
- **Central CSRF boundary.** `src/proxy.ts` rejects cross-site mutating API
  requests (Origin / `Sec-Fetch-Site`) while leaving scripted API clients and
  same-origin browser calls alone. The throttles now include `/api/setup` and
  derive the client IP from the rightmost trusted proxy hop instead of a
  caller-controlled first `X-Forwarded-For` value.
- **Data leaks closed.** Guests no longer receive audit rows in bootstrap;
  marked-document titles are redacted from management audit feeds; the
  no-op role PATCH no longer returns a scrypt password hash; grants, calendar
  events and their audit labels honour the marker-only wall; GET on a document
  no longer writes a VIEWED audit row.
- **Governance and first-run hardening.** A manager can no longer file a
  deletion request against an owner, seed data refuses to run in production,
  the setup wizard's race is closed inside a transaction and its error no
  longer points at the token location, and a fresh random `AUTH_SECRET` /
  `SETUP_TOKEN` are required (the app refuses a placeholder secret at start).
- **Prompt-injection boundary.** Untrusted matter text, briefs and questions
  are JSON-encoded before entering provider prompts, so a document cannot
  close a triple-quote data block and issue its own instructions.
- **Dependency advisory cleared.** `effect` is overridden to 3.22.1, the
  version that fixes GHSA-7589-6fvf-x4pw. Prisma stays on 6.19.3; no
  downgrade was needed. `npm audit --omit=dev` now reports 0 vulnerabilities.
- **Headers and helpers.** HSTS and Permissions-Policy are added to every
  response; the Gemini key helper can now read from stdin and no longer prints
  a key prefix. Secret-shaped values in the deployment history were redacted.
- New regression suite: `scripts/test-security-hardening.mjs`.
- Version markers and documentation moved to 6.36.0.

**Verification.** `tsc --noEmit`, `npm run lint`, `npm run build`,
`verify-http.mjs`, `smoke-nextauth.mjs` (19/19), `test-pdf-viewer.mjs` (16/16),
`test-drive-upload.mjs` (20/20), the fact-register probe,
`test-agent-only.mjs`, `test-security-hardening.mjs` (7/7) and
`npm audit --omit=dev` (0 vulnerabilities) all passed on the rebuilt server.

---

## 2026-11-23 — v6.35.0: The AI legal workbench is the only AI task door

- **Every AI task moved into the workbench.** The task tiles cover all former
  commands: matter review, dates, facts, whole-document and highlighted
  summaries, legal-document and agreement drafting, help me write, research,
  refine selection and ask a question. A free-form goal still builds a
  multi-step plan.
- **The old direct paths are gone.** The editor menu, answer rail, brief dialog
  and document chat no longer start provider calls; they open the workbench,
  show an existing proposal, stop a run or explain the safety rules. The
  floating chat pane, Regenerate and the old Ctrl+Alt+W/R/A/S/C shortcuts were
  removed. Ctrl+Alt+G opens the workbench and Ctrl+Alt+X stops its current step.
- **Enforced on the server, not just in the UI.** `/api/ai/gemini` now rejects
  provider actions that are not marked `viaAgent: true` with
  `AI tasks must be run from the AI legal workbench.` Only the `applied` audit
  receipt remains open so Insert/Replace approval still records its trail.
- **Selection-aware tasks stay honest.** Highlighted text is captured when the
  task is built, so summarise-selection and refine cannot silently fall back to
  the caret position while the provider is working. They are disabled in the
  workbench until a passage is actually highlighted.
- **Audit trail names the front door.** Provider success and failure rows now
  record that the call came through the AI legal workbench.
- Version markers and documentation moved to 6.35.0.

**Verification.** `tsc --noEmit`, `eslint .`, `npm run build`,
`verify-http.mjs`, `smoke-nextauth.mjs` (19/19), `test-pdf-viewer.mjs` (16/16),
`test-drive-upload.mjs` (20/20), the fact-register probe and the new
`test-agent-only.mjs` gate/compiled-client probe all passed.

---

## 2026-11-23 — v6.34.1: Persistent facts and visible provider attempts

- **Accepted facts stay visible.** A new collapsible **Accepted facts** rail
  section reads the same audited per-matter register, so facts remain viewable
  after the AI answer is closed. **AI assistant → View accepted facts in this
  matter** opens it directly.
- **Provider fallback is now explainable.** When every hosted model fails, the
  error lists each attempt, e.g. `openrouter: rate-limited → gemini:
  rate-limited`. OpenRouter remains first by default and Gemini remains the
  automatic second try.
- Version markers and documentation moved to 6.34.1.

---

## 2026-11-23 — v6.34.0: Supervised AI legal workbench

- **New “AI legal workbench”** under **AI assistant** (Ctrl+Alt+G). It turns a
  plain-language goal into a visible, editable plan, then runs the selected
  steps one at a time through the application's existing audited AI doors.
- **Still supervised.** The agent proposes only: facts need **Accept**, dates
  need diary confirmation, and text needs **Insert then Approve & save**.
  **Stop agent** cancels the remaining steps. External filing, commissioning
  and court lodgement remain the advocate's work.
- **General legal drafting.** `draft-document` extends the v6.33 agreement
  engine to affidavits, plea documents, letters, notices, motions and other
  legal documents, each with its own required structure and verification
  checklist. Document-backed sections still carry verified passage chips;
  invented citations are discarded.
- **Accepted fact register is documented.** It appears under **Accepted in
  this matter** inside the facts result in the editor rail, not as a separate
  global page or precedent bank.
- Version markers and documentation moved to 6.34.0.
- **Verification:** `tsc --noEmit`, `eslint .`, `npm run build`, `verify-http.mjs`,
  `smoke-nextauth.mjs` (19/19), `test-pdf-viewer.mjs` (16/16),
  `test-drive-upload.mjs` (20/20), the unit planner/draft probe and a new AI
  HTTP probe all passed. Live provider calls still depend on the external
  OpenRouter/Gemini quota.

---

## 2026-11-23 — v6.33.0: Cited agreement drafting from the whole matter

- **New AI action “Draft agreement from this matter”.** It reads every
  readable, non-confidential document in the current matter (all folders and
  subfolders) through the same ACL-filtered passage corpus used by review.
- **The other party comes from your brief.** Counterparty details typed by the
  advocate are labelled “Your instruction” and are never treated as facts
  extracted from the files.
- **Cited source map.** Each clause is marked as *From documents*, *Your
  instruction* or *Drafting language*. Document clauses carry verified passage
  chips that jump to the exact file passage; uncited factual clauses are
  discarded by the parser.
- **Hallucination controls.** Missing terms become `[VERIFY: …]` placeholders
  and open items; no invented parties, amounts, land identifiers, dates or
  Kenyan authorities. The whole draft still waits for approval before it is
  saved.
- Version markers and documentation moved to 6.33.0.

---

## 2026-11-23 — v6.32.0: Typed matter facts and clearer deadline dates

- **New AI action “Extract matter facts”.** It reads the same ACL-filtered,
  non-confidential matter corpus and returns typed proposals for monetary
  amounts, locations, parties, references and obligations. No contact details,
  currency conversion, totals, geocoding or inferred jurisdiction.
- **Per-matter fact register.** Accepted facts are stored with the exact source
  wording, citation passage, acceptance name and audit row (`AI_FACT_ACCEPTED`).
  Removal is a soft delete with `AI_FACT_REJECTED`. Facts never leave the
  matter — there is no global clause or precedent bank.
- **The two deadline fields are now explained in place.** *Trigger date — when
  the clock starts* is the real event date from your file and is never saved;
  *Deadline to diarise* is the date that goes on the calendar. A worked example
  and the "trigger date is never saved" note sit beside the fields.
- Version markers and documentation moved to 6.32.0. Kenya Law sourcing remains
  a licence decision; no scraping or bulk ingestion was added.

---

## 2026-11-23 — v6.31.0: Cited deadline proposals, propose-then-diary

- **New AI action “Find dates & deadlines”.** It sits under *Understand this
  matter* and reuses the v6.28 ACL-filtered matter corpus, so no confidential
  text and no new provider data path is introduced. No Kenya Law content is
  fetched or ingested.
- **Structured, cited proposals.** The provider returns JSON, not prose. Every
  proposal must cite a passage id issued by the server; unknown ids are
  discarded, quotes are verified against the supplied text, categories and
  confidence are whitelisted, and absolute dates are validated as real ISO
  calendar dates.
- **No silent date calculation.** A relative limit such as “within 14 days of
  service” is kept as a trigger rule with `statedDate: null`. The table asks the
  advocate for the trigger date, offers a plainly labelled calendar-day
  candidate, and warns that weekends, holidays and court rules have not been
  applied.
- **Explicit diary writes only.** Rows are collapsed until opened, absolute
  dates are preselected for convenience, and a confirmation dialog lists exactly
  what will be written. Accepted rows go through the existing audited
  `/api/calendar-events` route with an AI-proposal marker; the extraction itself
  writes `AI_DEADLINES_PROPOSED` and never touches the diary. Duplicate dates on
  the same document are flagged.
- Version markers and documentation moved to 6.31.0. Kenya Law sourcing remains
  a licence decision; no scraping or bulk ingestion was added.

---

## 2026-11-23 — v6.30.0: Stop any running AI task

- **One Stop control covers both AI surfaces.** While a one-shot answer or a
  document chat is in flight, a **Stop** button appears in the answer rail and
  the chat composer. It is also in **AI assistant → Work with the answer**
  (**Stop AI task**, Ctrl+Alt+X), so it works even when the rail is closed.
- **Cancellation reaches the provider.** The editor passes an `AbortSignal`
  from the button through `/api/ai/gemini` into the Gemini / OpenRouter fetch.
  A stopped task is neither audited as a provider failure nor retried against
  the fallback provider, and no generation is left running upstream.
- **Stopped is an honest state, not an error.** The rail and the chat show
  “stopped” instead of an error, insert/replace actions stay hidden, and
  **Try again** repeats the exact same scoped job against the same anchored
  passage. Starting another AI action, discarding the answer or leaving the
  document also cancels the old task.
- Fixed a flaky verification helper: `scripts/test-drive-upload.mjs` now compares
  notification IDs rather than totals, because `/api/notifications` returns
  only the newest 30 rows.
- Version markers and documentation moved to 6.30.0. Deadline extraction and
  propose-to-diary move to v6.31.

---

## 2026-11-23 — v6.29.0: AI menu regrouped by purpose

- **The AI assistant menu is now arranged by purpose, not by verb.** Four
  labelled sections replace the old Write / Understand / Review mix:
  **Understand this matter** (matter review, summarise, research), **Draft and
  improve text** (help me write, refine selection), **Work with the answer**
  (insert last answer, review pending, chat, clear chat), and **Safety and
  information** (confidential AI opt-in when applicable, About the AI assistant).
- **No behaviour changed.** Every command, keyboard shortcut, disabled state,
  ACL check, approval step and audit entry is the same as in v6.28. This is a
  navigation and clarity release only.
- Version markers and documentation moved to 6.29.0. Deadline extraction and
  propose-to-diary move to v6.30.

---

## 2026-11-23 — v6.28.0: cited matter review + confidential AI opt-in

- **New `Review current matter` action.** The AI assistant now builds a
  server-side corpus from every readable document in the open matter, applies
  the existing ACL rules before any passage is sent, and asks the provider for
  structured issue-spotting findings instead of prose.
- **Every finding is cited.** Categories include parties, dates/deadlines,
  obligations, liability/risk, missing or unclear clauses, contradictions and
  questions to verify. Each finding carries severity, a suggested next step, a
  verification note and source passages. Passing an unissued passage id makes
  the finding discardable; a quote that does not appear in the sent passage is
  replaced with the real text.
- **Source chips navigate to the passage.** Clicking a citation in the rail
  selects and scrolls to the quoted words in TipTap. A citation from another
  document opens that document, carries the review result across the document
  change, and highlights the passage there.
- **Confidential documents are refused by default.** `Document` now stores a
  marker-only `aiOptInById` / `aiOptInAt` pair. The marker can switch it on from
  the AI menu; enabling, withdrawing, blocked attempts and actual use are all
  audited. Re-marking, unmarking or transferring the marker clears the consent.
  Matter review excludes confidential documents unconditionally.
- **No Kenya Law scraping was added.** This release works only on documents the
  firm already holds; sourcing from Kenya Law remains a separate, later design
  discussion.

---

## 2026-11-23 — v6.27.0: anchored AI edits + Kenyan counsel guardrails

- **Highlighted text now stays anchored.** New `src/lib/ai-anchor.ts` keeps a
  mapped ProseMirror decoration over the exact passage selected when an AI job
  starts. Clicking elsewhere while the provider answers no longer moves the
  target. The passage is violet; pending AI text remains blue.
- **New placement actions.** An anchored answer can **Replace highlighted
  section** or be **Inserted after the highlight**, using the live mapped range.
  "Insert at cursor" remains available as an explicit override. If the passage
  changed while the assistant worked, the rail warns before approval.
- **All actions now see the highlight.** Previously only Refine and
  Summarise-selection received the selected text. Draft, Research and Chat now
  include the anchored passage too, so the answer is about the section the
  lawyer actually marked. Regenerate reuses the same job and anchor.
- **Kenyan counsel prompt hardened.** `src/lib/ai-gemini.ts` now casts the
  assistant as an experienced Kenyan advocate, adds explicit fact and authority
  discipline (no invented parties, dates, sections, case names or citations;
  `[VERIFY: …]` for gaps; a verification note on research), and requires draft/
  refine answers to contain only the text to insert. Both OpenRouter and Gemini
  receive the same system instruction.
- Version markers and all docs moved to 6.27.0. The PDF viewer and ACLs were
  untouched.

---

## 2026-11-23 — v6.26.0: approval-gated AI insertion + AI menu rebuild

- **AI text is now a pending draft until approved.** Inserting or replacing from
  the answer rail, from document chat, or from the menu no longer autosaves.
  `src/lib/ai-suggestion.ts` marks the range blue and publishes chip actions on
  a small event bus; `EditorView` suppresses autosave while pending, and only
  Approve writes `getHTML()` plus an `applied · approve` audit row. Reject
  restores the exact pre-replace HTML in one transaction and files
  `applied · reject`. The rail shows a blue **Review in the document** card with
  Approve & save / Reject buttons, and the section badge reads **Pending**.
- **The Gemini menu became the AI assistant menu.** The trigger now tells the
  truth about the provider (OpenRouter is primary), shows a busy/check/warning
  status line, and groups items under Write, Understand and Review. Every entry
  does real work: Help me write, Research, Summarise whole/selection, four
  Refine modes (including a new `shorten`), Insert last answer, Review pending
  suggestion, Chat toggle, Clear chat, and an About dialog explaining provider
  fallback, document-text disclosure and approval. Disabled items carry
  reasons. `Ctrl+Alt+W/R/S/C` are wired in `EditorView` and listed in Help.
- **State wiring.** The brief dialog moved up to `EditorView` so menu items and
  shortcuts share it. `GeminiPanel` now uses the same gated insert path as the
  answer pane and reacts to a clear-chat signal from the menu. Chat insertion
  is no longer audited before approval.
- **Audit route** accepts the new approval-only `approve` / `reject` modes; no
  provider call is made for them. Version markers and docs moved to 6.26.0.
- **Collaboration direction agreed:** Yjs will be introduced as a comment-only
  + presence layer (SQLite remains authoritative for threads and audit); full
  live co-editing is deliberately deferred. No Yjs dependency was added in
  this release.

---

## 2026-11-23 — v6.25.0: AI output beside the document

- **The right rail is now click-to-open sections.** The old three-way `Tabs`
  rail (one pane always forced open) was replaced by four independent
  `RailSection` collapsibles — Access, People, Delete and AI assistant — all
  closed until the writer clicks them. Delete still reads red because it is
  destructive; People still shows only the document's audience.
- **AI answers now sit beside TipTap.** The one-shot result state moved out of
  `EditorMenuBar` into `EditorView` through a new shared `src/lib/ai-result.ts`
  type, so the menu and the rail always show the same answer. The new
  `AiRailPanel` offers Copy, Save as `.txt`, Regenerate, Insert at cursor,
  Replace selection (when a selection was used), Discard, a provider/model
  label, a research warning and a widen/narrow toggle for a genuine
  side-by-side comparison. Nothing enters the document without a click.
- **Document chat moved into the same rail.** "Chat with this document" is no
  longer a floating drawer: the AI section now has an Answer / Chat toggle,
  with the conversation, Insert into document, Clear and scope warning kept
  intact. `GeminiBriefDialog` remains the only modal; the old
  `GeminiResultDialog` was removed.
- Generated PDF.js data folders (`standard_fonts/`, `cmaps/`, `wasm/`) were
  added to ESLint's ignore list alongside the worker. Version markers moved to
  6.25.0 and the README feature tour was updated.
- Verified after a clean rebuild and detached restart: lint and typecheck
  clean; `verify-http.mjs` all checks; `smoke-nextauth.mjs` 19/19;
  `test-pdf-viewer.mjs` 16/16; `test-drive-upload.mjs` 20/20. Live AI status
  reported `provider:"openrouter"`, `model:"openrouter/free"`, and a live
  summarization of a seeded document answered HTTP 200 through the same route.
  No key value appears in logs or client responses.

---

## 2026-11-23 — v6.24.2: PDF text assets + removal of blank test PDFs

- **Root cause of “PDFs won’t display”.** The eight PDFs visible in the app
  were all 209-byte stubs created by this project's own verification scripts
  (`viewer-check.pdf`, `nda-acme.pdf`, `engagement-letter.pdf`). PDF.js parses
  them as a one-page document, but they contain no content stream, so the page
  is correctly blank. They were matched by their exact bytes and deleted from
  the live database; one real one-page sample PDF (`reader-sample.pdf`) was
  uploaded through the normal intake route and verified to render text.
- **Real viewer bug fixed.** PDF.js does not bundle its data files. The reader
  passed only `workerSrc`, so standard-font PDFs could open with no visible
  text. `scripts/copy-pdf-worker.mjs` now also publishes `standard_fonts/`,
  `cmaps/` and `wasm/` from the pinned `pdfjs-dist` package, and
  `src/components/mmg/pdf-viewer.tsx` passes `standardFontDataUrl`, `cMapUrl`,
  `cMapPacked` and `wasmUrl` to `getDocument()`. All four generated paths are
  gitignored and replaced cleanly on every dev/build.
- `scripts/test-pdf-viewer.mjs` now also checks that the font, cmap and wasm
  assets are served. Both upload suites now import a shared
  `scripts/pdf-fixture.mjs` that produces a real one-page PDF with text, so
  future verification runs cannot recreate blank-looking test files.
  Version markers moved to 6.24.2.
- Verified after a clean rebuild/restart: lint and typecheck clean; all four
  asset URLs return 200; `test-pdf-viewer.mjs` 16/16, `test-drive-upload.mjs`
  20/20, `verify-http.mjs` all checks and `smoke-nextauth.mjs` 19/19. A real
  PDF uploaded through the app returned inline from `/view` and PDF.js
  extracted its text. Zero 209-byte stubs remain in the live database.

---

## 2026-11-23 — v6.24.1: working free AI router + clearer upstream errors

- Switched the OpenRouter default from the pinned `google/gemma-4-31b-it:free`
  to `openrouter/free`. The pinned Gemma model returned 429 from Google AI
  Studio's shared free pool immediately after the key was added; the Free
  Models Router answered successfully and falls back only to other free models.
- `upstreamDetail()` now reads `error.metadata.raw`, so OpenRouter's generic
  "Provider returned error" is replaced by the real upstream sentence in the
  UI. The 429 message no longer claims the account allowance is used up when
  the actual cause is a single overloaded model.
- `/api/ai/gemini` now returns a `details` array with one sanitised upstream
  reason per failed provider, alongside the existing `tried` codes.
- Saved a private copy of the supplied key outside the repository and added it
  to the gitignored `.env`. Bumped all version markers to 6.24.1.
- Verified with `npm run lint`, `npx tsc --noEmit`, `npm run build`, a live
  restart, the status probe (`provider:"openrouter"`, `model:"openrouter/free"`)
  and a live dummy-document summarization that answered 200 via OpenRouter.
  `verify-http.mjs` (all checks), `smoke-nextauth.mjs` (19/19) and
  `test-pdf-viewer.mjs` (13/13) still pass.
- Probed all 12 free catalog models plus `openrouter/free` with a tiny call at
  the user's request. Working at that moment: `openrouter/free` (served
  `google/gemma-4-26b-a4b-it:free`), NVIDIA Nemotron 3.5 Lightning / 3 Ultra /
  3.5 Super VL / 3 Nano Omni, LiquidAI LFM3-1.7B, Dots3-Note Preview and
  Recursive Flint. Google Gemma 4 (both sizes), Baidu ERNIE 5.5 Flash,
  InclusionAI Ling 3.2 Flash and Particle-1 returned 429 from their shared
  upstream pools. This is per-model upstream capacity, not a key or quota
  problem; the Free Models Router remains the right default. Model choices made
  in the OpenRouter website do not affect MGG Drive — only `OPENROUTER_MODEL`
  in `.env` does.

---

## 2026-11-23 — v6.24.0: inline PDF reader (no forced download)

- Added `pdfjs-dist@6.5.438` and a lazy-loaded `src/components/mmg/pdf-viewer.tsx`.
  Uploaded PDFs now render inside the editor with page navigation, zoom,
  fit-width, selectable text and a clear loading/error state. TipTap is
  deliberately untouched — it edits HTML documents, not fixed-layout PDFs.
- Added `GET /api/documents/[id]/view`: an inline-bytes sibling of the download
  route. Both doors now call one shared helper,
  `src/lib/document-file-access.ts`, so session, soft-delete, marker-only and
  folder-share ACLs cannot drift. `/file` still forces `attachment`; `/view`
  answers `inline` with `nosniff` and `no-store`. The Download button remains,
  plus a new-tab "Open PDF" link.
- Added `scripts/copy-pdf-worker.mjs` to `predev`/`prebuild`: it publishes the
  pinned worker to `public/pdf.worker.min.mjs` (gitignored) so it is same-origin
  and copied into the standalone deployment by `copy-standalone.mjs`.
- Excluded the generated worker from ESLint and fixed the React hook findings
  in the viewer (remount-on-url-change instead of effect-time state resets;
  zoom percentage held in state instead of read from a ref during render).
- Added `scripts/test-pdf-viewer.mjs` covering the byte round-trip, inline vs
  attachment headers, anonymous/editor/guest/marker ACLs and the worker asset.
  Made `test-drive-upload.mjs` rerunnable on a live database (unique folder name
  and a per-run notification delta instead of a global count).
  Bumped every version marker to 6.24.0 and updated README + §14 of
  `CHANGES-GOOGLE-AUTH-AND-SETUP.md`.
- Verified with `npm run lint`, `npx tsc --noEmit`, `npm run build`, a live
  restart, `test-pdf-viewer.mjs` (13/13), `test-drive-upload.mjs` (20/20),
  `verify-http.mjs` (all checks) and `smoke-nextauth.mjs` (19/19). The new
  `/api/documents/[id]/view` route appears in the build output and the worker
  asset returns HTTP 200.

---

## 2026-11-23 — v6.23.0: OpenRouter fallback for the AI assistant

- Added `src/lib/ai-openrouter.ts` and `src/lib/ai-provider.ts`. With an
  `OPENROUTER_API_KEY` present, OpenRouter answers first and Gemini is the
  automatic second try (reverse with `AI_PROVIDER=gemini`); with only one key,
  behaviour is unchanged. Both adapters receive the same locked-down legal
  prompt and document text — no scope or ACL rule was relaxed.
- `/api/ai/gemini` now tries each configured provider in order, audits which
  one answered (and each failure), and still enforces the same session/role,
  marker-only, soft-delete, size and 10-per-minute guards. `GET` reports both
  providers' availability.
- Documented `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, `AI_PROVIDER` and the
  test-only `OPENROUTER_BASE_URL` in `.env.example` and README; bumped the
  version marker to 6.23.0. No live key was added, so this deployment remains
  Gemini-only until one is supplied.
- Verified with `npm run lint`, `npx tsc --noEmit`, `npm run build`, and a local
  stub test of the adapter (role mapping, prompt preservation, provider order,
  error detail). `scripts/verify-http.mjs` and `scripts/smoke-nextauth.mjs`
  (19/19) still pass; the server was restarted onto the new build.

---

## 2026-11-23 — v6.22.0 review pass (fixes, verification and redeploy)

Context: a full code review while the production standalone server was serving
reviewers. Source-only edits were made first; the live database was used for
verification as agreed; secrets were **not** rotated. The only interruption was
the approved rebuild/restart of port 3000.

### Added

- `src/app/api/drive/upload/route.ts` — the missing server half of drag-and-drop
  and the Upload button. The client (`drive-upload.ts`, `mmg-api.ts`) had called
  this endpoint since v6.15 but no route existed, so every upload 404'd. The new
  route enforces session + `canEditFloor`, the shared type allowlist and 10 MB
  cap, matter/folder existence, cross-matter and soft-delete checks, stores bytes
  as base64 on the `Document` row, and writes one `UPLOADED_FILE` audit row per
  file. The existing `/api/drive/upload-summary` still writes the single batch
  notification.
- `.gitignore` — ignores `node_modules/`, `.next/`, `db/*.db*`, logs and OS noise,
  and all `.env` files except `.env.example`.
- Seed-time Admin provisioning in `prisma/seed.ts` from `ADMIN_SEED_EMAIL` /
  `ADMIN_SEED_PASSWORD`, so a reseed no longer strands the app on `/setup`.

### Fixed

- **Admin role consistency.** `bootstrap` used a local `role === 5` check for
  deletion requests, hiding them from Admin (6) despite the shared
  `canApproveDeletions` key allowing them; it now uses the shared key. Account
  deletion requests notify owners *and* Admin via `notifyLeaders`. All four
  deletion-request routes carry accurate role wording. Approving an account
  deletion now transfers the target's confidential markers to the approver and
  refuses to delete the Admin account.
- **Recycle-bin gaps.** Binned content is now hidden by `PATCH /documents/[id]`,
  `/documents/[id]/file`, `/documents/[id]/people`, `/api/ai/gemini`,
  `/api/grants`, folder creation/ensure (parent IDs, sibling-name collisions),
  and calendar-event targets.
- **Lint/React errors.** Unused `role` props in the two delete dialogs and
  synchronous `setState`-in-effect in the billing and recycle-bin dialogs.
  Billing now resets by remounting with a key; the recycle bin fetches
  asynchronously with a cancellation guard.
- **Misleading 2FA claims.** `totp` was declared in the NextAuth credential
  schema and in comments but never verified. Removed the field and corrected
  the wording to "password only; 2FA planned".
- **Stale smoke test.** `scripts/smoke-nextauth.mjs` still assumed v6.2's
  "managers see confidential documents" rule and crashed on `willDoc.id`.
  Rewritten for the v6.17 marker-only rule, with slice comparisons instead of
  hard-coded document counts.

### Changed / documented

- `README.md` — v6.22.0, six roles, marker-only confidentiality, setup wizard,
  full `.env` key list, gitignore/rotation guidance, production notes.
- `README-LAUNCH.md` — historical banner marking its v6.15.1 instructions stale.
- `.env.example` — all current keys, setup-token guidance, rotation reminders.
- `CHANGES-GOOGLE-AUTH-AND-SETUP.md` — section 11 with the full review record.
- `scripts/smoke-nextauth.mjs` — see Fixed above.

### Security notes

- `.env` is now gitignored. A filled `.env` that was ever tracked still requires
  rotation of `AUTH_SECRET`, `SETUP_TOKEN`, the seeded Admin password,
  `GOOGLE_CLIENT_SECRET` and `GEMINI_API_KEY`. Rotating `AUTH_SECRET` signs
  everyone out; Google/Gemini changes must be coordinated provider-side.
- Remaining documented caveats: in-memory rate limits/lockout, SQLite with
  base64 file bytes, public intake relying on an IP throttle, no enforced 2FA,
  and privileged document text being sent to Google's free Gemini tier.

### Verification

- `npm run lint` — clean. `npx tsc --noEmit` — clean. `npm run build` — clean;
  `/api/drive/upload` present in the route table.
- `scripts/test-drive-upload.mjs` — 20/20 passed.
- `scripts/verify-http.mjs` — all passed.
- `scripts/smoke-nextauth.mjs` — 19/19 passed.
- Homepage and `/setup` returned 200 after redeploy; port 3000 standalone
  server restarted onto the new build. `scripts/test-versions.mjs` is dev-only
  (uses the `x-mmg-user` header compiled out in production) and was not run.

### Deployment / rollback

- Rebuild and restart caused the single approved outage (about a minute).
- Rollback snapshot: `%TEMP%\mgg-rollback-20261123` — source tree, `.env`, and a
  pre-change copy of `db/custom.db`.

### Error-surfacing improvement (follow-up, same session)

- `src/lib/ai-gemini.ts` — Google's 503/4xx/5xx bodies are now parsed for the
  human `error.message` (sanitised, 240-char cap) and included in the message
  shown in the editor's result card / Gemini panel. A dedicated 503 branch says
  "Gemini is overloaded right now. Google says: …"; the timeout message now
  explains that overload is the usual cause. The route also returns a separate
  `detail` field for support. No quota, retry or provider behaviour changed.
- Verification ran against the live DB as agreed, leaving test rows (upload
  PDFs, "Smoke Test" guests, audit lines).

### Investigation — Gemini assistant failures (no code change made)

The AI tab looks correctly configured (`GET /api/ai/gemini` → `configured:true`,
model `gemini-3.8-flash`); the key is present and valid (models list and
`countTokens` both return 200 in under a second). Generation calls fail upstream:
Google returns `503 — "This model is currently experiencing high demand"` or
hangs until the app's 30-second abort fires. Every tested model and even the new
Interactions API show the same 503, so this is Google-side capacity, not a bad
key, wrong model, region block, or app bug. The app converts those failures into
HTTP 502 with the generic messages "The Gemini service answered with an error
(503). Try again." or "Gemini took too long to answer." — Google's real
"high demand" detail is captured in `GeminiError.detail` but never sent to the
browser. See `CHANGES-GOOGLE-AUTH-AND-SETUP.md` §12 for the full evidence and
the proposed error-message improvement (not applied).

### Follow-up: free-tier behaviour check (no code change)

Six back-to-back generation calls from this machine produced **0 successes**:
3 hung until a 12 s local abort, 1 returned 503 "high demand", and 2 returned
**429 "You exceeded your current quota"** — the diagnostic calls used up the
remaining free daily quota. Google's own docs say per-day quotas reset at
midnight Pacific, that limits are per project (not per key), and that "specified
rate limits are not guaranteed and actual capacity may vary". Google's public
status page showed no broad severe incident, and community reports confirm 503s
on the free tier even when RPM limits are respected. So the free API does not
*always* time out, but it has no capacity guarantee and is exhausted now.
`CHANGES-GOOGLE-AUTH-AND-SETUP.md` §12 records the findings and free-tier
alternatives (Groq, OpenRouter `:free`, or waiting for the quota reset).
