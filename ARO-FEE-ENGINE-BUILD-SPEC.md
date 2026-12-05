# MGG matter fee estimator — build specification

**Status:** build in progress  
**Date recorded:** 30 Nov 2026  
**Decision source:** user instructions in this session

## 1. Plain-language goal

Build MGG's own fee calculator inside MGG Drive. It is guided by the Kenyan Advocates (Remuneration) Order (ARO), but it is not a copy of the external KKN Law calculator and it is not a final Bill of Costs.

It must:

- estimate the likely cost of a matter from the details entered when the matter starts;
- carry that estimate through the matter to conclusion as real events and receipts happen;
- let a human edit every input, every calculated line and every final amount;
- show the rule, citation and version behind each calculated figure;
- keep the existing rule: billing proposes, a human with Manager/Owner/Admin access decides;
- post one real `ClientExpense` only after approval;
- show the calculator only where the user has permission on the matter.

## 2. Name

ARO means **Advocates (Remuneration) Order**. In Kenya the main instrument is the Advocates (Remuneration) Order, 2014, L.N. 35/2014, with later amendments such as L.N. 45/2014 for Schedule 7 higher-scale figures.

## 3. Access model

Six roles stay. Matter access is a separate layer on top of them.

| User | Matter access | Calculator |
|---|---|---|
| Assigned/responsible advocate | Their own matters | Prepare and edit estimates |
| Explicit matter team member | Only the matters granted to them | View; edit only where granted `EDIT_FEES` |
| Manager | Drive-wide, because managers are firm partners | View and edit; approve billing drafts |
| Owner | Drive-wide oversight | View and edit; approve billing drafts |
| Admin | Full compliance visibility | View and edit; approve billing drafts |
| Guest/outside brief user | Only live explicit grants | View only; never edit fees |

Role decides what a person may do. Matter access decides which matter they may do it to. Managers, Owners and Admin keep the drive-wide view. Below that floor, a matter is visible only when the user is the responsible advocate or holds a live grant reaching that matter.

## 4. Data model

### New matter fields

- `responsibleUserId` — the advocate primarily responsible for the matter.
- `createdById` — the user who opened the matter.

### New ARO tables

- `AroRuleSet` — version, source, effective date, verification state, approval details.
- `AroRule` — schedule, paragraph, category, basis, band, rate, fixed amount, minimum, maximum, multiplier, unit and citation.
- `MatterFeeProfile` — the opening facts for one matter.
- `MatterCostLine` — one estimate or actual cost line, with both `calculatedAmount` and human-editable `amount`.

`DraftCharge` is extended with `matterId` and `costLineId` so calculator lines use the same approval gate and the same one-post ledger rule.

## 5. Calculation rules

- Every calculated line keeps the original `calculatedAmount`.
- A human edit changes `amount`, sets `humanAdjusted`, and records who, when and why.
- Rule sets are versioned and can be marked verified or unverified.
- The seed rule set records its primary source and is now **verified** against the Kenya Law consolidated Order dated 31 December 2022, with paragraph 49A and section 45(1)(c) transcribed verbatim. The court-filing placeholder stays inactive until the current Judiciary fee schedule is entered; confirm current court fees separately before quoting them.
- The estimate clearly says when no verified rule exists or no rule matched.

## 6. Human control

Editable in the UI:

- matter type, court, role, value, rent, debt, security, term, defended basis, VAT, expected events and assumptions;
- quantity, unit amount and final amount on every cost line;
- manual cost lines added by hand;
- receipt amount at approval time.

Manager, Owner and Admin may add, edit and retire rule versions. All changes are audited.

## 7. Approval and ledger

1. An estimate line may be sent for approval as a `DraftCharge`.
2. Manager/Owner/Admin approves or rejects it.
3. Approval posts one `ClientExpense` and cannot post twice.
4. The cost line mirrors the final status and posted amount.
5. A rejected line stays visible with its status and reason.

## 8. Sources and limits

The external ARO Calculator is a scope reference only. Its code, page text and curated tables are not copied into MGG Drive.

Primary sources to enter and verify before treating figures as current:

- Advocates (Remuneration) Order, 2014 (L.N. 35/2014);
- L.N. 45/2014 higher scale;
- current Judiciary filing-fee schedule;
- Stamp Duty Act rates where relevant;
- VAT rules.

No Kenya Law or Juribase ingestion, scraping or RAG is part of this build. Link-out and manual, cited rule entry only.

## 9. Verification

Before release:

- database backup before schema change;
- `npm run db:generate` and `npm run db:push`;
- `npm run lint`;
- `npx tsc --noEmit --pretty false`;
- `npm run build`;
- existing smoke suites;
- a new smoke test for matter access, calculator edit rights and one-post approval.
