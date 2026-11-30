// scripts/test-security-hardening.mjs — v6.36 production-hardening regression.
// Usage: node scripts/test-security-hardening.mjs http://localhost:3000
//
// Proves the fixes from the v6.36 security pass over HTTP, with real sessions:
//   - cross-site mutating /api calls are refused by the central CSRF boundary;
//   - guests no longer receive the audit feed in bootstrap;
//   - a no-op role change never returns a password hash;
//   - a file whose name and declared MIME disagree is refused at upload;
//   - HSTS and Permissions-Policy leave the server on every response.

const base = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '');
let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

function makeJar() {
  const jar = new Set();
  return {
    absorb: (res) => {
      for (const cookie of res.headers.getSetCookie?.() ?? []) jar.add(cookie.split(';')[0]);
    },
    header: () => [...jar].join('; '),
    hasSession: () => [...jar].some((c) => c.includes('session-token')),
  };
}

async function signIn(email, password) {
  const jar = makeJar();
  const csrfRes = await fetch(`${base}/api/auth/csrf`);
  jar.absorb(csrfRes);
  const { csrfToken } = await csrfRes.json();
  const res = await fetch(`${base}/api/auth/callback/credentials`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: jar.header() },
    body: new URLSearchParams({ csrfToken: csrfToken ?? '', email, password }),
    redirect: 'manual',
  });
  jar.absorb(res);
  return jar;
}

async function main() {
  // 1. CSRF boundary — a cross-site POST must be stopped before any route work.
  const crossSite = await fetch(`${base}/api/documents`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: 'https://attacker.example',
      'sec-fetch-site': 'cross-site',
    },
    body: '{}',
  });
  check('cross-site mutating request refused', crossSite.status === 403, `HTTP ${crossSite.status}`);

  const sameOrigin = await fetch(`${base}/api/documents`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: new URL(base).origin },
    body: '{}',
  });
  check('same-origin request passes the proxy boundary', sameOrigin.status === 401, `HTTP ${sameOrigin.status}`);

  // 2. Guests no longer receive the management audit feed.
  const guest = await signIn('nova.ondari@mgg.co.ke', 'mgg1234');
  const guestBoot = await (await fetch(`${base}/api/bootstrap`, { headers: { cookie: guest.header() } })).json();
  check('guest bootstrap carries no audit rows', Array.isArray(guestBoot.audit) && guestBoot.audit.length === 0, `${guestBoot.audit?.length ?? 'missing'} row(s)`);

  // 3. A no-op role change must not leak the target's scrypt hash.
  const manager = await signIn('david.karanja@mgg.co.ke', 'mgg1234');
  const boot = await (await fetch(`${base}/api/bootstrap`, { headers: { cookie: manager.header() } })).json();
  const editor = (boot.users ?? []).find((u) => u.email === 'catherine.muthoni@mgg.co.ke');
  if (!editor) throw new Error('Seeded editor not found; run the seed suite first.');
  const rolePatch = await fetch(`${base}/api/users/${editor.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', cookie: manager.header() },
    body: JSON.stringify({ role: editor.role }),
  });
  const roleBody = await rolePatch.json().catch(() => ({}));
  check(
    'no-op role change hides the password hash',
    rolePatch.status === 200 && !('passwordHash' in (roleBody.user ?? {})),
    `HTTP ${rolePatch.status}`
  );

  // 4. Name/MIME confusion is refused by the real upload route.
  const editorSession = await signIn('catherine.muthoni@mgg.co.ke', 'mgg1234');
  const boot2 = await (await fetch(`${base}/api/bootstrap`, { headers: { cookie: editorSession.header() } })).json();
  const matter = (boot2.clients ?? []).flatMap((c) => c.matters ?? [])[0];
  if (!matter) throw new Error('No matter found for the upload probe.');

  const forged = new FormData();
  forged.append(
    'file',
    new Blob(['<script>alert(1)</script>'], { type: 'text/html' }),
    'brief.pdf'
  );
  forged.append('matterId', matter.id);
  const upload = await fetch(`${base}/api/drive/upload`, {
    method: 'POST',
    headers: { cookie: editorSession.header() },
    body: forged,
  });
  check('forged PDF upload refused (415)', upload.status === 415, `HTTP ${upload.status}`);

  // 5. Response headers from the server itself.
  const home = await fetch(`${base}/`);
  const hsts = home.headers.get('strict-transport-security') ?? '';
  const permissions = home.headers.get('permissions-policy') ?? '';
  check('HSTS header present', hsts.includes('max-age='), hsts || 'missing');
  check('Permissions-Policy header present', permissions.includes('camera='), permissions || 'missing');
}

main()
  .then(() => {
    console.log(failures === 0 ? 'RESULT: ALL SECURITY HARDENING CHECKS PASSED' : `RESULT: ${failures} FAILED`);
    process.exit(failures === 0 ? 0 : 1);
  })
  .catch((err) => {
    console.error(`RESULT: probe error — ${err.message}`);
    process.exit(1);
  });
