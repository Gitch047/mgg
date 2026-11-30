import { PrismaClient } from '@prisma/client';

const base = 'http://localhost:3000';
const db = new PrismaClient();
const stamp = Date.now();
const jar = new Set();
let failures = 0;

function absorb(res) {
  for (const c of res.headers.getSetCookie?.() ?? []) jar.add(c.split(';')[0]);
}
const cookie = () => [...jar].join('; ');

function report(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

async function api(path, options = {}) {
  const res = await fetch(`${base}${path}`, {
    ...options,
    headers: { cookie: cookie(), 'x-mmg-user': globalThis.__userId ?? '', ...(options.headers ?? {}) },
  });
  return { res, data: await res.json().catch(() => ({})) };
}

const csrfRes = await fetch(`${base}/api/auth/csrf`);
absorb(csrfRes);
const { csrfToken } = await csrfRes.json();
const signIn = await fetch(`${base}/api/auth/callback/credentials`, {
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookie() },
  body: new URLSearchParams({ csrfToken, email: 'gicharu.k@mgg.co.ke', password: 'mgg1234' }),
  redirect: 'manual',
});
absorb(signIn);
report('owner sign-in', !signIn.headers.get('location')?.includes('error'));

const meRes = await fetch(`${base}/api/auth/me`, { headers: { cookie: cookie() } });
const me = (await meRes.json()).user;
globalThis.__userId = me.id;

const boot = (await api('/api/bootstrap')).data;
const events = (await api('/api/calendar-events?view=all')).data.events ?? [];
report('calendar events loaded', events.length > 0, `${events.length} events`);

const event = events.find((e) => e.folder?.matter?.id || e.document?.matter?.id)
  ?? events.find((e) => e.client?.id);
report('found an event to edit', Boolean(event), event?.title ?? 'none');

const department = await db.department.create({ data: { name: `Smoke Department ${stamp}` } });
const original = event
  ? await db.calendarEvent.findUnique({
      where: { id: event.id },
      select: { assignedToId: true, departmentId: true, workMaterialStatus: true },
    })
  : null;

if (event) {
  const patched = await api(`/api/calendar-events/${event.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ assignedToId: me.id, departmentId: department.id }),
  });
  report(
    'assignment and department can be set from the calendar API',
    patched.res.ok && patched.data.event?.assignedToId === me.id && patched.data.event?.departmentId === department.id,
    patched.data.error ?? JSON.stringify({ http: patched.res.status, assignedToId: patched.data.event?.assignedToId, departmentId: patched.data.event?.departmentId })
  );
}

const matterId = event?.folder?.matter?.id
  ?? event?.document?.matter?.id
  ?? boot.clients?.find((c) => c.id === event?.client?.id)?.matters?.[0]?.id;
let uploadedId = null;
if (event && matterId) {
  const form = new FormData();
  form.append('file', new Blob(['Calendar smoke work material\n'], { type: 'text/plain' }), `calendar-smoke-${stamp}.txt`);
  form.append('matterId', matterId);
  const uploadRes = await fetch(`${base}/api/drive/upload`, { method: 'POST', headers: { cookie: cookie() }, body: form });
  const upload = await uploadRes.json().catch(() => ({}));
  uploadedId = upload.document?.id ?? null;
  report('file uploaded into the matter', uploadRes.ok && Boolean(uploadedId), upload.error ?? uploadedId ?? 'none');

  if (uploadedId) {
    const linked = await api(`/api/calendar-events/${event.id}/work-material`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ documentId: uploadedId }),
    });
    report(
      'uploaded file becomes work material',
      linked.res.ok && linked.data.event?.workMaterials?.some((m) => m.documentId === uploadedId),
      linked.data.error ?? ''
    );
  }
} else {
  report('file uploaded into the matter', false, 'No matter found on the event');
}

let smokeFolderId = null;
let folderUploadedId = null;
if (event && matterId) {
  const folderName = `Calendar smoke folder ${stamp}`;
  const created = await api('/api/folders', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ matterId, name: folderName }),
  });
  smokeFolderId = created.data.folder?.id ?? null;
  report('folder created for the date', created.res.ok && Boolean(smokeFolderId), created.data.error ?? '');

  if (smokeFolderId) {
    const form = new FormData();
    form.append('file', new Blob(['Folder work material\n'], { type: 'text/plain' }), `folder-smoke-${stamp}.txt`);
    form.append('matterId', matterId);
    form.append('folderId', smokeFolderId);
    const uploadRes = await fetch(`${base}/api/drive/upload`, { method: 'POST', headers: { cookie: cookie() }, body: form });
    folderUploadedId = (await uploadRes.json().catch(() => ({}))).document?.id ?? null;

    const linked = await api(`/api/calendar-events/${event.id}/work-material`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ folderId: smokeFolderId }),
    });
    const linkedFolder = linked.data.event?.workMaterials?.find((m) => m.folderId === smokeFolderId);
    report(
      'whole folder becomes live work material',
      linked.res.ok && Boolean(linkedFolder) && linkedFolder?.folder?.name === folderName &&
        (linkedFolder.folder.documents?.length ?? linkedFolder.folder.documentCount ?? 0) >= 1,
      linked.data.error ?? JSON.stringify(linkedFolder?.folder?.documents?.length ?? 'none')
    );

    const readBack = (await api('/api/calendar-events?view=all')).data.events?.find((e) => e.id === event.id);
    report(
      'folder link reads back with document count',
      Boolean(readBack?.workMaterials?.some((m) => m.folderId === smokeFolderId)),
      `status ${readBack?.workMaterialStatus ?? 'none'}`
    );

    const renamedFolder = await api(`/api/folders/${smokeFolderId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: `${folderName} renamed` }),
    });
    report(
      'folder can be renamed from the three-dot menu API',
      renamedFolder.res.ok && renamedFolder.data.folder?.name === `${folderName} renamed`,
      renamedFolder.data.error ?? ''
    );
  }
}

