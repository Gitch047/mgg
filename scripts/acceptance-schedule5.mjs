// Version 6.45 — end-to-end acceptance checks for Schedule 5 Part I / Part II.
//
// It drives the real API (the same routes the UI uses) against a running dev
// server whose DATABASE_URL points at a THROWAWAY, freshly seeded database.
// Never run this against the firm's working database: it writes test rows and
// deliberately invoices/approves them.
//
// Usage:
//   $env:DATABASE_URL='file:C:/.../mgg-acceptance.db'
//   npx next dev -p 3100
//   $env:BASE_URL='http://localhost:3100'
//   node scripts/acceptance-schedule5.mjs
//
// The checks cover:
//   1. universal opening profiles from the seed, the matter API and intake;
//   2. criminal classification forced to Schedule 5, court level ignored;
//   3. Schedule 5 Part II worksheet + exact statutory figures and citations;
//   4. Schedule 5 Part I written agreement, rate history, hours + minutes;
//   5. invoice freezing and the Part I double-billing guards;
//   6. the repeatable, non-destructive fee-profile backfill;
//   7. CRIM-001 regression (Schedule 5 / CRIMINAL / Milimani / Part II).
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { PrismaClient } from '@prisma/client';

const databaseUrl = process.env.DATABASE_URL ?? '';
if (/[\\/]db[\\/]custom\.db$/i.test(databaseUrl)) {
  console.error(
    'Refusing to run acceptance tests against the firm database. Point DATABASE_URL at a throwaway copy.'
  );
  process.exit(1);
}

const base = process.env.BASE_URL ?? 'http://localhost:3100';
const db = new PrismaClient();
const stamp = Date.now();
const testClientName = `S5 acceptance client ${stamp}`;
const testMatterReference = `S5ACC-${stamp}`;
const intakeEmail = `s5-acceptance-${stamp}@example.com`;
const intakeName = `S5 Intake ${stamp}`;
let failures = 0;

function report(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

async function check(name, fn) {
  try {
    await fn();
    report(name, true);
  } catch (error) {
    report(name, false, error instanceof Error ? error.message : String(error));
  }
}

async function signIn(email, password = 'mgg1234') {
  const jar = new Set();
  const absorb = (res) => {
    for (const cookie of res.headers.getSetCookie?.() ?? []) jar.add(cookie.split(';')[0]);
  };
  const cookie = () => [...jar].join('; ');
  const csrfRes = await fetch(`${base}/api/auth/csrf`);
  absorb(csrfRes);
  const { csrfToken } = await csrfRes.json();
  const signInRes = await fetch(`${base}/api/auth/callback/credentials`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookie() },
    body: new URLSearchParams({ csrfToken, email, password }),
    redirect: 'manual',
  });
  absorb(signInRes);
  const meRes = await fetch(`${base}/api/auth/me`, { headers: { cookie: cookie() } });
  const me = (await meRes.json().catch(() => ({}))).user ?? null;
  return { cookie: cookie(), me };
}

const owner = await (async () => {
  await waitForServer();
  return signIn('gicharu.k@mgg.co.ke');
})();
report('owner signs in', Boolean(owner.me?.id), owner.me?.email ?? 'no session');

async function api(path, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  if (owner.cookie) headers.cookie = owner.cookie;
  if (owner.me?.id) headers['x-mmg-user'] = owner.me.id;
  let body = options.body;
  if (options.json !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(options.json);
  }
  const res = await fetch(`${base}${path}`, {
    method: options.method ?? (options.json !== undefined ? 'POST' : 'GET'),
    headers,
    body,
  });
  return { res, status: res.status, data: await res.json().catch(() => ({})) };
}

