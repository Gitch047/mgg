// Version 6.41 smoke test — legal hold, Secure Bin and yearly Idd/Eid checks.
// Run with `npm run dev` already running: node scripts/smoke-v641-compliance.mjs
//
// It checks the compliance boundaries that matter in court: only Owner/Admin
// can hold or permanently delete, a hold blocks both purge doors but never hides
// the record from audit, the Secure Bin really waits 60 days, and Idd/Eid dates
// are entered by hand from a Gazette or moon-sighting report.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';

const base = 'http://localhost:3000';
const db = new PrismaClient();
const stamp = Date.now();
const clientName = `V6.41 hold smoke client ${stamp}`;
const batchLabel = `V6.41 smoke secure batch ${stamp}`;
const holdReason = `Smoke legal hold ${stamp}`;
const liftReason = `Smoke hold lifted ${stamp}`;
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

function api(client, path, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  if (client.cookie) headers.cookie = client.cookie;
  if (client.me?.id) headers['x-mmg-user'] = client.me.id;
  return fetch(`${base}${path}`, { ...options, headers }).then(async (res) => ({
    res,
    data: await res.json().catch(() => ({})),
  }));
}

const owner = await signIn('gicharu.k@mgg.co.ke');
report('owner signs in', Boolean(owner.me), owner.me?.email ?? 'none');

const manager = await db.user.create({
  data: { name: `V6.41 Hold Manager ${stamp}`, email: `v641-hold-manager-${stamp}@mgg.co.ke`, role: 4, isClient: false },
});
const editor = await db.user.create({
  data: { name: `V6.41 Hold Editor ${stamp}`, email: `v641-hold-editor-${stamp}@mgg.co.ke`, role: 3, isClient: false },
});
const admin = await db.user.create({
  data: { name: `V6.41 Hold Admin ${stamp}`, email: `v641-hold-admin-${stamp}@mgg.co.ke`, role: 6, isClient: false },
});
const managerClient = { me: manager };
const editorClient = { me: editor };
const adminClient = { me: admin };

const client = await db.client.create({ data: { name: clientName } });

// 1. A legal hold is a compliance restriction, not a seventh role.
const editorHold = await api(editorClient, '/api/legal-hold', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ targetType: 'CLIENT', targetId: client.id, reason: holdReason }),
});
report('editor cannot place a legal hold', editorHold.res.status === 403, `HTTP ${editorHold.res.status}`);

const managerHold = await api(managerClient, '/api/legal-hold', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ targetType: 'CLIENT', targetId: client.id, reason: holdReason }),
});
report('manager cannot place a legal hold', managerHold.res.status === 403, `HTTP ${managerHold.res.status}`);

const missingReason = await api(owner, '/api/legal-hold', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ targetType: 'CLIENT', targetId: client.id }),
});
report('legal hold needs a mandatory reason', missingReason.res.status === 400, `HTTP ${missingReason.res.status}`);

const applied = await api(owner, '/api/legal-hold', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ targetType: 'CLIENT', targetId: client.id, reason: holdReason }),
});
const heldClient = await db.client.findUnique({ where: { id: client.id } });
report('owner places an audited legal hold', applied.res.ok && heldClient?.legalHold === true, applied.data.error ?? String(heldClient?.legalHold));

const duplicate = await api(owner, '/api/legal-hold', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ targetType: 'CLIENT', targetId: client.id, reason: holdReason }),
});
report('the same record cannot be held twice', duplicate.res.status === 409, `HTTP ${duplicate.res.status}`);

const managerRead = await api(managerClient, '/api/legal-hold');
report('manager cannot use the hold register', managerRead.res.status === 403, `HTTP ${managerRead.res.status}`);
const ownerRead = await api(owner, '/api/legal-hold');
report(
  'owner can see the hold register',
  ownerRead.res.ok && (ownerRead.data.holds ?? []).some((hold) => hold.targetId === client.id && hold.active),
  `${(ownerRead.data.holds ?? []).length} holds`
);

const applyAudit = await db.auditEntry.findFirst({ where: { action: 'LEGAL_HOLD_APPLIED', targetTitle: clientName } });
report('placing a hold is audited with the reason', Boolean(applyAudit?.detail?.includes(holdReason)), String(applyAudit?.detail ?? 'none').slice(0, 120));

