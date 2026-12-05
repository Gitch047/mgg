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
| `node scripts/acceptance-schedule5.mjs` | **ALL CHECKS PASSED** on a freshly seeded throwaway DB, twice in a row |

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

The script refuses to run when `DATABASE_URL` points at `db/custom.db`. The
suite now also checks the two transcribed provisions and the rule-set source
metadata. It was run twice against the same freshly seeded database and passed
both times, so its restore step is repeatable.

To refresh only a rule set's source metadata after a re-check (no rules,
profiles, charges, invoices or time entries are touched):

```powershell
npm run db:refresh-aro-source -- --dry-run
npm run db:refresh-aro-source
```

The refresh refuses to mark an empty rule set verified, so a legacy skeleton
with the same name cannot inherit the source check.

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

## 5. Statutory text and source check

The earlier caveat about the two criminal provisions has been closed. Both are
transcribed verbatim in `src/lib/aro-statute.ts` and quoted in the Fees dialog.

**Paragraph 49A — Costs in criminal cases** (Advocates (Remuneration) Order,
Legal Notice 64 of 1962; amendment history L.N. 73/1983, s. 5; L.N. 35/2014,
s. 3):

> Costs in criminal cases, whether in the High Court or subordinate courts, if
> not agreed or ordered, shall be taxed as between advocate and client under
> Schedule 5.

**Section 45(1)(c)** (Advocates Act, Cap. 16):

> (1) Subject to section 46 and whether or not an order is in force under section
> 44, an advocate and his client may—
>
> (c) before, after or in the course of any proceedings in a criminal court or a
> court martial, make an agreement fixing the amount of the advocate's fee for
> the conduct thereof, and such agreement shall be valid and binding on the
> parties provided it is in writing and signed by the client or his agent duly
> authorized in that behalf.

**Sources and version check**

- The Order text is from the Kenya Law consolidated version dated 31 December
  2022, revised by the 24th Annual Supplement (Legal Notice 221 of 2023).
  Kenya Law lists that as the latest version, and no later amendment to the Order
  had been published at the date checked (5 December 2026).
- The Act text is the Kenya Law version dated 26 April 2024, which incorporates
  the Statute Law (Miscellaneous Amendments) Act, 2024. Section 45(1)(c) is
  unchanged.
- The seeded ARO figures were cross-checked against the same consolidated text
  and against the LSK copy of L.N. 35/2014, pp. 279–299, so the starter rule set
  is now recorded as verified with its source.
- The one remaining administrative item is the current Judiciary court-fee
  schedule: the `FILING` rule is deliberately inactive with no amount until that
  schedule is entered. This does not affect the ARO scale figures.
- On the working `db/custom.db`, `npm run db:refresh-aro-source` updated only the
  rule set's version label, source, verification flag, approver and check dates.
  Row counts before and after were identical: 5 matters, 5 profiles, 1 cost line,
  5 draft charges, 0 invoices, 0 expenses, 0 time entries, 44 rules, 1 rule set.

## 6. Rollback

Restore the safety copy and restart the app:

```powershell
Copy-Item 'db/custom.db.before-schedule5-hourly-20261204-072858' 'db/custom.db' -Force
```

The schema changes are additive (`TimeEntry` columns, `MatterFeeProfile` columns,
`AroRule.quantityKey`, `MatterHourlyAgreement` / `MatterHourlyRate`), so an older
database remains readable by the new code until the profiles are configured.
