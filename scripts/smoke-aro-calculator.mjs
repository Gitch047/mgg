// ARO fee calculator smoke test.
// Run with: node scripts/smoke-aro-calculator.mjs (needs `npm run dev` running).
//
// It checks the MGG-owned ARO path from a matter's opening details to one
// posted client charge. The calculator never posts by itself: a cost line goes
// to the existing billing gate, a manager/owner decides, and only then is ONE
// ClientExpense written. It also checks the "no matter access, no calculator
// data" rule and that an outside brief user cannot edit fees.
import { PrismaClient } from '@prisma/client';

const base = 'http://localhost:3000';
const db = new PrismaClient();
const stamp = Date.now();
const clientName = `ARO smoke client ${stamp}`;
const matterName = `ARO smoke matter ${stamp}`;
const matterReference = `ARO-SMOKE-${stamp}`;
const ruleSetName = `ARO smoke rules ${stamp}`;
const editorEmail = `aro-editor-${stamp}@mgg.co.ke`;
const guestEmail = `aro-guest-${stamp}@example.com`;
let failures = 0;

function report(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

async function signIn(email) {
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
    body: new URLSearchParams({ csrfToken, email, password: 'mgg1234' }),
    redirect: 'manual',
  });
  absorb(signInRes);
  const meRes = await fetch(`${base}/api/auth/me`, { headers: { cookie: cookie() } });
  const me = (await meRes.json().catch(() => ({}))).user ?? null;
  return { cookie: cookie(), me };
}

const owner = await signIn('gicharu.k@mgg.co.ke');

// In the dev server x-mmg-user is the test identity door; the cookie above is
// used for the real owner seat. No cookie is sent for the two test accounts.
function api(client, path, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  if (client.cookie) headers.cookie = client.cookie;
  if (client.me?.id) headers['x-mmg-user'] = client.me.id;
  return fetch(`${base}${path}`, { ...options, headers }).then(async (res) => ({
    res,
    data: await res.json().catch(() => ({})),
  }));
}

report('owner signs in', Boolean(owner.me), owner.me?.email ?? 'none');

const client = await db.client.create({ data: { name: clientName } });
const matter = await db.matter.create({
  data: { name: matterName, reference: matterReference, clientId: client.id },
});
const editor = await db.user.create({
  data: { name: 'ARO Smoke Editor', email: editorEmail, role: 3, isClient: false },
});
const guest = await db.user.create({
  data: { name: 'ARO Smoke Guest', email: guestEmail, role: 1, isClient: true },
});
const editorClient = { me: { id: editor.id, role: editor.role } };
const guestClient = { me: { id: guest.id, role: guest.role } };
const ownerApi = (path, options = {}) => api(owner, path, options);
const editorApi = (path, options = {}) => api(editorClient, path, options);
const guestApi = (path, options = {}) => api(guestClient, path, options);

const ruleSet = await db.aroRuleSet.create({
  data: {
    name: ruleSetName,
    version: `smoke-${stamp}`,
    source: 'Smoke test only — not a legal quotation',
    verified: false,
    active: false,
    approvedBy: owner.me?.name ?? 'Smoke',
    rules: {
      create: [
        {
          code: 'SMOKE-INSTR',
          label: 'Smoke instruction fee',
          category: 'INSTRUCTION',
          transactionType: 'GENERAL',
          basis: 'FIXED',
          fixedAmount: 1000,
          schedule: 'Schedule 6',
          paragraph: 'Smoke instruction',
        },
        {
          code: 'SMOKE-ATTEND',
          label: 'Smoke attendance',
          category: 'ATTENDANCE',
          transactionType: 'GENERAL',
          basis: 'QUANTITY',
          fixedAmount: 500,
          unit: 'attendance',
        },
        {
          code: 'SMOKE-FILING',
          label: 'Smoke filing fee',
          category: 'FILING',
          transactionType: 'GENERAL',
          basis: 'FIXED',
          fixedAmount: 250,
          schedule: 'Court fees',
          paragraph: 'Smoke filing',
        },
        {
          code: 'SMOKE-VAT',
          label: 'Smoke VAT',
          category: 'VAT',
          transactionType: 'GENERAL',
          basis: 'PROFESSIONAL_SUBTOTAL',
          ratePercent: 16,
        },
      ],
    },
  },
  include: { rules: true },
});