const lifted = await api(adminClient, '/api/legal-hold', {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ holdId: applied.data.hold?.id, reason: liftReason }),
});
const unheldClient = await db.client.findUnique({ where: { id: client.id } });
report('admin can lift a hold with a reason', lifted.res.ok && unheldClient?.legalHold === false, lifted.data.error ?? String(unheldClient?.legalHold));
const liftAudit = await db.auditEntry.findFirst({ where: { action: 'LEGAL_HOLD_LIFTED', targetTitle: clientName } });
report('lifting a hold is audited', Boolean(liftAudit?.detail?.includes(liftReason)), String(liftAudit?.detail ?? 'none').slice(0, 120));

// 2. The Secure Bin is Owner/Admin-only and its 60-day wait is enforced.
const batch = await db.recycleBatch.create({
  data: {
    kind: 'DOCUMENT',
    label: batchLabel,
    context: 'V6.41 compliance smoke',
    deletedByName: owner.me?.name ?? 'Smoke owner',
    deletedById: owner.me?.id ?? null,
    deletedAt: new Date(),
    docCount: 1,
  },
});

const managerPurge = await api(managerClient, '/api/recycle-bin/purge', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ batchId: batch.id }),
});
report('manager cannot permanently delete', managerPurge.res.status === 403, `HTTP ${managerPurge.res.status}`);

const toSecure = await api(owner, '/api/recycle-bin/purge', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ batchId: batch.id }),
});
const secureBatch = await db.recycleBatch.findUnique({ where: { id: batch.id } });
report(
  'final delete first moves the batch to the Secure Bin',
  toSecure.res.ok && secureBatch?.secure === true && Boolean(secureBatch?.scheduledPurgeAt),
  toSecure.data.error ?? String(secureBatch?.secure)
);

const restore = await api(owner, '/api/recycle-bin/restore', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ batchId: batch.id }),
});
report('Secure Bin has no Restore door', restore.res.status === 403, `HTTP ${restore.res.status}`);

const earlyPurge = await api(owner, '/api/recycle-bin/purge', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ batchId: batch.id }),
});
report(
  'owner cannot shortcut the 60-day wait',
  earlyPurge.res.status === 409 && earlyPurge.data.reason === 'SECURE_RETENTION',
  `HTTP ${earlyPurge.res.status} · ${earlyPurge.data.reason ?? 'none'}`
);

const managerBin = await api(managerClient, '/api/recycle-bin');
report(
  'manager does not see the Secure Bin section',
  managerBin.res.ok && !(managerBin.data.batches ?? []).some((row) => row.id === batch.id),
  `${(managerBin.data.batches ?? []).length} ordinary batches`
);
const ownerBin = await api(owner, '/api/recycle-bin');
const ownerRow = (ownerBin.data.batches ?? []).find((row) => row.id === batch.id);
report(
  'owner sees the Secure Bin with a live countdown',
  Boolean(ownerRow?.secure) && (ownerRow?.daysLeft ?? 0) > 0 && ownerRow?.retentionDays === 60,
  `${ownerRow?.daysLeft ?? 'none'} days left`
);
const binSource = readFileSync(resolve('src/components/mmg/recycle-bin-view.tsx'), 'utf8');
report(
  'UI disables permanent delete while the wait is live',
  binSource.includes('batch.secure && batch.daysLeft > 0') && binSource.includes('Legal hold'),
  'recycle-bin-view.tsx checked'
);

// 3. A late hold still blocks a due purge, and the block is audited.
const batchHold = await api(owner, '/api/legal-hold', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ targetType: 'RECYCLE_BATCH', targetId: batch.id, batchId: batch.id, reason: holdReason }),
});
const heldBatch = await db.recycleBatch.findUnique({ where: { id: batch.id } });
report(
  'a hold can be placed on a batch already in the bin',
  batchHold.res.ok && heldBatch?.legalHold === true,
  batchHold.data.error ?? String(heldBatch?.legalHold)
);

