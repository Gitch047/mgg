// Inline PDF reader suite — Version 6.24.
// Exercises the new /api/documents/[id]/view door over HTTP with real sessions:
//   - bytes and inline header (the old /file door must still force attachment)
//   - session, guest-share and marker-only ACLs inherited from the downloader
//   - the PDF.js worker published by prebuild is served as a static asset
// Run against the live standalone server: node scripts/test-pdf-viewer.mjs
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
  return [...jar, ...jarOf(res)];
}

async function main() {
  const owner = await signInVia('credentials', { email: 'gicharu.k@mgg.co.ke', password: 'mgg1234' });
  const editor = await signInVia('credentials', { email: 'catherine.muthoni@mgg.co.ke', password: 'mgg1234' });
  const guest = await signInVia('credentials', { email: 'nova.ondari@mgg.co.ke', password: 'mgg1234' });

  const boot = await (await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: owner.join('; ') } })).json();
  const matter = boot.clients[0].matters[0];

  const form = new FormData();
  form.append('file', new Blob([PDF_BYTES], { type: 'application/pdf' }), 'viewer-check.pdf');
  form.append('matterId', matter.id);
  const upload = await fetch(`${BASE}/api/drive/upload`, {
    method: 'POST',
    headers: { cookie: editor.join('; ') },
    body: form,
  });
  const uploaded = await upload.json().catch(() => ({}));
  check('PDF uploaded for the reader round-trip (201)', upload.status === 201 && Boolean(uploaded.document?.id), `status=${upload.status}`);
  const id = uploaded.document?.id;
  if (!id) throw new Error('Upload failed; cannot continue the reader suite.');

  const anon = await fetch(`${BASE}/api/documents/${id}/view`);
  check('view route refuses an anonymous session (401)', anon.status === 401, `got ${anon.status}`);

  const view = await fetch(`${BASE}/api/documents/${id}/view`, { headers: { cookie: owner.join('; ') } });
  const viewBytes = Buffer.from(await view.arrayBuffer());
  check('view route returns the exact PDF bytes', view.status === 200 && viewBytes.equals(PDF_BYTES), `status=${view.status} len=${viewBytes.length}`);
  check('view route answers inline, not attachment', (view.headers.get('content-disposition') ?? '').startsWith('inline'), view.headers.get('content-disposition') ?? 'none');
  check('view route labels the bytes as PDF', (view.headers.get('content-type') ?? '').includes('application/pdf'));
  check('view route adds nosniff + no-store', view.headers.get('x-content-type-options') === 'nosniff' && (view.headers.get('cache-control') ?? '').includes('no-store'));

  const download = await fetch(`${BASE}/api/documents/${id}/file`, { headers: { cookie: owner.join('; ') } });
  check('download route still forces attachment', download.status === 200 && (download.headers.get('content-disposition') ?? '').startsWith('attachment'));

  const guestView = await fetch(`${BASE}/api/documents/${id}/view`, { headers: { cookie: guest.join('; ') } });
  check('guest without a share cannot view the PDF (403)', guestView.status === 403, `got ${guestView.status}`);

  const mark = await fetch(`${BASE}/api/documents/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', cookie: owner.join('; ') },
    body: JSON.stringify({ isConfidential: true }),
  });
  check('owner marks the PDF confidential', mark.status === 200, `got ${mark.status}`);

  const editorView = await fetch(`${BASE}/api/documents/${id}/view`, { headers: { cookie: editor.join('; ') } });
  check('marker-only wall hides the PDF from the editor (404)', editorView.status === 404, `got ${editorView.status}`);
  const markerView = await fetch(`${BASE}/api/documents/${id}/view`, { headers: { cookie: owner.join('; ') } });
  check('the marker can still view the PDF', markerView.status === 200, `got ${markerView.status}`);

  const unmark = await fetch(`${BASE}/api/documents/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', cookie: owner.join('; ') },
    body: JSON.stringify({ isConfidential: false }),
  });
  check('owner clears the confidential mark again', unmark.status === 200, `got ${unmark.status}`);

  const worker = await fetch(`${BASE}/pdf.worker.min.mjs`);
  check('PDF.js worker is served as a static asset', worker.status === 200 && (await worker.text()).includes('pdf'), `got ${worker.status}`);

  // v6.24.2 — the browser also needs the data files PDF.js does not bundle.
  const font = await fetch(`${BASE}/standard_fonts/LiberationSans-Regular.ttf`);
  check('standard font data is served', font.status === 200, `got ${font.status}`);
  const cmap = await fetch(`${BASE}/cmaps/78-EUC-H.bcmap`);
  check('character-map data is served', cmap.status === 200, `got ${cmap.status}`);
  const wasm = await fetch(`${BASE}/wasm/openjpeg.wasm`);
  check('image codec wasm is served', wasm.status === 200, `got ${wasm.status}`);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('PDF VIEWER SUITE CRASH:', e);
  process.exit(1);
});
