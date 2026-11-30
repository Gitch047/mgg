// Version 6.41 smoke test — court-link checks, event types and advisory hints.
// Run with `npm run dev` already running: node scripts/smoke-v641-court-links.mjs
//
// The three buttons on a stale-link prompt are deliberately different:
//   Check link        -> record checker + time, never edit the directory URL
//   Link checked today-> same check action, driven from the directory dialog
//   Keep this link    -> audit-only; changes nothing
// Refresh-from-directory changes only the one calendar date, never the source.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';

const base = 'http://localhost:3000';
const db = new PrismaClient();
const stamp = Date.now();
const courtName = `V6.41 smoke court ${stamp}`;
const clientName = `V6.41 court-link client ${stamp}`;
const eventTitle = `V6.41 smoke mention ${stamp}`;
const curatedUrl = `https://zoom.us/j/v641-${stamp}`;
const oneOffUrl = `https://meet.google.com/v641-${stamp}`;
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

const editor = await db.user.create({
  data: { name: `V6.41 Link Editor ${stamp}`, email: `v641-link-editor-${stamp}@mgg.co.ke`, role: 3, isClient: false },
});
const guest = await db.user.create({
  data: { name: `V6.41 Link Guest ${stamp}`, email: `v641-link-guest-${stamp}@example.com`, role: 1, isClient: true },
});
const editorClient = { me: editor };
const guestClient = { me: guest };

const court = await db.court.create({ data: { name: courtName, location: 'Nairobi' } });
const link = await db.courtHearingLink.create({
  data: {
    courtId: court.id,
    officialName: 'Hon. Smoke Magistrate',
    platform: 'Zoom',
    url: curatedUrl,
    updatedBy: 'Smoke setup',
  },
});
const client = await db.client.create({ data: { name: clientName } });
const date = new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10);

const created = await api(owner, '/api/calendar-events', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    title: eventTitle,
    date,
    clientId: client.id,
    kind: 'ACTUAL',
    eventType: 'FILING',
    courtId: court.id,
    hearingLinkId: link.id,
    assignedToId: owner.me?.id,
  }),
});
const eventId = created.data.event?.id ?? null;
report(
  'date is created from the curated court link',
  created.res.ok && created.data.event?.meetingUrl === curatedUrl && created.data.event?.eventType === 'FILING',
  created.data.error ?? `${created.data.event?.eventType ?? 'none'} · ${created.data.event?.meetingUrl ?? 'no link'}`
);

const filtered = await api(owner, `/api/calendar-events?view=all&eventType=FILING`);
report(
  'event type filters the master calendar',
  filtered.res.ok && (filtered.data.events ?? []).some((event) => event.id === eventId && event.eventType === 'FILING'),
  `${(filtered.data.events ?? []).length} filing dates`
);

const eventTypesSource = readFileSync(resolve('src/lib/event-types.ts'), 'utf8');
const calendarSource = readFileSync(resolve('src/components/mmg/calendar-view.tsx'), 'utf8');
report(
  'usual-material hints stay advisory',
  eventTypesSource.includes('Usual material for this date') && eventTypesSource.includes('This is a prompt, not a requirement.'),
  'source wording checked'
);
report('calendar UI shows the advisory hint', calendarSource.includes('usualMaterialHint('), 'calendar-view.tsx checked');

// 1. Check link: staff can record today's check; the URL is untouched.
const checked = await api(editorClient, '/api/court-directory/links/check', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ id: link.id }),
});
const checkedRow = await db.courtHearingLink.findUnique({ where: { id: link.id } });
report(
  'staff can record a link check today',
  checked.res.ok && checkedRow?.lastCheckedBy === editor.name && Boolean(checkedRow?.lastCheckedAt),
  `${checkedRow?.lastCheckedBy ?? 'none'} · ${checkedRow?.lastCheckedAt?.toISOString() ?? 'none'}`
);
report('checking a link does not edit the directory URL', checkedRow?.url === curatedUrl, checkedRow?.url ?? 'none');

const checkAudit = await db.auditEntry.findFirst({
  where: { action: 'COURT_DIRECTORY_LINK_CHECKED', targetTitle: { contains: courtName } },
});
report('link check is audited with checker and time', Boolean(checkAudit?.detail?.includes('Link checked today')), String(checkAudit?.detail ?? 'none'));

const guestCheck = await api(guestClient, '/api/court-directory/links/check', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ id: link.id }),
});
report('outside brief guest cannot check a court link', guestCheck.res.status === 403, `HTTP ${guestCheck.res.status}`);

// 2. Keep this link: audit-only, nothing changes on the event or directory.
const kept = await api(owner, `/api/calendar-events/${eventId}/keep-link`, { method: 'POST' });
const keptAudit = await db.auditEntry.findFirst({ where: { action: 'COURT_LINK_KEPT', targetTitle: eventTitle } });
const keptEvent = eventId ? await db.calendarEvent.findUnique({ where: { id: eventId } }) : null;
report('keep-this-link records the decision', kept.res.ok && Boolean(keptAudit), kept.data.error ?? String(Boolean(keptAudit)));
report(
  'keep-this-link changes neither event nor directory',
  keptEvent?.meetingUrl === curatedUrl && (await db.courtHearingLink.findUnique({ where: { id: link.id } }))?.url === curatedUrl,
  keptEvent?.meetingUrl ?? 'none'
);

// 3. Refresh from the directory updates only this date.
const oneOff = await api(owner, `/api/calendar-events/${eventId}`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ meetingUrl: oneOffUrl }),
});
const oneOffEvent = eventId ? await db.calendarEvent.findUnique({ where: { id: eventId } }) : null;
report(
  'a pasted one-event link is marked edited',
  oneOff.res.ok && oneOffEvent?.meetingUrl === oneOffUrl && oneOffEvent?.meetingUrlEdited === true,
  oneOff.data.error ?? `${oneOffEvent?.meetingUrl ?? 'none'} · edited ${oneOffEvent?.meetingUrlEdited}`
);

const refreshed = await api(owner, `/api/calendar-events/${eventId}`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ refreshMeetingUrl: true }),
});
const refreshedEvent = eventId ? await db.calendarEvent.findUnique({ where: { id: eventId } }) : null;
report(
  'check link refreshes only this event',
  refreshed.res.ok && refreshedEvent?.meetingUrl === curatedUrl && refreshedEvent?.meetingUrlEdited === false,
  refreshed.data.error ?? `${refreshedEvent?.meetingUrl ?? 'none'} · edited ${refreshedEvent?.meetingUrlEdited}`
);
report(
  'event refresh never rewrites the curated directory',
  (await db.courtHearingLink.findUnique({ where: { id: link.id } }))?.url === curatedUrl,
  curatedUrl
);

// Cleanup.
if (eventId) await db.calendarEvent.deleteMany({ where: { id: eventId } });
await db.client.delete({ where: { id: client.id } });
await db.court.delete({ where: { id: court.id } });
await db.user.deleteMany({ where: { id: { in: [editor.id, guest.id] } } });
await db.auditEntry.deleteMany({ where: { targetTitle: { contains: String(stamp) } } });
await db.notification.deleteMany({ where: { message: { contains: String(stamp) } } });

console.log(failures === 0 ? 'RESULT: ALL CHECKS PASSED' : `RESULT: ${failures} CHECK(S) FAILED`);
await db.$disconnect();
process.exit(failures === 0 ? 0 : 1);
