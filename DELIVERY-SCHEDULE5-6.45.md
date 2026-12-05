# Delivery report — v6.45 Schedule 5 Part I / Part II and universal fee profiles

Date: 2026-12-05
Scope: matter fee profiles, criminal ARO Schedule 5 Part II, Schedule 5 Part I hourly billing, backfill and acceptance testing.

## 1. What was delivered

### Universal opening fee profile

- Every matter now receives exactly one opening `MatterFeeProfile` in the same
  transaction that creates the matter:
  - `POST /api/matters`
  - `POST /api/intake`
  - `prisma/seed.ts`
- A blank profile is intentional. The Fees / Estimate dialog shows the schedule,
  matter type, court, rule set, verification status and the missing fields, and
  marks the profile **Needs configuration** rather than guessing a schedule.
- `src/lib/matter-profile.ts` is the single source for profile defaults,
  completeness, Part II worksheet normalisation and opening-profile creation.

### Criminal classification and Schedule 5

- `CRIMINAL` is a real transaction type with its own menu group.
- `applyProfileDefaults` forces every criminal profile to `Schedule 5` and, when
  no basis is chosen, defaults to `SCHEDULE_5_PART_II`. Court level can no longer
  redirect criminal costs to Schedule 6 or 7.
- Rule matching treats the schedule as a hard boundary, keeps the inclusive
  debt-collection scale (`DEBT`) away from the Part II assessment items, and
  rejects cross-schedule rules.

### Schedule 5 Part II

- Structured worksheet: care and labour, papers, importance, value, party
  interests, complexity, other circumstances, instruction fee and per-item
  quantities.
- Separately chargeable work items are calculated from the stored quantities,
  with the exact figures, units and citations. The authorised instruction fee is
  always a human entry; when missing, the profile stays **Needs configuration**
  and the estimate carries an explicit warning instead of inventing a figure.

### Schedule 5 Part I (hourly)

- `MatterHourlyAgreement` and `MatterHourlyRate` store:
  - written and signed agreement, signer and signing date;
  - agreement reference, effective dates and notes;
  - multiple rates, each with its own effective date and optional timekeeper.
- The Billing dialog logs hours + minutes, work description, matter, agreement
  and rate. `TimeEntry.rateAtEntry` freezes the negotiated rate of the day, so
  `rate × time` remains auditable after later rate changes.
- Criminal Part I agreements require the written, signed client agreement under
  section 45(1)(c) of the Advocates Act. Non-criminal Schedule 5 elections
  require the paragraph 22 written-election confirmation and reference; the
  schedule's own minimum amounts remain in the rule data.

### Double-billing prevention

- Part I and Part II are mutually exclusive for professional money:
  - Part I matters refuse professional ARO/attendance drafts and professional
    Part II cost lines from reaching Billing;
  - court-filing and registry disbursements remain billable;
  - hours are refused on Part II and debt-collection matters;
  - invoiced time entries and expenses are frozen;
  - a time entry already on an invoice cannot be invoiced again.
- Existing approval, audit, invoice-freezing and permission architecture is
  unchanged.

## 2. Verification evidence

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | Pass |
| `npm run lint` | Pass |
| `npm run build` | Pass (standalone output copied) |
| `node scripts/acceptance-schedule5.mjs` | **ALL CHECKS PASSED** on a freshly seeded throwaway DB |

The acceptance suite exercises the real HTTP routes and covers:

1. every seeded matter has exactly one profile;
2. `POST /api/matters` and `POST /api/intake` create one blank opening profile;
3. a blank profile is visibly marked as needing configuration;
4. criminal classification is forced to Schedule 5 despite a Schedule 7 input;
5. the full Part II worksheet saves and reports complete;
6. every Schedule 5 Part II item is calculated at its exact figure and citation
   (instruction fee, drawing, engrossing, fair copying, perusing, attendance,
   telephone, time, letters, letter folios, receiving letters, receiving folios,
   formal opinion, journey day, journey hour);