async function waitForServer() {
  for (let attempt = 0; attempt < 90; attempt += 1) {
    try {
      const res = await fetch(`${base}/api/auth/csrf`);
      if (res.ok) return true;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return false;
}

async function profilesFor(matterId) {
  return db.matterFeeProfile.findMany({ where: { matterId }, select: { id: true, schedule: true, transactionType: true } });
}

const seedCriminal = await db.matter.findFirst({
  where: { reference: 'CRIM-001' },
  include: { feeProfile: true, client: true },
});
const seedBefore = seedCriminal?.feeProfile
  ? {
      schedule: seedCriminal.feeProfile.schedule,
      transactionType: seedCriminal.feeProfile.transactionType,
      billingBasis: seedCriminal.feeProfile.billingBasis,
      partIiWorksheet: seedCriminal.feeProfile.partIiWorksheet,
      electionInWriting: seedCriminal.feeProfile.electionInWriting,
      electionReference: seedCriminal.feeProfile.electionReference,
      notes: seedCriminal.feeProfile.notes,
      assumptions: seedCriminal.feeProfile.assumptions,
    }
  : null;

let testClient = null;
let testMatter = null;
let intakeClient = null;
const createdEventIds = [];
const createdDraftIds = [];
const createdInvoiceIds = [];

try {
  report('dev server answers', await waitForServer(), base);

  // ── 1. Universal opening profiles ────────────────────────────────────────
  await check('seed: every matter owns exactly one fee profile', async () => {
    const matters = await db.matter.findMany({ select: { id: true, reference: true } });
    const profiles = await db.matterFeeProfile.findMany({ select: { id: true, matterId: true } });
    assert.equal(profiles.length, matters.length, `${matters.length} matters but ${profiles.length} profiles`);
    const counts = new Map();
    for (const profile of profiles) counts.set(profile.matterId, (counts.get(profile.matterId) ?? 0) + 1);
    for (const count of counts.values()) assert.equal(count, 1);
    for (const matter of matters) assert.ok(counts.has(matter.id), `missing profile for ${matter.reference}`);
  });

  await check('seed: CRIM-001 is Schedule 5 / CRIMINAL / Milimani / Part II', async () => {
    assert.ok(seedCriminal?.feeProfile, 'CRIM-001 has no profile');
    assert.equal(seedCriminal.feeProfile.schedule, 'Schedule 5');
    assert.equal(seedCriminal.feeProfile.transactionType, 'CRIMINAL');
    assert.equal(seedCriminal.feeProfile.billingBasis, 'SCHEDULE_5_PART_II');
    assert.equal(seedCriminal.feeProfile.courtName, 'Milimani Law Courts');
  });

  await check('seed: rule set records the source check and the criminal citations', async () => {
    const fees = await api(`/api/matters/${seedCriminal.id}/fees`);
    assert.equal(fees.status, 200);
    assert.equal(fees.data.ruleSet?.verified, true, 'seeded rule set is still marked unverified');
    assert.match(fees.data.ruleSet?.source ?? '', /31 December 2022/);
    assert.match(seedCriminal.feeProfile.notes ?? '', /paragraph 49A/);
    assert.match(seedCriminal.feeProfile.notes ?? '', /section 45\(1\)\(c\)/);
  });

  await check('statute: paragraph 49A and section 45(1)(c) are transcribed verbatim', async () => {
    const text = await readFile(new URL('../src/lib/aro-statute.ts', import.meta.url), 'utf8');
    assert.ok(
      text.includes(
        'Costs in criminal cases, whether in the High Court or subordinate courts, if not agreed or ordered, shall be taxed as between advocate and client under Schedule 5.'
      ),
      'paragraph 49A wording is missing or altered'
    );
    assert.ok(
      text.includes(
        'provided it is in writing and signed by the client or his agent duly authorized in that behalf.'
      ),
      'section 45(1)(c) wording is missing or altered'
    );
  });

  // Matter API creates its profile in the same transaction.
  testClient = await db.client.create({ data: { name: testClientName } });
  const createdMatter = await api('/api/matters', {
    json: { clientId: testClient.id, name: `S5 acceptance matter ${stamp}`, reference: testMatterReference },
  });
  report('matter API opens a matter', createdMatter.status === 201, `HTTP ${createdMatter.status} ${createdMatter.data.error ?? ''}`);
  testMatter = await db.matter.findFirst({ where: { reference: testMatterReference } });
  await check('matter API creates exactly one blank opening profile', async () => {
    assert.ok(testMatter, 'matter row missing');
    const rows = await profilesFor(testMatter.id);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].schedule, null);
    assert.equal(rows[0].transactionType, null);
  });
  const blankFees = await api(`/api/matters/${testMatter.id}/fees`);
  await check('blank profile is visibly marked as needing configuration', async () => {
    assert.equal(blankFees.status, 200);
    assert.equal(blankFees.data.completeness?.state, 'NEEDS_CONFIGURATION');
    assert.ok(blankFees.data.completeness.missing.includes('Schedule is not set'));
  });

  // Public intake creates its profile in the same transaction.
  const intakeForm = new FormData();
  intakeForm.set('name', intakeName);
  intakeForm.set('email', intakeEmail);
  intakeForm.set('password', 'acceptance123');
  intakeForm.set('matterTitle', `Intake acceptance matter ${stamp}`);
  const intakeRes = await fetch(`${base}/api/intake`, { method: 'POST', body: intakeForm });
  const intakeData = await intakeRes.json().catch(() => ({}));
  report('public intake opens a matter', intakeRes.status === 201, `HTTP ${intakeRes.status} ${intakeData.error ?? ''}`);
  intakeClient = await db.client.findFirst({
    where: { name: intakeName },
    include: { matters: { include: { feeProfile: true } } },
  });
  await check('intake creates exactly one blank opening profile', async () => {
    assert.ok(intakeClient, 'intake client missing');
    assert.equal(intakeClient.matters.length, 1);
    assert.equal(intakeClient.matters[0].feeProfile?.schedule ?? null, null);
    assert.equal(intakeClient.matters[0].feeProfile?.transactionType ?? null, null);
  });

  // ── 2. Criminal classification and Schedule 5 cross-matching ─────────────
  const forced = await api(`/api/matters/${seedCriminal.id}/fees`, {
    method: 'PATCH',
    json: {
      transactionType: 'CRIMINAL',
      schedule: 'Schedule 7',
      courtLevel: 'HIGH_COURT',
      courtName: 'Milimani Law Courts',
      side: 'DEFENDANT',
      billingBasis: '',
      defended: true,
    },
  });
  report('criminal PATCH is accepted', forced.status === 200, `HTTP ${forced.status} ${forced.data.error ?? ''}`);
  await check('criminal classification is forced to Schedule 5 despite Schedule 7 input', async () => {
    assert.equal(forced.data.profile?.schedule, 'Schedule 5');
    assert.equal(forced.data.profile?.transactionType, 'CRIMINAL');
    assert.equal(forced.data.profile?.billingBasis, 'SCHEDULE_5_PART_II');
  });

  const partTwoWorksheet = {
    careLabour: 'Two accused, four-day trial, 11 witnesses.',
    papers: 'Charge sheet, 34 exhibits, 210 pages.',
    importance: 'Serious economic crime; client liberty at stake.',
    value: 'KES 4,800,000 alleged.',
    partyInterests: 'Client faces a custodial sentence.',
    complexity: 'Multi-document fraud; contested identification.',
    otherCircumstances: 'Two mentions and one bail application.',
    instructionFee: 120000,
    quantities: {
      drawing: 2,
      engrossing: 3,
      fairCopying: 4,
      perusing: 5,
      attendanceQuarterHours: 6,
      telephoneQuarterHours: 2,
      timeQuarterHours: 1,
      letters: 2,
      letterFolios: 3,
      receivingLetters: 2,
      receivingLetterFolios: 4,
      formalOpinion: 1,
      journeyDays: 1,
      journeyHours: 2,
    },
  };
  const savedWorksheet = await api(`/api/matters/${seedCriminal.id}/fees`, {
    method: 'PATCH',
    json: {
      transactionType: 'CRIMINAL',
      schedule: 'Schedule 5',
      courtName: 'Milimani Law Courts',
      side: 'DEFENDANT',
      billingBasis: 'SCHEDULE_5_PART_II',
      defended: true,
      partIiWorksheet: partTwoWorksheet,
      electionInWriting: false,
      electionReference: null,
    },
  });
  report('Part II worksheet saves', savedWorksheet.status === 200, `HTTP ${savedWorksheet.status} ${savedWorksheet.data.error ?? ''}`);
  await check('complete Part II worksheet is reported complete', async () => {
    assert.equal(savedWorksheet.data.completeness?.state, 'COMPLETE');
    assert.equal(savedWorksheet.data.completeness.missing.length, 0);
  });

  const estimate = await api(`/api/matters/${seedCriminal.id}/fees`, {
    method: 'POST',
    json: { action: 'GENERATE_ESTIMATE' },
  });
  report('Part II estimate generates', estimate.status === 200, `HTTP ${estimate.status} ${estimate.data.error ?? ''}`);
  const lines = estimate.data.lines ?? [];
  const codeOf = (line) => line.rule?.code ?? line.code;
  const byCode = Object.fromEntries(lines.map((line) => [codeOf(line), line]));
  const expected = {
    'S5-P2-INSTRUCTION': 120000,
    'S5-P2-DRAWING': 500,
    'S5-P2-ENGROSSING': 150,
    'S5-P2-FAIR-COPYING': 120,
    'S5-P2-PERUSING': 350,
    'S5-P2-ATTENDANCE': 6000,
    'S5-P2-TELEPHONE': 300,
    'S5-P2-TIME': 7000,
    'S5-P2-LETTERS': 600,
    'S5-P2-LETTER-FOLIOS': 600,
    'S5-P2-RECEIVING-LETTERS': 300,
    'S5-P2-RECEIVING-FOLIOS': 280,
    'S5-P2-OPINION': 35000,
    'S5-P2-JOURNEY-DAY': 15000,
    'S5-P2-JOURNEY-HOUR': 5000,
  };
  for (const [code, amount] of Object.entries(expected)) {
    await check(`Part II ${code} = KES ${amount}`, async () => {
      assert.ok(byCode[code], `${code} missing from estimate`);
      assert.equal(byCode[code].calculatedAmount, amount);
      assert.ok(byCode[code].citation?.includes('Schedule 5'), 'citation missing Schedule 5');
    });
  }
  await check('Part II quantity, unit and citation detail are exact', async () => {
    assert.equal(byCode['S5-P2-DRAWING'].quantity, 2);
    assert.equal(byCode['S5-P2-DRAWING'].unitAmount, 250);
    assert.match(byCode['S5-P2-DRAWING'].citation, /250 per drawing/i);
    assert.equal(byCode['S5-P2-ATTENDANCE'].quantity, 6);
    assert.equal(byCode['S5-P2-ATTENDANCE'].unitAmount, 1000);
    assert.match(byCode['S5-P2-ATTENDANCE'].citation, /1,000 per 15 minutes/i);
    assert.equal(byCode['S5-P2-OPINION'].unitAmount, 35000);
    assert.equal(byCode['S5-P2-JOURNEY-HOUR'].quantity, 2);
  });
  await check('criminal estimate never admits a Schedule 6 or 7 rule', async () => {
    for (const line of lines) {
      assert.ok(!/^HC-|^SUB-/.test(codeOf(line) ?? ''), `cross-schedule line ${codeOf(line)}`);
      assert.notEqual(line.kind, 'DEBT');
    }
  });
  await check('Part II professional total equals the separately chargeable items', async () => {
    const sum = Object.values(expected).reduce((total, value) => total + value, 0);
    const professional = lines
      .filter((line) => ['INSTRUCTION', 'DRAWING', 'ATTENDANCE', 'OTHER'].includes(line.kind))
      .reduce((total, line) => total + line.calculatedAmount, 0);
    assert.equal(professional, sum);
    assert.equal(estimate.data.totals.professional, sum);
  });

  // The instruction fee is a human decision and must never be invented.
  const noAssessment = await api(`/api/matters/${seedCriminal.id}/fees`, {
    method: 'PATCH',
    json: {
      transactionType: 'CRIMINAL',
      schedule: 'Schedule 5',
      courtName: 'Milimani Law Courts',
      side: 'DEFENDANT',
      billingBasis: 'SCHEDULE_5_PART_II',
      defended: true,
      partIiWorksheet: { ...partTwoWorksheet, instructionFee: null },
    },
  });
  const unassessedEstimate = await api(`/api/matters/${seedCriminal.id}/fees`, {
    method: 'POST',
    json: { action: 'GENERATE_ESTIMATE' },
  });
  await check('missing instruction fee is flagged, not invented', async () => {
    assert.equal(noAssessment.data.completeness?.state, 'NEEDS_CONFIGURATION');
    assert.ok(noAssessment.data.completeness.missing.some((item) => /instruction fee/i.test(item)));
    assert.ok((unassessedEstimate.data.warnings ?? []).some((item) => /instruction fee has not been assessed/i.test(item)));
    assert.equal(
      (unassessedEstimate.data.lines ?? []).find((line) => codeOf(line) === 'S5-P2-INSTRUCTION')?.calculatedAmount,
      0
    );
  });

  // ── 3. Schedule 5 Part I — written agreement, rate history, hours/minutes ─
  await api(`/api/matters/${testMatter.id}/fees`, {
    method: 'PATCH',
    json: {
      transactionType: 'CRIMINAL',
      schedule: 'Schedule 5',
      courtName: 'Milimani Law Courts',
      side: 'DEFENDANT',
      billingBasis: 'SCHEDULE_5_PART_I',
      defended: true,
    },
  });
  const partOneFees = await api(`/api/matters/${testMatter.id}/fees`);
  await check('Part I without a written agreement is needs-configuration', async () => {
    assert.equal(partOneFees.status, 200);
    assert.equal(partOneFees.data.completeness?.billingBasis, 'SCHEDULE_5_PART_I');
    assert.ok(partOneFees.data.completeness.missing.some((item) => /section 45\(1\)\(c\)/.test(item)));
  });

  const unsigned = await api(`/api/matters/${testMatter.id}/hourly-agreements`, {
    json: {
      agreementReference: 'S5/ACC/UNSIGNED',
      effectiveFrom: '2024-01-01',
      writtenAgreement: false,
      signedByName: '',
      signedAt: '2024-01-05',
      rates: [{ label: 'Partner', hourlyRate: 12000, effectiveFrom: '2025-01-01' }],
    },
  });
  report('Part I refuses an agreement that is not in writing', unsigned.status === 400, `HTTP ${unsigned.status}`);
  const noSigner = await api(`/api/matters/${testMatter.id}/hourly-agreements`, {
    json: {
      agreementReference: 'S5/ACC/NOSIGNER',
      effectiveFrom: '2024-01-01',
      writtenAgreement: true,
      signedByName: '',
      signedAt: '2024-01-05',
      rates: [{ label: 'Partner', hourlyRate: 12000, effectiveFrom: '2025-01-01' }],
    },
  });
  report('Part I refuses an unsigned agreement', noSigner.status === 400, `HTTP ${noSigner.status}`);

  const agreementRes = await api(`/api/matters/${testMatter.id}/hourly-agreements`, {
    json: {
      agreementReference: 'S5/ACC/001',
      effectiveFrom: '2024-01-01',
      writtenAgreement: true,
      signedByName: 'Allan Kiptoo',
      signedAt: '2024-01-05',
      notes: 'Signed in the firm’s office; original on the file.',
      rates: [
        { label: 'Partner', userId: owner.me.id, hourlyRate: 12000, effectiveFrom: '2025-01-01' },
        { label: 'Matter standard', userId: null, hourlyRate: 8000, effectiveFrom: '2024-01-01' },
      ],
    },
  });
  report('written and signed Part I agreement saves', agreementRes.status === 201, `HTTP ${agreementRes.status} ${agreementRes.data.error ?? ''}`);
  const agreementId = agreementRes.data.agreementId;
  const savedAgreement = (agreementRes.data.agreements ?? []).find((row) => row.id === agreementId);
  await check('agreement keeps reference, signer, dates and both rates', async () => {
    assert.ok(savedAgreement);
    assert.equal(savedAgreement.agreementReference, 'S5/ACC/001');
    assert.equal(savedAgreement.writtenAgreement, true);
    assert.equal(savedAgreement.signedByName, 'Allan Kiptoo');
    assert.ok(savedAgreement.signedAt);
    assert.equal(savedAgreement.rates.length, 2);
  });
  const partOneComplete = await api(`/api/matters/${testMatter.id}/fees`);
  await check('Part I becomes complete once the signed agreement exists', async () => {
    assert.equal(partOneComplete.data.completeness?.state, 'COMPLETE');
    assert.equal(partOneComplete.data.hourlyAgreements?.[0]?.agreementReference, 'S5/ACC/001');
  });

  const partnerRate = savedAgreement.rates.find((rate) => rate.label === 'Partner');
  const standardRate = savedAgreement.rates.find((rate) => rate.label === 'Matter standard');
  const clientId = testClient.id;

  const logPartner = await api(`/api/clients/${clientId}/billing`, {
    json: {
      kind: 'time',
      date: '2025-06-10',
      hours: 1,
      minutes: 30,
      description: 'Prepared the bail application',
      matterId: testMatter.id,
      hourlyAgreementId: agreementId,
      hourlyRateId: partnerRate.id,
    },
  });
  report('Part I logs 1 hour 30 minutes against the matter', logPartner.status === 201, `HTTP ${logPartner.status} ${logPartner.data.error ?? ''}`);
  const partnerEntry = await db.timeEntry.findUnique({ where: { id: logPartner.data.entry?.id } });
  await check('time entry stores matter, exact minutes, agreement, rate and rate × time', async () => {
    assert.ok(partnerEntry);
    assert.equal(partnerEntry.matterId, testMatter.id);
    assert.equal(partnerEntry.hours, 1.5);
    assert.equal(partnerEntry.minutes, 90);
    assert.equal(partnerEntry.hourlyAgreementId, agreementId);
    assert.equal(partnerEntry.hourlyRateId, partnerRate.id);
    assert.equal(partnerEntry.rateAtEntry, 12000);
    assert.equal(partnerEntry.rateAtEntry * partnerEntry.hours, 18000);
  });

  const logStandard = await api(`/api/clients/${clientId}/billing`, {
    json: {
      kind: 'time',
      date: '2024-06-10',
      hours: 2,
      description: 'Attended the registry',
      matterId: testMatter.id,
      hourlyAgreementId: agreementId,
    },
  });
  report('Part I logs a second entry and picks the rate of the day', logStandard.status === 201, `HTTP ${logStandard.status} ${logStandard.data.error ?? ''}`);
  const standardEntry = await db.timeEntry.findUnique({ where: { id: logStandard.data.entry?.id } });
  await check('effective-dated rate selection uses the matter-wide rate for 2024', async () => {
    assert.ok(standardEntry);
    assert.equal(standardEntry.hourlyRateId, standardRate.id);
    assert.equal(standardEntry.rateAtEntry, 8000);
    assert.equal(standardEntry.rateAtEntry * standardEntry.hours, 16000);
  });

  const beforeAgreement = await api(`/api/clients/${clientId}/billing`, {
    json: {
      kind: 'time',
      date: '2023-06-10',
      hours: 1,
      matterId: testMatter.id,
      hourlyAgreementId: agreementId,
    },
  });
  report('Part I refuses a day the agreement does not cover', beforeAgreement.status === 400, `HTTP ${beforeAgreement.status}`);

  const partTwoHours = await api(`/api/clients/${seedCriminal.clientId}/billing`, {
    json: { kind: 'time', date: '2025-06-10', hours: 1, matterId: seedCriminal.id },
  });
  report('hours against a Part II Schedule 5 matter are refused', partTwoHours.status === 400, `HTTP ${partTwoHours.status}`);

  const billingView = await api(`/api/clients/${clientId}/billing`);
  await check('billing ledger exposes the agreement, rate and rate × time', async () => {
    assert.equal(billingView.status, 200);
    const entry = billingView.data.entries?.find((row) => row.id === partnerEntry.id);
    assert.ok(entry, 'partner entry missing from ledger');
    assert.equal(entry.minutes, 90);
    assert.equal(entry.matter.reference, testMatterReference);
    assert.equal(entry.hourlyAgreement.agreementReference, 'S5/ACC/001');
    assert.equal(entry.hourlyRate.label, 'Partner');
    const matter = billingView.data.matters?.find((row) => row.id === testMatter.id);
    assert.ok(matter?.hourlyAgreements?.some((row) => row.id === agreementId));
  });

  // ── 4. Invoice freezing and double-billing guards ────────────────────────
  const invoice = await api(`/api/clients/${clientId}/invoices`, {
    json: { from: '2025-06-01', to: '2025-06-30', matterId: testMatter.id },
  });
  report('matter invoice issues for the frozen period', invoice.status === 201, `HTTP ${invoice.status} ${invoice.data.error ?? ''}`);
  if (invoice.data.invoice?.id) createdInvoiceIds.push(invoice.data.invoice.id);
  const frozen = await db.timeEntry.findUnique({ where: { id: partnerEntry.id } });
  await check('invoice freezes the attributed hours', async () => {
    assert.ok(frozen?.invoiceId);
    assert.equal(invoice.data.invoice.totalFees, 18000);
  });
  const editFrozen = await api(`/api/clients/${clientId}/billing`, {
    method: 'PUT',
    json: { kind: 'time', id: partnerEntry.id, hours: 2 },
  });
  report('invoiced hours cannot be edited', editFrozen.status === 409, `HTTP ${editFrozen.status}`);
  const deleteFrozen = await api(`/api/clients/${clientId}/billing?kind=time&id=${partnerEntry.id}`, { method: 'DELETE' });
  report('invoiced hours cannot be deleted', deleteFrozen.status === 409, `HTTP ${deleteFrozen.status}`);
  const emptyInvoice = await api(`/api/clients/${clientId}/invoices`, {
    json: { from: '2025-06-01', to: '2025-06-30', matterId: testMatter.id },
  });
  report('the same hours cannot be invoiced twice', emptyInvoice.status === 400, `HTTP ${emptyInvoice.status}`);

  // A leftover attendance/mention ARO draft cannot be approved on Part I.
  const attendanceEvent = await db.calendarEvent.create({
    data: {
      title: `Part I attendance guard ${stamp}`,
      date: new Date('2025-06-11T12:00:00.000Z'),
      clientId,
      createdBy: owner.me.name ?? 'Acceptance test',
      kind: 'ACTUAL',
      eventType: 'COURT_HEARING',
      status: 'COMPLETED',
      completionProposedBy: owner.me.name ?? 'Acceptance test',
      completionProposedAt: new Date(),
      completionConfirmedBy: owner.me.name ?? 'Acceptance test',
      completionConfirmedAt: new Date(),
    },
  });
  createdEventIds.push(attendanceEvent.id);
  const attendanceDraft = await db.draftCharge.create({
    data: {
      calendarEventId: attendanceEvent.id,
      matterId: testMatter.id,
      clientId,
      expenseType: 'OTHER',
      amount: 5000,
      calculatedAmount: 5000,
      source: 'ARO_CALENDAR',
      status: 'PENDING',
      note: 'Leftover Part II attendance proposal',
      createdBy: owner.me.name ?? 'Acceptance test',
    },
  });
  createdDraftIds.push(attendanceDraft.id);
  const approveAttendance = await api('/api/billing/draft-charges', {
    method: 'PATCH',
    json: { id: attendanceDraft.id, action: 'APPROVE' },
  });
  report('Part I refuses a leftover ARO attendance draft', approveAttendance.status === 409, `HTTP ${approveAttendance.status}`);

  // A filing disbursement is not hourly work and must still be recoverable.
  const filingEvent = await db.calendarEvent.create({
    data: {
      title: `Part I filing disbursement ${stamp}`,
      date: new Date('2025-06-12T12:00:00.000Z'),
      clientId,
      createdBy: owner.me.name ?? 'Acceptance test',
      kind: 'ACTUAL',
      eventType: 'FILING',
      status: 'COMPLETED',
      completionProposedBy: owner.me.name ?? 'Acceptance test',
      completionProposedAt: new Date(),
      completionConfirmedBy: owner.me.name ?? 'Acceptance test',
      completionConfirmedAt: new Date(),
    },
  });
  createdEventIds.push(filingEvent.id);
  const filingDraft = await db.draftCharge.create({
    data: {
      calendarEventId: filingEvent.id,
      matterId: testMatter.id,
      clientId,
      expenseType: 'COURT_FILING',
      amount: 2500,
      calculatedAmount: 2500,
      source: 'ARO_CALENDAR',
      status: 'PENDING',
      note: 'Court filing fee (not hourly work)',
      createdBy: owner.me.name ?? 'Acceptance test',
    },
  });
  createdDraftIds.push(filingDraft.id);
  const approveFiling = await api('/api/billing/draft-charges', {
    method: 'PATCH',
    json: { id: filingDraft.id, action: 'APPROVE' },
  });
  report('Part I still allows a court filing disbursement', approveFiling.status === 200, `HTTP ${approveFiling.status} ${approveFiling.data.error ?? ''}`);

  // The Part II calculator line cannot also be sent to Billing on Part I.
  await api(`/api/matters/${testMatter.id}/fees`, {
    method: 'PATCH',
    json: {
      transactionType: 'CRIMINAL',
      schedule: 'Schedule 5',
      courtName: 'Milimani Law Courts',
      side: 'DEFENDANT',
      billingBasis: 'SCHEDULE_5_PART_I',
      defended: true,
      partIiWorksheet: { ...partTwoWorksheet, instructionFee: 50000 },
    },
  });
  const partOneEstimate = await api(`/api/matters/${testMatter.id}/fees`, {
    method: 'POST',
    json: { action: 'GENERATE_ESTIMATE' },
  });
  const instructionLine = (partOneEstimate.data.lines ?? []).find((line) => line.kind === 'INSTRUCTION');
  report('Part I keeps a comparison estimate for audit', Boolean(instructionLine), `HTTP ${partOneEstimate.status}`);
  const sendProfessional = await api(`/api/matters/${testMatter.id}/fees/lines/${instructionLine?.id}/draft`, { method: 'POST' });
  report('Part I refuses to send a professional Part II line to Billing', sendProfessional.status === 409, `HTTP ${sendProfessional.status}`);

  // ── 5. Repeatable, non-destructive backfill ──────────────────────────────
  const profileBefore = await db.matterFeeProfile.findUnique({ where: { matterId: seedCriminal.id } });
  await db.matterFeeProfile.delete({ where: { matterId: testMatter.id } });
  const backfillEnv = { ...process.env, DATABASE_URL: process.env.DATABASE_URL };
  const dry = execSync('npx tsx scripts/backfill-matter-fee-profiles.mts --dry-run', {
    cwd: process.cwd(),
    env: backfillEnv,
    encoding: 'utf8',
  });
  await check('backfill dry-run reports the missing profile without writing it', async () => {
    assert.match(dry, /1 missing/);
    assert.match(dry, new RegExp(`would create: ${testMatterReference}`));
    assert.match(dry, /nothing was written/);
    assert.equal((await profilesFor(testMatter.id)).length, 0);
  });
  const liveOne = execSync('npx tsx scripts/backfill-matter-fee-profiles.mts', {
    cwd: process.cwd(),
    env: backfillEnv,
    encoding: 'utf8',
  });
  await check('first live backfill creates exactly one profile', async () => {
    assert.match(liveOne, /created 1/);
    assert.equal((await profilesFor(testMatter.id)).length, 1);
  });
  const liveTwo = execSync('npx tsx scripts/backfill-matter-fee-profiles.mts', {
    cwd: process.cwd(),
    env: backfillEnv,
    encoding: 'utf8',
  });
  await check('second live backfill is a no-op', async () => {
    assert.match(liveTwo, /created 0/);
    assert.equal((await profilesFor(testMatter.id)).length, 1);
  });
  await check('backfill never alters an existing profile', async () => {
    const profileAfter = await db.matterFeeProfile.findUnique({ where: { matterId: seedCriminal.id } });
    assert.equal(profileAfter.schedule, profileBefore.schedule);
    assert.equal(profileAfter.transactionType, profileBefore.transactionType);
    assert.equal(profileAfter.billingBasis, profileBefore.billingBasis);
    assert.equal(profileAfter.partIiWorksheet, profileBefore.partIiWorksheet);
  });
} finally {
  // Restore CRIM-001 to exactly what the seed created.
  if (seedBefore) {
    try {
      await api(`/api/matters/${seedCriminal.id}/fees`, {
        method: 'PATCH',
        json: {
          transactionType: seedBefore.transactionType,
          schedule: seedBefore.schedule,
          courtName: 'Milimani Law Courts',
          side: 'DEFENDANT',
          billingBasis: seedBefore.billingBasis,
          defended: true,
          partIiWorksheet: seedBefore.partIiWorksheet ? JSON.parse(seedBefore.partIiWorksheet) : null,
          electionInWriting: seedBefore.electionInWriting,
          electionReference: seedBefore.electionReference,
          notes: seedBefore.notes,
          assumptions: seedBefore.assumptions,
        },
      });
    } catch {
      // best effort on a throwaway database
    }
  }

  // Best-effort cleanup so the throwaway database is easy to inspect after a run.
  try {
    if (testClient) {
      await db.invoice.deleteMany({ where: { clientId: testClient.id } });
      await db.timeEntry.deleteMany({ where: { clientId: testClient.id } });
      await db.clientExpense.deleteMany({ where: { clientId: testClient.id } });
      await db.draftCharge.deleteMany({ where: { clientId: testClient.id } });
      await db.calendarEvent.deleteMany({ where: { id: { in: createdEventIds } } });
      if (testMatter) {
        await db.matterHourlyRate.deleteMany({ where: { agreement: { matterId: testMatter.id } } });
        await db.matterHourlyAgreement.deleteMany({ where: { matterId: testMatter.id } });
        await db.matterCostLine.deleteMany({ where: { matterId: testMatter.id } });
        await db.matterFeeProfile.deleteMany({ where: { matterId: testMatter.id } });
        await db.matter.delete({ where: { id: testMatter.id } });
      }
      await db.client.delete({ where: { id: testClient.id } });
    }
    if (intakeClient) {
      const matter = intakeClient.matters[0];
      const grants = await db.resourceGrant.findMany({ where: { folder: { matterId: matter.id } }, select: { id: true } });
      await db.resourceGrant.deleteMany({ where: { id: { in: grants.map((row) => row.id) } } });
      await db.document.deleteMany({ where: { matterId: matter.id } });
      await db.folder.deleteMany({ where: { matterId: matter.id } });
      await db.matterFeeProfile.deleteMany({ where: { matterId: matter.id } });
      await db.matter.delete({ where: { id: matter.id } });
      await db.user.deleteMany({ where: { email: intakeEmail } });
      await db.client.delete({ where: { id: intakeClient.id } });
    }
    await db.auditEntry.deleteMany({ where: { targetTitle: { contains: String(stamp) } } });
    await db.notification.deleteMany({ where: { message: { contains: String(stamp) } } });
  } catch (error) {
    console.warn('cleanup warning:', error instanceof Error ? error.message : String(error));
  }
  await db.$disconnect();
}

console.log(failures === 0 ? 'RESULT: ALL CHECKS PASSED' : `RESULT: ${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
