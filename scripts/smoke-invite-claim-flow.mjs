import { PrismaClient } from '@prisma/client';

const base = 'http://localhost:3000';
const db = new PrismaClient();
const email = `brief.smoke.${Date.now()}@example.com`;
const password = 'InviteSmoke2026';
let failures = 0;

function report(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

function makeJar() {
  const jar = new Set();
  return {
    absorb(res) {
      for (const c of res.headers.getSetCookie?.() ?? []) jar.add(c.split(';')[0]);
    },
    cookie() {
      return [...jar].join('; ');
    },
  };
}

async function signIn(session, userEmail, userPassword) {
  const csrfRes = await fetch(`${base}/api/auth/csrf`);
  session.absorb(csrfRes);
  const { csrfToken } = await csrfRes.json();
  const res = await fetch(`${base}/api/auth/callback/credentials`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: session.cookie() },
    body: new URLSearchParams({ csrfToken, email: userEmail, password: userPassword }),
    redirect: 'manual',
  });
  session.absorb(res);
  return !res.headers.get('location')?.includes('error');
}

const owner = makeJar();
report('owner sign-in', await signIn(owner, 'gicharu.k@mgg.co.ke', 'mgg1234'));

const meRes = await fetch(`${base}/api/auth/me`, { headers: { cookie: owner.cookie() } });
const me = await meRes.json();
const bootRes = await fetch(`${base}/api/bootstrap`, {
  headers: { cookie: owner.cookie(), 'x-mmg-user': me.id },
});
const boot = await bootRes.json();
const doc = boot.clients?.flatMap((c) => c.matters.flatMap((m) => m.documents)).find((d) => !d.isConfidential);
report('found a document to invite to', Boolean(doc), doc?.title ?? 'none');

const expiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const inviteRes = await fetch(`${base}/api/invites`, {
  method: 'POST',
  headers: { cookie: owner.cookie(), 'content-type': 'application/json' },
  body: JSON.stringify({
    email,
    resourceType: 'DOCUMENT',
    resourceId: doc.id,
    permission: 'VIEW',
    expiresAt: expiry,
    message: 'Smoke test invitation',
  }),
});
const inviteData = await inviteRes.json();
report('invite created with link', inviteRes.ok && typeof inviteData.invitePath === 'string', inviteData.error ?? inviteData.invitePath);
const token = inviteData.invitePath?.split('invite=')[1];
report('invite token present', Boolean(token));

const detailsRes = await fetch(`${base}/api/invites/accept?token=${encodeURIComponent(token ?? '')}`);
const details = await detailsRes.json();
report(
  'public invite details',
  detailsRes.ok && details.invite?.email === email && details.invite?.needsSetup === true,
  details.error ?? details.invite?.resourceLabel
);

const acceptRes = await fetch(`${base}/api/invites/accept`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ token, name: 'Smoke Brief Holder', password }),
});
const accepted = await acceptRes.json();
report('guest set password on existing account', acceptRes.ok && accepted.email === email, accepted.error ?? '');

const replayRes = await fetch(`${base}/api/invites/accept`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ token, name: 'Again', password }),
});
report('claim link is one-use', replayRes.status === 409, `HTTP ${replayRes.status}`);

const detailsAfterRes = await fetch(`${base}/api/invites/accept?token=${encodeURIComponent(token ?? '')}`);
const detailsAfter = await detailsAfterRes.json();
report('link now points to sign-in', detailsAfterRes.ok && detailsAfter.invite?.accepted === true && detailsAfter.invite?.needsSetup === false);

const guest = makeJar();
report('guest sign-in', await signIn(guest, email, password));
const guestMeRes = await fetch(`${base}/api/auth/me`, { headers: { cookie: guest.cookie() } });
const guestMe = await guestMeRes.json();
const guestBootRes = await fetch(`${base}/api/bootstrap`, {
  headers: { cookie: guest.cookie(), 'x-mmg-user': guestMe.id },
});
const guestBoot = await guestBootRes.json();
report(
  'guest bootstrap names the invitation',
  Array.isArray(guestBoot.guestInvitations) && guestBoot.guestInvitations.length === 1,
  guestBoot.guestInvitations?.[0]?.resourceLabel ?? 'none'
);
report(
  'guest can see the invited document',
  guestBoot.clients?.some((c) => c.matters.some((m) => m.documents.some((d) => d.id === doc.id))) === true
);

await db.auditEntry.deleteMany({ where: { detail: { contains: email } } });
await db.user.deleteMany({ where: { email } });

console.log(failures === 0 ? 'RESULT: ALL CHECKS PASSED' : `RESULT: ${failures} FAILED`);
await db.$disconnect();
process.exit(failures === 0 ? 0 : 1);
