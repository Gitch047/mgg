import { PrismaClient } from '@prisma/client';

const base = 'http://localhost:3000';
const db = new PrismaClient();
const stamp = Date.now();
const title = `Deletion smoke date ${stamp}`;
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
  return fetch(`${base}${path}`, {
    ...options,
    headers: {
      cookie: client.cookie,
      'x-mmg-user': client.me?.id ?? '',
      ...(options.headers ?? {}),
    },
  }).then(async (res) => ({ res, data: await res.json().catch(() => ({})) }));
}

const owner = await signIn('gicharu.k@mgg.co.ke');
const editor = await signIn('catherine.muthoni@mgg.co.ke');
report('owner and editor sign in', Boolean(owner.me && editor.me), `${owner.me?.role}/${editor.me?.role}`);

// Version 6.40 — an editor is matter-scoped. Give this test editor an explicit
// client share so the deletion flow still runs as Catherine, not as the owner.
const ownerBoot = (await api(owner, '/api/bootstrap')).data;
const sharedClientId = ownerBoot.clients?.[0]?.id;
const grantResult = sharedClientId
  ? await api(owner, '/api/grants', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        userId: editor.me?.id,
        clientId: sharedClientId,
        resourceType: 'CLIENT',
        permission: 'VIEW',
      }),
    })
  : null;
const editorGrantId = grantResult?.data?.grant?.id ?? null;
report('editor is shared a client for the date', grantResult?.res.ok ?? false, grantResult?.data?.error ?? editorGrantId ?? 'none');

const boot = (await api(editor, '/api/bootstrap')).data;
const clientId = boot.clients?.[0]?.id;
report('a matter client exists for the date', Boolean(clientId), clientId ?? 'none');

const date = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
const created = await api(editor, '/api/calendar-events', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ title, date, clientId, kind: 'ACTUAL' }),
});
const eventId = created.data.event?.id;
report('editor creates a date', created.res.ok && Boolean(eventId), created.data.error ?? eventId ?? 'none');

async function deleteAsEditor() {
  return api(editor, `/api/calendar-events/${eventId}`, { method: 'DELETE' });
}

const first = await deleteAsEditor();
const firstBatchId = first.data.batchId;
report('delete moves the date to the bin', first.res.ok && Boolean(firstBatchId), first.data.error ?? firstBatchId ?? 'none');

let row = eventId ? await db.calendarEvent.findUnique({ where: { id: eventId } }) : null;
report('date is soft-deleted with a batch', Boolean(row?.deletedAt && row.batchId === firstBatchId), `deletedAt ${row?.deletedAt?.toISOString() ?? 'none'}`);

const afterDelete = (await api(editor, '/api/calendar-events?view=all')).data.events ?? [];
report('binned date leaves the calendar', !afterDelete.some((event) => event.id === eventId));

const editorBin = (await api(editor, '/api/recycle-bin')).data.batches ?? [];
const ownerBin = (await api(owner, '/api/recycle-bin')).data.batches ?? [];
report('deleting user sees their binned date', editorBin.some((batch) => batch.id === firstBatchId && batch.kind === 'CALENDAR_EVENT'));
report('owner sees the same binned date', ownerBin.some((batch) => batch.id === firstBatchId));

const approvals = (await api(owner, '/api/content-deletion-requests')).data.pending ?? [];
const review = approvals.find((request) => request.batchId === firstBatchId && request.targetType === 'CALENDAR_EVENT');
report('owner gets a review item', Boolean(review), review?.id ?? 'none');

const editorBells = (await api(editor, '/api/notifications')).data.notifications ?? [];
const ownerBells = (await api(owner, '/api/notifications')).data.notifications ?? [];
report(
  'delete raises a bell for the deleting user and the owner',
  editorBells.some((n) => n.type === 'CALENDAR_DELETE_REVIEW_REQUESTED') &&
    ownerBells.some((n) => n.type === 'CALENDAR_DELETE_REVIEW_REQUESTED')
);

const editorFinal = await api(editor, '/api/recycle-bin/purge', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ batchId: firstBatchId }),
});
report('editor cannot permanently delete', editorFinal.res.status === 403, `HTTP ${editorFinal.res.status}`);

