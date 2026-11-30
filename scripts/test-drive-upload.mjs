// Drive-upload test battery — Version 6.15.
// Exercises the three new endpoints over HTTP with real signed-in sessions:
//   POST /api/drive/upload         (gate, allowlist, size cap, folder rules)
//   POST /api/folders/ensure       (find-or-create, case-insensitive, same-matter rule)
//   POST /api/drive/upload-summary (one bell row per drop, zero-drop no-op)
// plus the download round-trip (bytes in == bytes out) and the audit trail.
// Run against a FRESH seed:  bash scripts/reseed.sh && node scripts/test-drive-upload.mjs
import { PDF_BYTES } from './pdf-fixture.mjs';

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
  return { status: res.status, cookies: all };
}

function multipart(cookies, fileBytes, fileName, fileType, fields) {
  const form = new FormData();
  form.append('file', new Blob([fileBytes], { type: fileType }), fileName);
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return fetch(`${BASE}/api/drive/upload`, { method: 'POST', headers: { cookie: cookies.join('; ') }, body: form });
}

async function main() {
  // Sessions: owner (role 5), manager (role 4), editor (role 3), guest (role 1).
  const owner = await signInVia('credentials', { email: 'gicharu.k@mgg.co.ke', password: 'mgg1234' });
  const manager = await signInVia('credentials', { email: 'david.karanja@mgg.co.ke', password: 'mgg1234' });
  const editor = await signInVia('credentials', { email: 'catherine.muthoni@mgg.co.ke', password: 'mgg1234' });
  const guest = await signInVia('credentials', { email: 'nova.ondari@mgg.co.ke', password: 'mgg1234' });

  // Rerunnable against a live DB: count this run's one new bell rather than
  // expecting the whole notification table to contain exactly one row ever.
  const beforeNotes = await (await fetch(`${BASE}/api/notifications`, { headers: { cookie: owner.cookies.join('; ') } })).json();
  // /api/notifications returns only the newest 30 rows, so a busy bell can
  // keep the same count while one old row falls off. Compare IDs, not totals.
  const noteBaselineIds = new Set(
    beforeNotes.notifications.filter((n) => n.type === 'DOCUMENTS_UPLOADED').map((n) => n.id)
  );

  const boot = await (await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: manager.cookies.join('; ') } })).json();
  const clients = boot.clients;
  const firstClient = clients[0];
  const firstMatter = firstClient.matters[0];
  const otherMatter = clients.flatMap((c) => c.matters).find((m) => m.id !== firstMatter.id);
  const otherMatterFolder = otherMatter.folders[0];

  // 1. No session at all → 401.
  const anon = await fetch(`${BASE}/api/drive/upload`, { method: 'POST', body: new FormData() });
  check('upload without a session answers 401', anon.status === 401, `got ${anon.status}`);

  // 2. Guest → 403 (the canEditFloor gate).
  const guestTry = await multipart(guest.cookies, PDF_BYTES, 'guest.pdf', 'application/pdf', { matterId: firstMatter.id });
  check('guest upload answers 403', guestTry.status === 403, `got ${guestTry.status}`);

  // 3. Editor happy path into the matter root → 201 + a real file document.
  const ok = await multipart(editor.cookies, PDF_BYTES, 'engagement-letter.pdf', 'application/pdf', { matterId: firstMatter.id });
  const okBody = await ok.json().catch(() => ({}));
  check('editor uploads a PDF into the matter root (201)', ok.status === 201, `got ${ok.status}`);
  check('upload lands as a read-only file document', okBody.document?.templateKey === 'upload' && okBody.document?.fileName === 'engagement-letter.pdf');
  check('upload is never confidential by default', okBody.document?.isConfidential === false);

  // 4. Download round-trip: the bytes out equal the bytes in.
  const down = await fetch(`${BASE}/api/documents/${okBody.document.id}/file`, { headers: { cookie: owner.cookies.join('; ') } });
  const downBytes = Buffer.from(await down.arrayBuffer());
  check('download round-trips the exact bytes', down.status === 200 && downBytes.equals(PDF_BYTES), `status=${down.status} len=${downBytes.length}`);

  // 5. Disallowed type → 415 (the authoritative allowlist door).
  const exe = await multipart(editor.cookies, Buffer.from('MZ...'), 'tool.exe', 'application/octet-stream', { matterId: firstMatter.id });
  check('executable upload answers 415', exe.status === 415, `got ${exe.status}`);

  // 6. Oversize → 413 (10 MB cap + 1 byte).
  const big = await multipart(editor.cookies, Buffer.alloc(10 * 1024 * 1024 + 1), 'big.pdf', 'application/pdf', { matterId: firstMatter.id });
  check('oversize upload answers 413', big.status === 413, `got ${big.status}`);

  // 7. Folder of ANOTHER matter → 400 (no cross-matter reach).
  const cross = await multipart(editor.cookies, PDF_BYTES, 'misfiled.pdf', 'application/pdf', {
    matterId: firstMatter.id,
    folderId: otherMatterFolder.id,
  });
  check('cross-matter folder upload answers 400', cross.status === 400, `got ${cross.status}`);

  // 8-10. ensureFolder: create, find again, find case-insensitively. A unique
  // name keeps this suite rerunnable on a live DB without a reseed.
  const folderName = `Mirrored Docs ${Date.now()}`;
  const mk = await fetch(`${BASE}/api/folders/ensure`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: editor.cookies.join('; ') },
    body: JSON.stringify({ matterId: firstMatter.id, name: folderName, parentId: null }),
  });
  const mkBody = await mk.json();
  check('ensureFolder creates a missing folder (201, created)', mk.status === 201 && mkBody.created === true, `got ${mk.status}`);
  const mkAgain = await fetch(`${BASE}/api/folders/ensure`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: editor.cookies.join('; ') },
    body: JSON.stringify({ matterId: firstMatter.id, name: folderName, parentId: null }),
  });
  const mkAgainBody = await mkAgain.json();
  check('ensureFolder reuses the same folder (200, not created)', mkAgain.status === 200 && mkAgainBody.created === false && mkAgainBody.folder.id === mkBody.folder.id);
  const mkUpper = await fetch(`${BASE}/api/folders/ensure`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: editor.cookies.join('; ') },
    body: JSON.stringify({ matterId: firstMatter.id, name: folderName.toUpperCase(), parentId: null }),
  });
  const mkUpperBody = await mkUpper.json();
  check('ensureFolder matches names case-insensitively', mkUpperBody.folder?.id === mkBody.folder.id, JSON.stringify(mkUpperBody));

  // 11. ensureFolder under a parent from ANOTHER matter → 400.
  const crossEnsure = await fetch(`${BASE}/api/folders/ensure`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: editor.cookies.join('; ') },
    body: JSON.stringify({ matterId: firstMatter.id, name: 'Smuggled', parentId: otherMatterFolder.id }),
  });
  check('ensureFolder refuses a cross-matter parent (400)', crossEnsure.status === 400, `got ${crossEnsure.status}`);

  // 12. Files INTO the mirrored folder, then the one-bell summary row.
  const into = await multipart(editor.cookies, PDF_BYTES, 'nda-acme.pdf', 'application/pdf', {
    matterId: firstMatter.id,
    folderId: mkBody.folder.id,
  });
  check('editor uploads into the mirrored folder (201)', into.status === 201, `got ${into.status}`);
  const summary = await fetch(`${BASE}/api/drive/upload-summary`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: editor.cookies.join('; ') },
    body: JSON.stringify({ uploaded: 2, skipped: 1, failed: 0, destinationLabel: `${firstClient.name} / ${folderName}` }),
  });
  const summaryBody = await summary.json().catch(() => ({}));
  check('upload-summary records the batch headline', summary.status === 200 && summaryBody.recorded === true, `got ${summary.status}`);

  // 13. An all-zero drop writes NOTHING (the audit never records empty events).
  const empty = await fetch(`${BASE}/api/drive/upload-summary`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: editor.cookies.join('; ') },
    body: JSON.stringify({ uploaded: 0, skipped: 0, failed: 0, destinationLabel: 'nowhere' }),
  });
  const emptyBody = await empty.json().catch(() => ({}));
  check('upload-summary no-ops an empty drop', empty.status === 200 && emptyBody.recorded === false);

  // 14. The audit trail tells the story: per-file rows + the batch headline.
  const audit = await (await fetch(`${BASE}/api/audit?limit=100`, { headers: { cookie: owner.cookies.join('; ') } })).json();
  const actions = audit.audit.map((a) => a.action);
  check('audit carries UPLOADED_FILE rows', actions.includes('UPLOADED_FILE'));
  check('audit carries the UPLOADED_FILES batch headline', actions.includes('UPLOADED_FILES'));

  // 15. The uploaded files are visible on the wall (editor bootstrap).
  const bootE = await (await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: editor.cookies.join('; ') } })).json();
  const eMatter = bootE.clients.flatMap((c) => c.matters).find((m) => m.id === firstMatter.id);
  const titles = eMatter.documents.map((d) => d.title);
  check('uploaded documents appear in the matter on the wall', titles.includes('engagement-letter.pdf') && titles.includes('nda-acme.pdf'));

  // 16. Guest bell: owners were notified ONCE (the summary), not per file.
  const notif = await (await fetch(`${BASE}/api/notifications`, { headers: { cookie: owner.cookies.join('; ') } })).json();
  const uploadNotes = notif.notifications.filter((n) => n.type === 'DOCUMENTS_UPLOADED');
  const freshNotes = uploadNotes.filter((n) => !noteBaselineIds.has(n.id));
  check(
    'owners received exactly ONE new upload notification',
    freshNotes.length === 1,
    `baseline=${noteBaselineIds.size} now=${uploadNotes.length} fresh=${freshNotes.length}`
  );

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('UPLOAD SUITE CRASH:', e);
  process.exit(1);
});