// 1. Matter access is the first door, before any figure is returned.
const deniedRead = await editorApi(`/api/matters/${matter.id}/fees`);
report('no matter access blocks calculator data', deniedRead.res.status === 403, `HTTP ${deniedRead.res.status}`);
const deniedWrite = await editorApi(`/api/matters/${matter.id}/fees`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ transactionType: 'GENERAL' }),
});
report('no matter access blocks fee edits', deniedWrite.res.status === 403, `HTTP ${deniedWrite.res.status}`);

// 2. Rule tables are controlled legal-reference data, not an open form.
const deniedRules = await editorApi('/api/aro/rules', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ kind: 'RULE_SET', name: `Nope ${stamp}`, version: 'nope' }),
});
report('editors cannot create ARO rule versions', deniedRules.res.status === 403, `HTTP ${deniedRules.res.status}`);

// 3. Outside brief invitations and shares reject EDIT_FEES before creating
//    anything, and a guest account cannot use it even if a row is forced in.
const deniedInvite = await ownerApi('/api/invites', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    email: `aro-invite-${stamp}@example.com`,
    resourceType: 'MATTER',
    resourceId: matter.id,
    permission: 'EDIT_FEES',
  }),
});
report('outside invite cannot offer EDIT_FEES', deniedInvite.res.status === 400, deniedInvite.data.error ?? `HTTP ${deniedInvite.res.status}`);
const orphanGuest = await db.user.findUnique({ where: { email: `aro-invite-${stamp}@example.com` } });
report('rejected fee invite creates no account', !orphanGuest, orphanGuest?.email ?? 'none');

const deniedShare = await ownerApi('/api/grants', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ userId: guest.id, matterId: matter.id, permission: 'EDIT_FEES' }),
});
report('guest cannot be granted EDIT_FEES', deniedShare.res.status === 400, deniedShare.data.error ?? `HTTP ${deniedShare.res.status}`);

await db.resourceGrant.create({
  data: { userId: guest.id, matterId: matter.id, permission: 'EDIT_FEES', grantedBy: owner.me?.name ?? 'Smoke' },
});
const forcedGuestEdit = await guestApi(`/api/matters/${matter.id}/fees`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ transactionType: 'GENERAL' }),
});
report('forced guest EDIT_FEES grant still cannot edit', forcedGuestEdit.res.status === 403, `HTTP ${forcedGuestEdit.res.status}`);
await db.resourceGrant.deleteMany({ where: { userId: guest.id, matterId: matter.id } });

// 4. The owner saves the opening matter facts and asks for a provisional
//    estimate. The starter rule set is deliberately unverified.
const savedProfile = await ownerApi(`/api/matters/${matter.id}/fees`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    ruleSetId: ruleSet.id,
    schedule: 'Schedule 6',
    transactionType: 'GENERAL',
    courtLevel: 'HIGH_COURT',
    side: 'PLAINTIFF',
    subjectValue: 1000000,
    expectedAttendances: 2,
    expectedMentions: 0,
    expectedHearings: 0,
    vatApplicable: true,
    assumptions: 'Smoke test figures only',
  }),
});
report('opening matter details produce a fee profile', savedProfile.res.ok && Boolean(savedProfile.data.profile), savedProfile.data.error ?? 'none');