const restored = review
  ? await api(owner, `/api/content-deletion-requests/${review.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'reject' }),
    })
  : null;
row = eventId ? await db.calendarEvent.findUnique({ where: { id: eventId } }) : null;
report('owner can restore the date', Boolean(restored?.res.ok && row && !row.deletedAt), restored?.data.error ?? String(row?.deletedAt ?? 'gone'));

const restoredAudit = eventId
  ? await db.auditEntry.findFirst({ where: { targetTitle: title, action: 'CALENDAR_DELETE_RESTORE_APPROVED' } })
  : null;
report('restore is audited', Boolean(restoredAudit));

const second = await deleteAsEditor();
const secondBatchId = second.data.batchId;
report('date can be deleted again', second.res.ok && Boolean(secondBatchId), second.data.error ?? secondBatchId ?? 'none');

const secondApprovals = (await api(owner, '/api/content-deletion-requests')).data.pending ?? [];
const secondReview = secondApprovals.find((request) => request.batchId === secondBatchId && request.targetType === 'CALENDAR_EVENT');
report('second delete creates a new review item', Boolean(secondReview), secondReview?.id ?? 'none');

if (eventId) await db.calendarEvent.update({ where: { id: eventId }, data: { legalHold: true } });
const heldDecision = secondReview
  ? await api(owner, `/api/content-deletion-requests/${secondReview.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'approve' }),
    })
  : null;
report('legal hold blocks final deletion', heldDecision?.res.status === 409 && heldDecision.data.reason === 'LEGAL_HOLD', `HTTP ${heldDecision?.res.status}`);
// Lifting the hold clears both the date and the bin batch the hold marked.
if (eventId && secondBatchId) {
  await db.calendarEvent.update({ where: { id: eventId }, data: { legalHold: false } });
  await db.recycleBatch.update({ where: { id: secondBatchId }, data: { legalHold: false } });
}

const approved = secondReview
  ? await api(owner, `/api/content-deletion-requests/${secondReview.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'approve' }),
    })
  : null;
const secureBatch = secondBatchId ? await db.recycleBatch.findUnique({ where: { id: secondBatchId } }) : null;
report('owner final delete moves the date to the Secure Bin', Boolean(approved?.res.ok && secureBatch?.secure), approved?.data.error ?? String(secureBatch?.secure));

const editorBinAfter = (await api(editor, '/api/recycle-bin')).data.batches ?? [];
report("deleting user's bin syncs after the decision", !editorBinAfter.some((batch) => batch.id === secondBatchId));

const resolvedBells = (await api(editor, '/api/notifications')).data.notifications ?? [];
report('deleting user is told the decision', resolvedBells.some((n) => n.type === 'CALENDAR_DELETE_RESOLVED'));

if (secondBatchId) {
  await db.recycleBatch.update({ where: { id: secondBatchId }, data: { scheduledPurgeAt: new Date(Date.now() - 1000) } });
}
const purged = secondBatchId
  ? await api(owner, '/api/recycle-bin/purge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ batchId: secondBatchId }),
    })
  : null;
const gone = eventId ? await db.calendarEvent.findUnique({ where: { id: eventId } }) : null;
report('secure purge removes the date row', Boolean(purged?.res.ok && !gone), purged?.data.error ?? String(Boolean(gone)));

if (eventId) {
  await db.calendarEvent.deleteMany({ where: { id: eventId } });
  await db.contentDeletionRequest.deleteMany({ where: { targetTitle: title } });
  await db.recycleBatch.deleteMany({ where: { label: title } });
  await db.notification.deleteMany({ where: { message: { contains: title } } });
  await db.auditEntry.deleteMany({ where: { targetTitle: title } });
}

if (editorGrantId) await api(owner, `/api/grants/${editorGrantId}`, { method: 'DELETE' });

console.log(failures === 0 ? 'RESULT: ALL CHECKS PASSED' : `RESULT: ${failures} FAILED`);
await db.$disconnect();
process.exit(failures === 0 ? 0 : 1);
