import { PrismaClient } from '@prisma/client';

const base = 'http://localhost:3000';
const db = new PrismaClient();
const stamp = Date.now();
const title = `Prep field smoke ${stamp}`;
const manualTitle = `${title} — manual prep`;
let failures = 0;

function report(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

function dateKeyPlus(days) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function signIn() {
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
    body: new URLSearchParams({ csrfToken, email: 'gicharu.k@mgg.co.ke', password: 'mgg1234' }),
    redirect: 'manual',
  });
  absorb(signInRes);
  const meRes = await fetch(`${base}/api/auth/me`, { headers: { cookie: cookie() } });
  const me = (await meRes.json().catch(() => ({}))).user ?? null;
  return { cookie: cookie(), me };
}

const owner = await signIn();
report('owner signs in', Boolean(owner.me), owner.me?.email ?? 'none');

const api = (path, options = {}) =>
  fetch(`${base}${path}`, {
    ...options,
    headers: {
      cookie: owner.cookie,
      'x-mmg-user': owner.me?.id ?? '',
      ...(options.headers ?? {}),
    },
  }).then(async (res) => ({ res, data: await res.json().catch(() => ({})) }));

const boot = (await api('/api/bootstrap')).data;
const clientId = boot.clients?.[0]?.id;
report('a client exists for the date', Boolean(clientId), clientId ?? 'none');

const created = await api('/api/calendar-events', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ title, date: dateKeyPlus(14), clientId, kind: 'ACTUAL', leadDays: 1 }),
});
const eventId = created.data.event?.id;
const autoPrep = created.data.prepEvent;
report('automatic prep is created', created.res.ok && Boolean(eventId && autoPrep), created.data.error ?? eventId ?? 'none');
report('the API exposes the lead time as its own field', autoPrep?.prepLeadDays === 1, String(autoPrep?.prepLeadDays));
report('prep notes no longer hold a hidden tag', !String(autoPrep?.notes ?? '').includes('AUTO_PREP'), JSON.stringify(autoPrep?.notes ?? null));

const autoRow = eventId
  ? await db.calendarEvent.findFirst({ where: { parentEventId: eventId, prepLeadDays: 1 } })
  : null;
report('the database stores prepLeadDays', Boolean(autoRow?.prepLeadDays === 1 && !autoRow.notes), `prepLeadDays ${autoRow?.prepLeadDays ?? 'none'}`);

const manual = await api('/api/calendar-events', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    title: manualTitle,
    date: dateKeyPlus(16),
    clientId,
    kind: 'PREP',
    parentEventId: eventId,
    notes: 'Manual note kept clean',
  }),
});
const manualId = manual.data.event?.id;
report('manual prep is created', manual.res.ok && Boolean(manualId), manual.data.error ?? manualId ?? 'none');
report('manual prep has no lead time', manual.data.event?.prepLeadDays === null, String(manual.data.event?.prepLeadDays));
report('manual notes stay exactly as typed', manual.data.event?.notes === 'Manual note kept clean', JSON.stringify(manual.data.event?.notes ?? null));

const moved = await api(`/api/calendar-events/${eventId}`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ date: dateKeyPlus(21) }),
});
const autoAfter = autoRow ? await db.calendarEvent.findUnique({ where: { id: autoRow.id } }) : null;
const manualAfter = manualId ? await db.calendarEvent.findUnique({ where: { id: manualId } }) : null;
report('the actual date moves', moved.res.ok, moved.data.error ?? '');
report('automatic prep moves with it', Boolean(autoAfter && autoRow && autoAfter.date.getTime() !== autoRow.date.getTime()), `${autoRow?.date.toISOString().slice(0, 10)} → ${autoAfter?.date.toISOString().slice(0, 10)}`);
report('manual prep stays where the user put it', Boolean(manualAfter && manual.data.event && manualAfter.date.toISOString().slice(0, 10) === manual.data.event.date.slice(0, 10)), manualAfter?.date.toISOString().slice(0, 10) ?? 'none');

const readBack = (await api('/api/calendar-events?view=all')).data.events?.find((event) => event.id === eventId);
const autoInApi = readBack?.prepEvents?.find((prep) => prep.id === autoRow?.id);
const manualInApi = readBack?.prepEvents?.find((prep) => prep.id === manualId);
report('calendar read keeps both lead-time states', autoInApi?.prepLeadDays === 1 && manualInApi?.prepLeadDays === null, `${autoInApi?.prepLeadDays}/${manualInApi?.prepLeadDays}`);

const ids = [eventId, autoRow?.id, manualId].filter(Boolean);
if (ids.length > 0) await db.calendarEvent.deleteMany({ where: { id: { in: ids } } });
await db.auditEntry.deleteMany({ where: { targetTitle: { contains: title } } });
await db.notification.deleteMany({ where: { message: { contains: title } } });

console.log(failures === 0 ? 'RESULT: ALL CHECKS PASSED' : `RESULT: ${failures} FAILED`);
await db.$disconnect();
process.exit(failures === 0 ? 0 : 1);