const estimated = await ownerApi(`/api/matters/${matter.id}/fees`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ action: 'GENERATE_ESTIMATE' }),
});
const generatedLines = estimated.data.lines ?? [];
const totals = estimated.data.totals ?? {};
report('provisional estimate is generated from opening details', estimated.res.ok && generatedLines.length === 4, `${generatedLines.length} lines`);
report('totals include fees, filing and VAT', totals.professional === 2000 && totals.disbursements === 250 && totals.vat === 320 && totals.total === 2570, JSON.stringify(totals));
report('unverified rule set warns before quoting', (estimated.data.warnings ?? []).some((warning) => String(warning).includes('not marked verified')), String((estimated.data.warnings ?? [])[0] ?? 'no warning'));
report('generated line keeps its ARO citation', generatedLines.some((line) => String(line.citation).includes('Schedule 6 · Smoke instruction')), String(generatedLines.find((line) => line.label === 'Smoke instruction fee')?.citation ?? 'none'));

// 5. A VIEW grant opens the numbers but not the edit doors.
const viewGrant = await ownerApi('/api/grants', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ userId: editor.id, matterId: matter.id, permission: 'VIEW' }),
});
report('view grant is created for the internal editor', viewGrant.res.ok, viewGrant.data.error ?? 'none');

const viewRead = await editorApi(`/api/matters/${matter.id}/fees`);
report('matter access allows an editor to read the estimate', viewRead.res.ok && viewRead.data.canEdit === false, `HTTP ${viewRead.res.status} · canEdit ${viewRead.data.canEdit}`);
const viewEdit = await editorApi(`/api/matters/${matter.id}/fees/lines/${generatedLines[0].id}`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ amount: 1500, reason: 'No fee grant yet' }),
});
report('view-only editor cannot change a figure', viewEdit.res.status === 403, `HTTP ${viewEdit.res.status}`);

// 6. EDIT_FEES is a matter-team permission for internal accounts, not a new
//    role. The same editor becomes a fee editor through the live grant.
const grantRow = await db.resourceGrant.findFirst({ where: { userId: editor.id, matterId: matter.id } });
if (grantRow) await db.resourceGrant.update({ where: { id: grantRow.id }, data: { permission: 'EDIT_FEES' } });
const editRead = await editorApi(`/api/matters/${matter.id}/fees`);
report('EDIT_FEES grant exposes edit rights on this matter', editRead.res.ok && editRead.data.canEdit === true, `HTTP ${editRead.res.status} · canEdit ${editRead.data.canEdit}`);

const instructionLine = generatedLines.find((line) => line.label === 'Smoke instruction fee');
const adjusted = await editorApi(`/api/matters/${matter.id}/fees/lines/${instructionLine.id}`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ amount: 1500, reason: 'Client agreed a fixed figure' }),
});
const adjustedLine = adjusted.data.line ?? {};
report('a human can edit a calculated figure', adjusted.res.ok && adjustedLine.amount === 1500, adjusted.data.error ?? String(adjustedLine.amount));
report('the original calculated figure is kept', adjustedLine.calculatedAmount === 1000 && adjustedLine.humanAdjusted === true, `${adjustedLine.calculatedAmount} → ${adjustedLine.amount}`);
report('who, when and why are stored with the edit', adjustedLine.adjustedBy === editor.name && Boolean(adjustedLine.adjustedAt) && adjustedLine.adjustmentReason === 'Client agreed a fixed figure', `${adjustedLine.adjustedBy ?? 'none'} · ${String(adjustedLine.adjustedAt ?? 'none')} · ${adjustedLine.adjustmentReason ?? 'none'}`);

const noReason = await editorApi(`/api/matters/${matter.id}/fees/lines/${instructionLine.id}`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ amount: 1700 }),
});
report('a changed figure needs a reason', noReason.res.status === 400, `HTTP ${noReason.res.status}`);

// A later rule run must not silently overwrite the human figure.
const regenerated = await ownerApi(`/api/matters/${matter.id}/fees`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ action: 'GENERATE_ESTIMATE' }),
});
const keptLine = (regenerated.data.lines ?? []).find((line) => line.id === instructionLine.id);
const instructionRows = await db.matterCostLine.findMany({
  where: { matterId: matter.id, ruleId: instructionLine.ruleId },
});
report('regenerating does not overwrite or duplicate a human edit', Boolean(keptLine && keptLine.amount === 1500 && keptLine.humanAdjusted === true && instructionRows.length === 1), `${instructionRows.length} row(s), amount ${keptLine?.amount ?? 'none'}`);

