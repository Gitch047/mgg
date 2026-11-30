// Smoke test — the full auth battery through HTTP, V6.2 style.
// Exercises: csrf, credentials door (right + wrong password; owner, guest and
// editor — the quick door was removed in Version 6.14), register +
// auto-signin, sign-out, session persistence, bootstrap gating.
const BASE = process.env.BASE || 'http://127.0.0.1:3000';

let passed = 0;
let failed = 0;

function check(name, ok, detail = '') {
  if (ok) {
    passed++;
    console.log(`PASS  ${name}`);
  } else {
    failed++;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function jarOf(res) {
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]);
}

async function signInVia(provider, body) {
  const csrfRes = await fetch(`${BASE}/api/auth/csrf`);
  const { csrfToken } = await csrfRes.json();
  const jar = jarOf(csrfRes);
  const res = await fetch(`${BASE}/api/auth/callback/${provider}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'X-Auth-Return-Redirect': '1',
      cookie: jar.join('; '),
    },
    body: new URLSearchParams({ ...body, csrfToken, callbackUrl: `${BASE}/`, json: 'true' }).toString(),
  });
  const all = [...jar, ...jarOf(res)];
  const me = await fetch(`${BASE}/api/auth/me`, { headers: { cookie: all.join('; ') } });
  const meBody = me.status === 200 ? await me.json() : null;
  return { status: res.status, meStatus: me.status, user: meBody?.user ?? null, cookies: all };
}

async function main() {
  // 0. App root loads.
  const root = await fetch(BASE);
  check('app root serves the login page', root.status === 200);

  // 1. Wrong password answers null (no session).
  const wrong = await signInVia('credentials', { email: 'david.karanja@mgg.co.ke', password: 'wrong-pass' });
  check('wrong password is rejected', wrong.meStatus === 401, `me=${wrong.meStatus}`);

  // 2. Right password signs in.
  const right = await signInVia('credentials', { email: 'david.karanja@mgg.co.ke', password: 'mgg1234' });
  check('credentials door signs David in', right.user?.role === 4, JSON.stringify(right.user));
  check('session cookie round-trips to /me', right.user?.hasPassword === true);

  // 3. The owner signs in with the shared demo password.
  const quick = await signInVia('credentials', { email: 'gicharu.k@mgg.co.ke', password: 'mgg1234' });
  check('credentials door signs the owner in', quick.user?.role === 5);

  // 4. Guest via the password door.
  const nova = await signInVia('credentials', { email: 'nova.ondari@mgg.co.ke', password: 'mgg1234' });
  check('credentials door signs Nova (Guest) in', nova.user?.role === 1 && nova.user?.isClient === true);

  // 5. Bootstrap obeys roles. Since v6.17 a marked document is visible ONLY to
  //    the person who marked it and the Admin — managers included. The owner
  //    below marked both confidential rows, so the owner sees them and staff
  //    (manager or editor) does not.
  const bootM = await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: right.cookies.join('; ') } });
  const bootMBody = await bootM.json();
  const mDocs = bootMBody.clients.flatMap((c) => c.matters.flatMap((m) => m.documents));
  check('manager bootstrap hides confidential documents', bootM.status === 200 && mDocs.length > 0 && !mDocs.some((d) => d.isConfidential), `got ${mDocs.length}`);

  const bootOwner = await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: quick.cookies.join('; ') } });
  const bootOwnerBody = await bootOwner.json();
  const ownerDocs = bootOwnerBody.clients.flatMap((c) => c.matters.flatMap((m) => m.documents));
  const willDoc = ownerDocs.find((d) => d.isConfidential && /Will/i.test(d.title)) ?? ownerDocs.find((d) => d.isConfidential);
  check('owner (the marker) sees the confidential will', bootOwner.status === 200 && !!willDoc, `got ${ownerDocs.length} docs`);
  check('staff see exactly the non-confidential slice', mDocs.length === ownerDocs.filter((d) => !d.isConfidential).length, `manager=${mDocs.length} owner=${ownerDocs.length}`);

  const bootG = await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: nova.cookies.join('; ') } });
  const bootGBody = await bootG.json();
  const gDocs = bootGBody.clients.flatMap((c) => c.matters.flatMap((m) => m.documents));
  check('guest bootstrap has exactly her 2 shared documents', gDocs.length === 2, `got ${gDocs.length}`);
  check('guest payload carries no confidential will', !gDocs.some((d) => d.isConfidential));

  // 6. Register + auto-signin (new account lands as Guest with a password).
  const email = `smoke.${Date.now()}@mgg.co.ke`;
  const reg = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Smoke Test', email, password: 'strong-pass-9' }),
  });
  check('register creates the account', reg.status === 201);
  const regIn = await signInVia('credentials', { email, password: 'strong-pass-9' });
  check('fresh account signs in with its password', regIn.user?.role === 1);

  // 7. The MARKER (owner here) unmarks/re-marks via PATCH (audit actions
  //    happen). The old expectation that any manager may toggle is v6.2-era.
  const toggle = await fetch(`${BASE}/api/documents/${willDoc.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', cookie: quick.cookies.join('; ') },
    body: JSON.stringify({ isConfidential: false }),
  });
  check('the marker can unmark the will', toggle.status === 200, JSON.stringify(await toggle.json().catch(() => ({}))));
  const toggleBack = await fetch(`${BASE}/api/documents/${willDoc.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', cookie: quick.cookies.join('; ') },
    body: JSON.stringify({ isConfidential: true }),
  });
  check('the marker can re-mark the will', toggleBack.status === 200 && (await toggleBack.json()).document.isConfidential === true);

  // 8. Editor (Catherine) CANNOT toggle.
  const cat = await signInVia('credentials', { email: 'catherine.muthoni@mgg.co.ke', password: 'mgg1234' });
  const catToggle = await fetch(`${BASE}/api/documents/${willDoc.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', cookie: cat.cookies.join('; ') },
    body: JSON.stringify({ isConfidential: false }),
  });
  // The marker-only wall answers 404 on purpose — a confidential document is
  // hidden, not merely locked, from everyone but its marker and the admin.
  check('editor cannot change the confidential mark (404)', catToggle.status === 404, `got ${catToggle.status}`);

  // 9. Editor does not SEE the will in bootstrap. Under v6.40 a lower-role
  //    user sees only matters they are responsible for or that were shared
  //    with them. Give Catherine a matter grant so this still tests the
  //    marker-only wall rather than just an empty drive.
  const editorAccount = bootOwnerBody.users.find((u) => u.email === 'catherine.muthoni@mgg.co.ke');
  const bootCBefore = await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: cat.cookies.join('; ') } });
  const bootCBeforeBody = await bootCBefore.json();
  const baselineEditorDocs = bootCBeforeBody.clients.flatMap((c) => c.matters.flatMap((m) => m.documents));
  const editorGrantRes = editorAccount && willDoc
    ? await fetch(`${BASE}/api/grants`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: quick.cookies.join('; ') },
        body: JSON.stringify({
          userId: editorAccount.id,
          matterId: willDoc.matterId,
          resourceType: 'MATTER',
          permission: 'VIEW',
        }),
      })
    : null;
  const editorGrantBody = editorGrantRes ? await editorGrantRes.json().catch(() => ({})) : {};

  const bootC = await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: cat.cookies.join('; ') } });
  const bootCBody = await bootC.json();
  const cDocs = bootCBody.clients.flatMap((c) => c.matters.flatMap((m) => m.documents));
  // Catherine is already the responsible advocate on two seeded matters. The
  // new matter grant adds the non-confidential rows on the will's matter; it
  // must not add the marked document or remove her existing matters.
  const expectedEditorIds = new Set(baselineEditorDocs.filter((d) => !d.isConfidential).map((d) => d.id));
  if (willDoc) {
    for (const d of ownerDocs.filter((d) => d.matterId === willDoc.matterId && !d.isConfidential)) {
      expectedEditorIds.add(d.id);
    }
  }
  const cDocIds = new Set(cDocs.map((d) => d.id));
  const matchesExpected = cDocs.every((d) => expectedEditorIds.has(d.id))
    && Array.from(expectedEditorIds).every((id) => cDocIds.has(id));
  check(
    'editor bootstrap hides the confidential documents',
    matchesExpected && !cDocs.some((d) => d.isConfidential),
    `editor=${cDocs.length} expected=${expectedEditorIds.size} baseline=${baselineEditorDocs.length}`,
  );

  // 10. Editor CANNOT open the will directly (marker-only wall, even with a
  //     matter grant).
  const catGet = await fetch(`${BASE}/api/documents/${willDoc.id}`, { headers: { cookie: cat.cookies.join('; ') } });
  check('editor direct GET of the will is refused', catGet.status === 403 || catGet.status === 404, `got ${catGet.status}`);

  if (editorGrantBody.grant?.id) {
    await fetch(`${BASE}/api/grants/${editorGrantBody.grant.id}`, {
      method: 'DELETE',
      headers: { cookie: quick.cookies.join('; ') },
    });
  }

  // 11. Sign-out clears the browser's session cookie (JWT sessions are
  // stateless: the SERVER cannot revoke a copied old cookie — the security
  // promise is that the BROWSER drops the cookie, which is what we assert).
  const csrfRes = await fetch(`${BASE}/api/auth/csrf`);
  const { csrfToken } = await csrfRes.json();
  const jar = jarOf(csrfRes);
  const signoutRes = await fetch(`${BASE}/api/auth/signout`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'X-Auth-Return-Redirect': '1',
      // The FRESH csrf pair (jar) plus the session cookie from the sign-in.
      // NextAuth names the cookie with a __Secure- prefix when it believes it
      // is serving HTTPS (our platform pins the https preview origin) — match
      // both spellings so the suite works in dev and behind the gateway.
      cookie: [...jar, ...right.cookies.filter((c) => /^(__Secure-)?authjs\.session-token=/.test(c))].join('; '),
    },
    body: new URLSearchParams({ csrfToken, callbackUrl: `${BASE}/`, json: 'true' }).toString(),
  });
  const clearing = (signoutRes.headers.getSetCookie?.() ?? []).some((c) => /authjs\.session-token=/.test(c) && /(Max-Age=0|Expires=Thu, 01 Jan 1970)/i.test(c));
  check('sign-out sends a cookie-clearing answer', clearing);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('SMOKE CRASH:', e);
  process.exit(1);
});