await db.recycleBatch.update({ where: { id: batch.id }, data: { scheduledPurgeAt: new Date(Date.now() - 1000) } });
const heldPurge = await api(owner, '/api/recycle-bin/purge', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ batchId: batch.id }),
});
const blockAudit = await db.auditEntry.findFirst({ where: { action: 'PURGE_BLOCKED_LEGAL_HOLD', targetTitle: batchLabel } });
report(
  'legal hold blocks a due purge',
  heldPurge.res.status === 409 && heldPurge.data.reason === 'LEGAL_HOLD',
  `HTTP ${heldPurge.res.status} · ${heldPurge.data.reason ?? 'none'}`
);
report('the blocked purge is audited, not hidden', Boolean(blockAudit), String(blockAudit?.detail ?? 'none').slice(0, 100));
report('batch survives the blocked purge', Boolean(await db.recycleBatch.findUnique({ where: { id: batch.id } })), 'batch still present');

const batchLift = await api(owner, '/api/legal-hold', {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ holdId: batchHold.data.hold?.id, reason: liftReason }),
});
report('lifting the batch hold is accepted', batchLift.res.ok, batchLift.data.error ?? 'none');

const duePurge = await api(owner, '/api/recycle-bin/purge', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ batchId: batch.id }),
});
const purgedAudit = await db.auditEntry.findFirst({ where: { action: 'PURGED_SECURE_BATCH', targetTitle: batchLabel } });
report('after lift, a due batch is purged', duePurge.res.ok && !(await db.recycleBatch.findUnique({ where: { id: batch.id } })), duePurge.data.error ?? 'gone');
report('the purge is audited', Boolean(purgedAudit), String(purgedAudit?.detail ?? 'none').slice(0, 100));

// 4. Yearly Idd/Eid dates are manual, cited and manager-maintained.
const year = 2098;
const editorHoliday = await api(editorClient, '/api/holiday-confirmations', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ year, confirmedAt: '2098-03-29', source: 'GAZETTE' }),
});
report('editor cannot confirm a yearly date', editorHoliday.res.status === 403, `HTTP ${editorHoliday.res.status}`);

const holiday = await api(managerClient, '/api/holiday-confirmations', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ year, confirmedAt: '2098-03-29', source: 'GAZETTE', note: 'Smoke Gazette notice' }),
});
report(
  'manager records a Gazette date by hand',
  holiday.res.ok && holiday.data.confirmation?.source === 'GAZETTE',
  holiday.data.error ?? String(holiday.data.confirmation?.confirmedAt)
);

const badSource = await api(managerClient, '/api/holiday-confirmations', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ year: 2099, confirmedAt: '2099-03-18', source: 'CALCULATED' }),
});
report('no calculated or scraped date source is accepted', badSource.res.status === 400, `HTTP ${badSource.res.status}`);

const holidayAudit = await db.auditEntry.findFirst({ where: { action: 'HOLIDAY_DATE_CONFIRMED', targetTitle: `${year} Idd/Eid date` } });
report('yearly confirmation is audited', Boolean(holidayAudit?.detail?.includes('GAZETTE')), String(holidayAudit?.detail ?? 'none'));

const holidayList = await api(owner, '/api/holiday-confirmations');
report(
  'staff can see which years are checked',
  holidayList.res.ok && (holidayList.data.confirmations ?? []).some((row) => row.year === year),
  `${(holidayList.data.confirmations ?? []).length} years`
);
const holidaySource = readFileSync(resolve('src/components/mmg/holiday-confirmation-view.tsx'), 'utf8');
report(
  'UI warns until the current year is checked',
  holidaySource.includes('Needs yearly check') && holidaySource.includes('moon-sighting'),
  'holiday-confirmation-view.tsx checked'
);

// Cleanup.
await db.holidayConfirmation.deleteMany({ where: { year: { in: [year, 2099] } } });
await db.recycleBatch.deleteMany({ where: { id: batch.id } });
await db.legalHold.deleteMany({ where: { targetId: { in: [client.id, batch.id] } } });
await db.client.delete({ where: { id: client.id } });
await db.user.deleteMany({ where: { id: { in: [manager.id, editor.id, admin.id] } } });
await db.auditEntry.deleteMany({ where: { OR: [{ targetTitle: { contains: String(stamp) } }, { targetTitle: `${year} Idd/Eid date` }] } });
await db.notification.deleteMany({ where: { message: { contains: String(stamp) } } });

console.log(failures === 0 ? 'RESULT: ALL CHECKS PASSED' : `RESULT: ${failures} CHECK(S) FAILED`);
await db.$disconnect();
process.exit(failures === 0 ? 0 : 1);