const matterRow = matterId ? await db.matter.findUnique({ where: { id: matterId }, select: { name: true, reference: true, clientId: true } }) : null;
if (matterRow) {
  const renamedMatter = await api(`/api/matters/${matterId}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: `${matterRow.name} smoke renamed` }),
  });
  const afterRename = await db.matter.findUnique({ where: { id: matterId }, select: { name: true, reference: true } });
  report(
    'matter rename keeps the reference fixed',
    renamedMatter.res.ok && afterRename?.name === `${matterRow.name} smoke renamed` && afterRename?.reference === matterRow.reference,
    renamedMatter.data.error ?? afterRename?.reference ?? ''
  );
  const duplicate = await db.matter.findFirst({
    where: { clientId: matterRow.clientId, name: { not: matterRow.name }, id: { not: matterId } },
    select: { name: true },
  });
  if (duplicate) {
    const duplicateRename = await api(`/api/matters/${matterId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: duplicate.name }),
    });
    report('duplicate matter name is refused', duplicateRename.res.status === 409, `HTTP ${duplicateRename.res.status}`);
  }
  await db.matter.update({ where: { id: matterId }, data: { name: matterRow.name } });
}

const courtA = `Smoke Court A ${stamp}`;
const courtB = `Smoke Court B ${stamp}`;
const rows = [
  { courtName: courtA, officialName: 'Hon. Smoke One', platform: 'Zoom', url: 'https://zoom.us/j/111', lastCheckedAt: '2026-11-25' },
  { courtName: courtB, officialName: 'Hon. Smoke Two', platform: 'Google Meet', url: 'https://meet.google.com/abc-defg-hij' },
];
const bulk = await api('/api/court-directory/links/bulk', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ rows }),
});
report('bulk links saved', bulk.res.ok && bulk.data.saved === 2, bulk.data.error ?? JSON.stringify(bulk.data));

const directory = (await api('/api/court-directory')).data.courts ?? [];
report(
  'bulk links appear in the directory',
  [courtA, courtB].every((name) => directory.some((court) => court.name === name && court.links.length === 1))
);

const courtBRow = directory.find((court) => court.name === courtB);
const linkB = courtBRow?.links?.[0];
if (linkB) {
  await api('/api/court-directory/links', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: linkB.id, lastCheckedAt: '2026-11-20' }),
  });
  await api('/api/court-directory/links/bulk', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      rows: [{ courtName: courtB, officialName: 'Hon. Smoke Two', url: 'https://meet.google.com/abc-defg-hij' }],
    }),
  });
  const afterPreserve = (await api('/api/court-directory')).data.courts ?? [];
  const preserved = afterPreserve.find((court) => court.name === courtB)?.links?.[0]?.lastCheckedAt;
  report('blank bulk columns keep the saved check date', String(preserved ?? '').slice(0, 10) === '2026-11-20', String(preserved ?? 'none'));
} else {
  report('blank bulk columns keep the saved check date', false, 'Saved link not found');
}

const badBulk = await api('/api/court-directory/links/bulk', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ rows: [{ courtName: `Smoke Court Bad ${stamp}`, officialName: 'Hon. Bad', url: 'not-a-url' }] }),
});
report('bad bulk row is refused before writing', badBulk.res.status === 400 && badBulk.data.errors?.[0]?.line === 1, `HTTP ${badBulk.res.status}`);

const afterBad = (await api('/api/court-directory')).data.courts ?? [];
report('bad bulk row wrote no court', !afterBad.some((court) => court.name === `Smoke Court Bad ${stamp}`));

if (uploadedId) await db.workMaterial.deleteMany({ where: { documentId: uploadedId } });
if (smokeFolderId) await db.workMaterial.deleteMany({ where: { folderId: smokeFolderId } });
if (folderUploadedId) await db.document.deleteMany({ where: { id: folderUploadedId } });
if (smokeFolderId) await db.folder.deleteMany({ where: { id: smokeFolderId } });
if (uploadedId) await db.document.deleteMany({ where: { id: uploadedId } });
if (original) {
  await db.calendarEvent.update({
    where: { id: event.id },
    data: {
      assignedToId: original.assignedToId,
      departmentId: original.departmentId,
      workMaterialStatus: original.workMaterialStatus,
    },
  });
}
await db.department.deleteMany({ where: { id: department.id } });
await db.court.deleteMany({ where: { name: { startsWith: `Smoke Court ` } } });
await db.auditEntry.deleteMany({ where: { targetTitle: { contains: 'Smoke Court' } } });

console.log(failures === 0 ? 'RESULT: ALL CHECKS PASSED' : `RESULT: ${failures} FAILED`);
await db.$disconnect();
process.exit(failures === 0 ? 0 : 1);
