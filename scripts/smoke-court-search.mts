// Court Directory search smoke test.
// Run with: npx tsx scripts/smoke-court-search.ts (needs the server running).
// It checks the same matching helper used by the picker, plus the rule that a
// meeting link pasted on one date never rewrites the saved directory link.
import { PrismaClient } from '@prisma/client';
import { findCourtLinks } from '../src/lib/court-directory-search';
import type { CourtDirectoryRow } from '../src/lib/mmg-types';

const base = 'http://localhost:3000';
const db = new PrismaClient();
const stamp = Date.now();
const courtName = `Smoke Milimani ${stamp}`;
const officialA = `Hon. Smoke A ${stamp}`;
const officialB = `Hon. Smoke B ${stamp}`;
const directoryUrl = `https://zoom.us/j/${stamp}`;
const pastedUrl = `https://meet.google.com/smoke-${stamp}`;
interface ApiData {
  error?: string;
  csrfToken?: string;
  court?: { id: string };
  courts?: CourtDirectoryRow[];
  clients?: { id: string }[];
  event?: {
    id?: string;
    meetingUrl?: string | null;
    meetingUrlEdited?: boolean;
    hearingLink?: { url?: string };
  };
}
let failures = 0;

function report(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

function dateKeyPlus(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const jar = new Set<string>();
const absorb = (res: Response) => {
  for (const cookie of res.headers.getSetCookie?.() ?? []) jar.add(cookie.split(';')[0]);
};
const cookie = () => [...jar].join('; ');

const csrfRes = await fetch(`${base}/api/auth/csrf`);
absorb(csrfRes);
const { csrfToken } = (await csrfRes.json()) as ApiData;
const signInRes = await fetch(`${base}/api/auth/callback/credentials`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookie() },
  body: new URLSearchParams({ csrfToken: csrfToken ?? '', email: 'gicharu.k@mgg.co.ke', password: 'mgg1234' }),
  redirect: 'manual',
});
absorb(signInRes);
const meRes = await fetch(`${base}/api/auth/me`, { headers: { cookie: cookie() } });
const me = ((await meRes.json()) as { user?: { id: string } }).user ?? null;
report('owner signs in', Boolean(me), me?.id ?? 'none');

const api = (path: string, options: RequestInit = {}) =>
  fetch(`${base}${path}`, {
    ...options,
    headers: {
      cookie: cookie(),
      'x-mmg-user': me?.id ?? '',
      ...(options.headers ?? {}),
    },
  }).then(async (res) => ({ res, data: (await res.json().catch(() => ({}))) as ApiData }));

const createdCourt = await api('/api/court-directory', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ name: courtName, location: 'Nairobi' }),
});
const courtId = createdCourt.data.court?.id as string | undefined;
report('a court with a Nairobi location is saved', createdCourt.res.ok && Boolean(courtId), createdCourt.data.error ?? courtId ?? 'none');

for (const officialName of [officialA, officialB]) {
  const saved = await api('/api/court-directory/links', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ courtId, officialName, platform: 'Zoom', url: directoryUrl, lastCheckedAt: '2026-11-25' }),
  });
  report(`saved link for ${officialName}`, saved.res.ok, saved.data.error ?? '');
}

const directory = ((await api('/api/court-directory')).data.courts ?? []) as CourtDirectoryRow[];
const court = directory.find((row) => row.id === courtId);
report('the directory sends courts with their officials and locations', Boolean(court && court.location === 'Nairobi' && court.links.length === 2), court?.name ?? 'none');

if (court) {
  const officialsFromName = findCourtLinks(directory, 'Milimani').filter((match) => match.court.id === court.id);
  report('typing the court name suggests its officials', officialsFromName.length === 2, `${officialsFromName.length} officials`);

  const officialsFromLocation = findCourtLinks(directory, 'Nairobi').filter((match) => match.court.id === court.id);
  report('typing the court location suggests its officials', officialsFromLocation.length === 2, `${officialsFromLocation.length} officials`);

  const byOfficial = findCourtLinks(directory, officialA);
  report('typing a magistrate name finds that saved link', byOfficial.length === 1 && byOfficial[0].link.officialName === officialA, `${byOfficial.length} links`);

  const grouped = findCourtLinks(directory, 'Milimani').every((match) => match.court.id === court.id || !match.court.name.includes('Milimani'));
  report('results stay grouped under their court', grouped);

  const nothing = findCourtLinks(directory, `no-such-official-${stamp}`);
  report('an unknown name gives no suggestion', nothing.length === 0, `${nothing.length} links`);

  const linkA = court.links.find((row) => row.officialName === officialA);
  if (linkA) {
    const boot = (await api('/api/bootstrap')).data;
    const clientId = boot.clients?.[0]?.id;
    const event = await api('/api/calendar-events', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: `Court search smoke ${stamp}`,
        date: dateKeyPlus(12),
        clientId,
        courtId,
        hearingLinkId: linkA.id,
        meetingUrl: pastedUrl,
        meetingUrlEdited: true,
      }),
    });
    const savedEvent = event.data.event as { id?: string; meetingUrl?: string | null; meetingUrlEdited?: boolean; hearingLink?: { url?: string } } | undefined;
    report('a date can keep a manually pasted link', event.res.ok && savedEvent?.meetingUrl === pastedUrl && savedEvent?.meetingUrlEdited === true, event.data.error ?? String(savedEvent?.meetingUrl));
    report('the pasted link did not replace the saved directory link', savedEvent?.hearingLink?.url === directoryUrl, String(savedEvent?.hearingLink?.url));

    if (savedEvent?.id) await db.calendarEvent.deleteMany({ where: { id: savedEvent.id } });
  } else {
    report('a date can keep a manually pasted link', false, 'Saved official link not found');
    report('the pasted link did not replace the saved directory link', false, 'Saved official link not found');
  }
} else {
  for (const name of ['court name', 'court location', 'official name', 'grouping', 'unknown name', 'manual paste', 'directory unchanged']) {
    report(name, false, 'Court not loaded');
  }
}

if (courtId) await db.court.deleteMany({ where: { id: courtId } });
await db.auditEntry.deleteMany({ where: { targetTitle: { contains: String(stamp) } } });
await db.notification.deleteMany({ where: { message: { contains: String(stamp) } } });

console.log(failures === 0 ? 'RESULT: ALL CHECKS PASSED' : `RESULT: ${failures} FAILED`);
await db.$disconnect();
process.exit(failures === 0 ? 0 : 1);