7. a missing instruction fee is warned about, never invented;
8. Part I needs a written agreement and a signer;
9. Part I keeps the reference, signer, dates and multiple rates;
10. hours + minutes, matter, agreement, rate and `rate × time` are stored;
11. the rate of the day is selected from the effective dates;
12. a day outside the agreement is refused;
13. hours on a Part II matter are refused;
14. the Billing ledger exposes the agreement, rate and rate × time;
15. a matter invoice freezes the attributed hours and cannot invoice them twice;
16. invoiced hours cannot be edited or deleted;
17. a leftover ARO attendance draft is refused on Part I;
18. a court-filing disbursement is still allowed on Part I;
19. a professional Part II line cannot be sent to Billing on Part I;
20. the backfill dry-run writes nothing, the first live run creates one profile,
    the second is a no-op, and existing profiles are untouched;
21. CRIM-001 is Schedule 5 / CRIMINAL / Milimani / Part II after a fresh seed.

Run it against a disposable database only:

```powershell
$env:DATABASE_URL='file:C:/path/to/mgg-acceptance.db'
npx prisma db push --skip-generate
npx tsx prisma/seed.ts
npx next dev -p 3100
$env:BASE_URL='http://localhost:3100'
node scripts/acceptance-schedule5.mjs
```

The script refuses to run when `DATABASE_URL` points at `db/custom.db`.

## 3. Backfill report on the working database

Command:

```powershell
$env:DATABASE_URL='file:C:/Users/HP_User/Desktop/MGG LLP/App/db/custom.db'
npm run db:backfill-fee-profiles -- --dry-run
npm run db:backfill-fee-profiles
npm run db:backfill-fee-profiles
```

Observed results:

| State | Matters | Profiles | Cost lines | Drafts | Expenses | Invoices | Time entries |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Before | 5 | 2 | 1 | 5 | 0 | 0 | 0 |
| After | 5 | 5 | 1 | 5 | 0 | 0 | 0 |

- Dry run: 3 missing (`CIV-001`, `CONTRACT-001`, `LAND-001`), nothing written.
- First live run: created 3 blank profiles, skipped 2 existing profiles.
- Second live run: created 0, skipped 5 — repeatable and non-destructive.
- No cost line, draft, expense, invoice or time entry was created or changed.

Safety copy: `db/custom.db.before-schedule5-hourly-20261204-072858` (kept
untracked; `db/*.db.*` is now ignored).

## 4. Data caveat on the working database

The working `db/custom.db` still contains the older demo seed for two profiles:

- `CRIM-001` is stored as `Schedule 7` / `SUBORDINATE` with no billing basis.
- `ELEC-001` is stored as `Schedule 6` / `ELECTION`.

`prisma/seed.ts` now creates the correct result (`CRIM-001` = Schedule 5 /
`CRIMINAL` / Part II), so the acceptance suite proves the intended state on a
fresh seed. The destructive seed was deliberately **not** run against the
working database. To correct the demo data, either reseed a disposable copy, or
open Fees / Estimate on `CRIM-001` and save it with `CRIMINAL` + Schedule 5 +
Part II. Do not run `npm run db:seed` against a database holding real work.

## 5. Legal review still outstanding

- The full paragraph 49A and section 45(1)(c) wording still needs a reliable
  transcription before it is quoted verbatim in UI copy.
- Court fees and any changes after the consolidated 31 December 2022 Order still
  need checking; the seed marks the rule set as unverified for that reason.
- Kenya Law's consolidated HTML could not be fetched because of the AWS WAF
  challenge; the figures used are transcribed from LSK L.N. 35/2014 pp. 279–299
  and cross-checked against the consolidated version.

## 6. Rollback

Restore the safety copy and restart the app:

```powershell
Copy-Item 'db/custom.db.before-schedule5-hourly-20261204-072858' 'db/custom.db' -Force
```

The schema changes are additive (`TimeEntry` columns, `MatterFeeProfile` columns,
`AroRule.quantityKey`, `MatterHourlyAgreement` / `MatterHourlyRate`), so an older
database remains readable by the new code until the profiles are configured.