// 7. Calculator figures go into the EXISTING approval gate. A draft is not a
//    charge, and a fee editor is not a billing approver.
const expensesBeforeDraft = await db.clientExpense.count({ where: { clientId: client.id } });
const draftResult = await editorApi(`/api/matters/${matter.id}/fees/lines/${instructionLine.id}/draft`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({}),
});
const draft = draftResult.data.draft ?? {};
const expensesAfterDraft = await db.clientExpense.count({ where: { clientId: client.id } });
report('a cost line creates a pending draft only', draftResult.res.ok && draft.status === 'PENDING' && draft.source === 'ARO_CALCULATOR', `${draft.status ?? 'none'} · ${draft.source ?? 'none'}`);
report('generating a draft posts no client charge', expensesAfterDraft === expensesBeforeDraft, `${expensesBeforeDraft} → ${expensesAfterDraft}`);

const deniedApproval = await editorApi('/api/billing/draft-charges', {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ id: draft.id, action: 'APPROVE' }),
});
report('fee editor cannot approve their own draft', deniedApproval.res.status === 403, `HTTP ${deniedApproval.res.status}`);

const approved = await ownerApi('/api/billing/draft-charges', {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ id: draft.id, action: 'APPROVE', receiptAmount: 1400, note: 'Receipt checked' }),
});
report('owner approves through the billing gate', approved.res.ok && approved.data.charge?.status === 'APPROVED', approved.data.error ?? String(approved.data.charge?.status ?? 'none'));
report('receipt overrides the proposed amount', approved.data.charge?.amount === 1400 && approved.data.charge?.receiptAmount === 1400, `${approved.data.charge?.amount ?? 'none'}`);

const posted = await db.clientExpense.findMany({ where: { clientId: client.id } });
report('approval posts exactly one client expense', posted.length === 1 && posted[0]?.amount === 1400, `${posted.length} row(s) at ${posted[0]?.amount ?? 'none'}`);
report('the posted line names the rule citation', String(posted[0]?.description ?? '').includes('Schedule 6 · Smoke instruction'), posted[0]?.description ?? 'none');

const approvedLine = await db.matterCostLine.findUnique({ where: { id: instructionLine.id } });
report('approval is mirrored to the matter cost line', approvedLine?.status === 'APPROVED' && approvedLine?.amount === 1400, `${approvedLine?.status ?? 'none'} · ${approvedLine?.amount ?? 'none'}`);

const secondApproval = await ownerApi('/api/billing/draft-charges', {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ id: draft.id, action: 'APPROVE' }),
});
const expensesAfterRetry = await db.clientExpense.count({ where: { clientId: client.id } });
report('approval cannot post twice', secondApproval.res.status === 409 && expensesAfterRetry === 1, `HTTP ${secondApproval.res.status} · ${expensesAfterRetry} row(s)`);

// Keep the smoke data out of the live drive. Audit and notification rows are
// snapshot rows, so they are removed by their smoke stamp.
await db.draftCharge.deleteMany({ where: { matterId: matter.id } });
await db.matterCostLine.deleteMany({ where: { matterId: matter.id } });
await db.matterFeeProfile.deleteMany({ where: { matterId: matter.id } });
await db.resourceGrant.deleteMany({ where: { matterId: matter.id } });
await db.matter.delete({ where: { id: matter.id } });
await db.aroRuleSet.delete({ where: { id: ruleSet.id } });
await db.client.delete({ where: { id: client.id } });
await db.user.deleteMany({ where: { id: { in: [editor.id, guest.id] } } });
await db.auditEntry.deleteMany({ where: { targetTitle: { contains: String(stamp) } } });
await db.notification.deleteMany({ where: { message: { contains: String(stamp) } } });

console.log(failures === 0 ? 'RESULT: ALL CHECKS PASSED' : `RESULT: ${failures} FAILED`);
await db.$disconnect();
process.exit(failures === 0 ? 0 : 1);
