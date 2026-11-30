// Versions 3-6.2 behaviour battery (API level). Uses the legacy x-mmg-user
// header door that the server keeps for the suites — the cookie door is
// covered by smoke-nextauth.mjs.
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

async function api(userId, path, init = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', 'x-mmg-user': userId, ...(init.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

// Cookie sign-in through the credentials door (the shared demo password
// mgg1234) — needed because the bootstrap now REQUIRES an identity (the
// header door covers the per-call helpers below).
async function passwordSignIn(email) {
  const csrfRes = await fetch(`${BASE}/api/auth/csrf`);
  const { csrfToken } = await csrfRes.json();
  const jar = (csrfRes.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]);
  const res = await fetch(`${BASE}/api/auth/callback/credentials`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'X-Auth-Return-Redirect': '1', cookie: jar.join('; ') },
    body: new URLSearchParams({ csrfToken, email, password: 'mgg1234', callbackUrl: `${BASE}/`, json: 'true' }).toString(),
  });
  // The SESSION cookie arrives on the callback response — merge it in.
  return [...jar, ...(res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0])];
}

async function main() {
  const ownerJar = await passwordSignIn('gicharu.k@mgg.co.ke');
  const boot0 = await fetch(`${BASE}/api/bootstrap`, { headers: { cookie: ownerJar.join('; ') } });
  const users = (await boot0.json())?.users ?? [];
  const byEmail = (e) => users.find((u) => u.email === e)?.id ?? '';
  const owner = byEmail('gicharu.k@mgg.co.ke');
  const owner2 = byEmail('kenneth.m@mgg.co.ke');
  const manager = byEmail('david.karanja@mgg.co.ke');
  const editor = byEmail('catherine.muthoni@mgg.co.ke');
  const guest = byEmail('nova.ondari@mgg.co.ke');
  check('suite has the six demo accounts', Boolean(owner && owner2 && manager && editor && guest));

  // ── Version 3: inline client + matter + folder ───────────────────────────
  const clientName = `Rift Valley Builders ${Date.now()}`; // unique per run
  const badClient = await api(editor, '/api/clients', { method: 'POST', body: JSON.stringify({ name: 'X' }) });
  check('V3: editor cannot open a client (403)', badClient.status === 403);

  const clientRes = await api(manager, '/api/clients', { method: 'POST', body: JSON.stringify({ name: clientName, industry: 'Construction' }) });
  check('V3: manager opens the client inline', clientRes.status === 201 && Boolean(clientRes.body.client?.id), JSON.stringify(clientRes.body));
  const newClientId = clientRes.body.client?.id;

  const dupClient = await api(manager, '/api/clients', { method: 'POST', body: JSON.stringify({ name: clientName }) });
  check('V3: duplicate client name refused (409)', dupClient.status === 409);

  const matterRes = await api(manager, '/api/matters', { method: 'POST', body: JSON.stringify({ clientId: newClientId, name: 'Construction Contract Review' }) });
  // Reference = first four LETTERS of the client name (Rift Valley… -> RIFT).
  check('V3: matter opened with a generated reference', matterRes.status === 201 && matterRes.body.matter?.reference === 'RIFT-001', JSON.stringify(matterRes.body.matter));

  const folderRes = await api(manager, '/api/folders', { method: 'POST', body: JSON.stringify({ matterId: matterRes.body.matter.id, name: 'Site Plans' }) });
  check('V3: folder created inside the new matter', folderRes.status === 201);

  // ── Version 4: role governance ────────────────────────────────────────────
  const touchOwner = await api(manager, `/api/users/${owner}`, { method: 'PATCH', body: JSON.stringify({ role: 1 }) });
  check('V4: manager cannot touch an owner (403)', touchOwner.status === 403);

  const appointManager = await api(manager, `/api/users/${editor}`, { method: 'PATCH', body: JSON.stringify({ role: 4 }) });
  check('V4: manager cannot appoint a manager (403)', appointManager.status === 403);

  const selfChange = await api(manager, `/api/users/${manager}`, { method: 'PATCH', body: JSON.stringify({ role: 1 }) });
  check('V4: self-change is closed (400)', selfChange.status === 400);

  const demote = await api(manager, `/api/users/${editor}`, { method: 'PATCH', body: JSON.stringify({ role: 2 }) });
  check('V4: manager manages levels 1-3 (demote ok)', demote.status === 200 && demote.body.user?.role === 2);
  const promote = await api(manager, `/api/users/${editor}`, { method: 'PATCH', body: JSON.stringify({ role: 3 }) });
  check('V4: restore editor', promote.status === 200);

  // ── Version 4+5: deletion approval flow + notifications ──────────────────
  const victim = null; // the temp account below plays this role
  void victim;
  const reg = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Temp Account', email: `temp.${Date.now()}@mgg.co.ke`, password: 'temp-pass-9' }),
  });
  const tempUser = (await reg.json()).user;
  check('V4: temp account created for the flow', reg.status === 201 && Boolean(tempUser?.id));

  const askDelete = await api(manager, `/api/users/${tempUser.id}`, { method: 'DELETE' });
  check('V4: manager deletion answers 202', askDelete.status === 202);

  const ownerNotes = await api(owner, '/api/notifications');
  const hasRequestNote = ownerNotes.body.notifications?.some((n) => n.type === 'DELETION_REQUESTED' && n.message.includes('Temp Account'));
  check('V5: owner bell holds the deletion request', hasRequestNote);

  const managerApproves = await api(manager, '/api/deletion-requests', {});
  check('V4: manager cannot see the approval inbox (403)', managerApproves.status === 403);

  const inbox = await api(owner, '/api/deletion-requests');
  const pendingId = inbox.body.pending?.find((r) => r.targetName === 'Temp Account')?.id;
  check('V4: owner inbox lists the pending request', Boolean(pendingId));

  const rejectFirst = await api(owner, `/api/deletion-requests/${pendingId}`, { method: 'PATCH', body: JSON.stringify({ action: 'reject' }) });
  check('V4: owner rejects — account stays', rejectFirst.status === 200);

  const stillThere = await api(owner, '/api/bootstrap');
  check('V4: rejected target still exists', stillThere.body.users?.some((u) => u.id === tempUser.id));

  // Ask again, approve this time.
  await api(manager, `/api/users/${tempUser.id}`, { method: 'DELETE' });
  const inbox2 = await api(owner, '/api/deletion-requests');
  const pendingId2 = inbox2.body.pending?.find((r) => r.targetName === 'Temp Account')?.id;
  const approve = await api(owner, `/api/deletion-requests/${pendingId2}`, { method: 'PATCH', body: JSON.stringify({ action: 'approve' }) });
  check('V4: owner approves the deletion', approve.status === 200, JSON.stringify(approve.body));
  const afterApprove = await api(owner, '/api/bootstrap');
  check('V4: approved account is gone', !afterApprove.body.users?.some((u) => u.id === tempUser.id));

  const mgrNotes = await api(manager, '/api/notifications');
  check('V5: manager bell holds DELETION_RESOLVED', mgrNotes.body.notifications?.some((n) => n.type === 'DELETION_RESOLVED'));

  // Role-change notification (V5) for the target.
  const catNotes = await api(editor, '/api/notifications');
  check('V5: editor bell holds ROLE_CHANGED', catNotes.body.notifications?.some((n) => n.type === 'ROLE_CHANGED'));

  // ── Version 6.2: the confidential share matrix ───────────────────────────
  const bootOwner = await api(owner, '/api/bootstrap');
  const ownerDocs = bootOwner.body.clients.flatMap((c) => c.matters.flatMap((m) => m.documents));
  const secretDoc = ownerDocs.find((d) => d.title === 'Client Statement — Allan Kiptoo (Confidential)');
  check('V6.2: owner sees the confidential client statement', Boolean(secretDoc));

  const editorShares = await api(editor, '/api/grants', { method: 'POST', body: JSON.stringify({ userId: guest, documentId: secretDoc.id }) });
  check('V6.2: editor cannot share (403)', editorShares.status === 403);

  const noSee = await api(editor, `/api/documents/${secretDoc.id}`);
  check('V6.2: editor cannot read the confidential note without a grant', noSee.status === 403);

  const grant = await api(owner, '/api/grants', { method: 'POST', body: JSON.stringify({ userId: editor, documentId: secretDoc.id }) });
  check('V6.2: owner shares the confidential note with the editor', grant.status === 201);
  const nowSee = await api(editor, `/api/documents/${secretDoc.id}`);
  check('V6.2: the direct share opens the confidential note for the editor', nowSee.status === 200);
  const bootEditor = await api(editor, '/api/bootstrap');
  const eDocs = bootEditor.body.clients.flatMap((c) => c.matters.flatMap((m) => m.documents));
  check('V6.2: editor bootstrap includes the granted confidential note', eDocs.length === ownerDocs.length - 1 && eDocs.some((d) => d.id === secretDoc.id), `got ${eDocs.length}`);

  const dupGrant = await api(owner, '/api/grants', { method: 'POST', body: JSON.stringify({ userId: editor, documentId: secretDoc.id }) });
  check('V6.2: duplicate share refused (409)', dupGrant.status === 409);

  // The flag survives sharing: the confidential note is still confidential.
  const willAfterShare = await api(owner, `/api/documents/${secretDoc.id}`);
  check('V6.2: sharing never clears the confidential flag', willAfterShare.body.document?.isConfidential === true);

  // Folder share cannot leak a confidential document: Nova's folder share
  // (seed) must not reveal the confidential note even if it were filed there.
  const novaBoot = await api(guest, '/api/bootstrap');
  const novaDocs = novaBoot.body.clients.flatMap((c) => c.matters.flatMap((m) => m.documents));
  check('V6.2: guest slice keeps the confidential note invisible', !novaDocs.some((d) => d.id === secretDoc.id));

  // Cleanup: revoke the editor's grant, editor is blind again.
  const revoke = await api(owner, `/api/grants/${grant.body.grant.id}`, { method: 'DELETE' });
  const blindAgain = await api(editor, `/api/documents/${secretDoc.id}`);
  check('V6.2: revoke closes the confidential note again', revoke.status === 200 && blindAgain.status === 403);

  // Creation gate: an editor's "born confidential" request is silently stripped.
  const matters = bootOwner.body.clients.flatMap((c) => c.matters);
  const someMatter = matters[0];
  const sneaky = await api(editor, '/api/documents', { method: 'POST', body: JSON.stringify({ matterId: someMatter.id, templateKey: 'blank', isConfidential: true }) });
  check('V6.2: editor cannot create a confidential document (silently stripped)', sneaky.status === 201 && sneaky.body.document?.isConfidential === false);
  await api(manager, `/api/documents/${sneaky.body.document.id}`, { method: 'DELETE' });

  // Manager CAN create confidential directly.
  const bornSecret = await api(manager, '/api/documents', { method: 'POST', body: JSON.stringify({ matterId: someMatter.id, templateKey: 'blank', isConfidential: true }) });
  check('V6.2: manager creates a confidential document', bornSecret.status === 201 && bornSecret.body.document?.isConfidential === true);
  // Version 6.5 note: an OWNER deletes outright; a manager's delete now only
  // REQUESTS. This cleanup deletes as the owner, exactly as the UI would.
  await api(owner, `/api/documents/${bornSecret.body.document.id}`, { method: 'DELETE' });

  // ── Version 6.5: the diary (calendar), file-deletion approvals, intake ───
  const boot65 = await api(owner, '/api/bootstrap');
  const riverbend65 = boot65.body.clients?.find((c) => c.name === 'Riverbend Supplies Limited');
  const matter65 = riverbend65?.matters?.[0];
  const folder65 = matter65?.folders?.[0];
  check('V6.5: Riverbend matter and folder available for the battery', Boolean(matter65 && folder65));

  // The diary: editor attaches a date to a folder; the calendar lists it.
  const dateAdd = await api(editor, '/api/calendar-events', {
    method: 'POST',
    body: JSON.stringify({ title: 'Suite hearing', date: '2027-01-15', folderId: folder65.id }),
  });
  check('V6.5: editor attaches a date to a folder (201)', dateAdd.status === 201 && dateAdd.body.event?.title === 'Suite hearing', JSON.stringify(dateAdd.body));

  const dateList = await api(editor, '/api/calendar-events');
  const suiteEvent = dateList.body.events?.find((e) => e.title === 'Suite hearing');
  check('V6.5: calendar lists the new date with its folder path', Boolean(suiteEvent) && dateList.body.events.length >= 4, `events: ${dateList.body.events?.length}`);
  check('V6.5: the seeded dates are present (client, folder, document kinds)',
    ['Client statement review — Riverbend', 'Court hearing — Nakuru ELC', 'Filing deadline — petition responses'].every((t) => dateList.body.events?.some((e) => e.title === t)));

  const dateBoth = await api(editor, '/api/calendar-events', {
    method: 'POST',
    body: JSON.stringify({ title: 'Bad date', date: '2027-01-15', folderId: folder65.id, documentId: matter65.documents[0].id }),
  });
  check('V6.5: two sources on one date refused (400)', dateBoth.status === 400);

  const dateGuest = await api(guest, '/api/calendar-events');
  check('V6.5: guest cannot read the firm calendar (403)', dateGuest.status === 403);

  const dateCommenterNote = await api(guest, '/api/calendar-events', {
    method: 'POST',
    body: JSON.stringify({ title: 'Nope', date: '2027-01-15', folderId: folder65.id }),
  });
  check('V6.5: guest cannot attach dates (403)', dateCommenterNote.status === 403);

  // File-deletion approvals: manager requests, owner confirms.
  const v65doc = await api(editor, '/api/documents', {
    method: 'POST',
    body: JSON.stringify({ matterId: matter65.id, templateKey: 'blank', title: 'V6.5 Approval Target' }),
  });
  const v65docId = v65doc.body.document?.id;
  check('V6.5: editor creates the target document', v65doc.status === 201 && Boolean(v65docId));

  const ownerBellCreations = await api(owner, '/api/notifications');
  check('V6.5: owner bell holds the creation announcement',
    ownerBellCreations.body.notifications?.some((n) => n.type === 'DOCUMENT_CREATED' && n.message.includes('V6.5 Approval Target')));

  const mgrDel = await api(manager, `/api/documents/${v65docId}`, { method: 'DELETE' });
  check('V6.5: manager document delete answers 202 (request, not deletion)', mgrDel.status === 202 && mgrDel.body.pending === true, JSON.stringify(mgrDel.body));
  // NOTE: per-document GET below manager needs a share (the V6.2 rule), so
  // existence is checked through the manager's eyes (manager and above read
  // everything always).
  const docStillThere = await api(manager, `/api/documents/${v65docId}`);
  check('V6.5: the document survives the manager request', docStillThere.status === 200);
  const mgrDelAgain = await api(manager, `/api/documents/${v65docId}`, { method: 'DELETE' });
  check('V6.5: a second request for the same target is refused (409)', mgrDelAgain.status === 409);

  const ownerBellReq = await api(owner, '/api/notifications');
  check('V6.5: owner bell holds the deletion request',
    ownerBellReq.body.notifications?.some((n) => n.type === 'DELETION_REQUESTED' && n.message.includes('V6.5 Approval Target')));

  const contentInbox = await api(owner, '/api/content-deletion-requests');
  const pendingFileReq = contentInbox.body.pending?.find((r) => r.targetId === v65docId);
  check('V6.5: owner inbox lists the file request with context', Boolean(pendingFileReq) && pendingFileReq.targetType === 'DOCUMENT' && pendingFileReq.requestedBy === 'David Karanja');
  const mgrInbox = await api(manager, '/api/content-deletion-requests');
  check('V6.5: manager cannot see the file inbox (403)', mgrInbox.status === 403);

  const approveFile = await api(owner, `/api/content-deletion-requests/${pendingFileReq.id}`, { method: 'PATCH', body: JSON.stringify({ action: 'approve' }) });
  check('V6.5: owner approves the file deletion', approveFile.status === 200, JSON.stringify(approveFile.body));
  const docGone = await api(manager, `/api/documents/${v65docId}`);
  check('V6.5: the document is gone after approval (404)', docGone.status === 404);
  const mgrBellResolved = await api(manager, '/api/notifications');
  check('V6.5: manager bell holds the approval notice',
    mgrBellResolved.body.notifications?.some((n) => n.type === 'DELETION_RESOLVED' && n.message.includes('V6.5 Approval Target')));

  // Folder branch: manager requests, owner REJECTS, folder stays.
  const v65folder = await api(editor, '/api/folders', { method: 'POST', body: JSON.stringify({ matterId: matter65.id, name: 'V6.5 Folder Target' }) });
  const v65folderId = v65folder.body.folder?.id;
  const mgrFolderDel = await api(manager, `/api/folders/${v65folderId}`, { method: 'DELETE' });
  check('V6.5: manager folder delete answers 202', mgrFolderDel.status === 202);
  const folderInbox = await api(owner, '/api/content-deletion-requests');
  const pendingFolderReq = folderInbox.body.pending?.find((r) => r.targetId === v65folderId);
  check('V6.5: the folder request sits in the inbox', pendingFolderReq?.targetType === 'FOLDER');
  const rejectFolder = await api(owner, `/api/content-deletion-requests/${pendingFolderReq.id}`, { method: 'PATCH', body: JSON.stringify({ action: 'reject' }) });
  check('V6.5: owner rejects the folder deletion', rejectFolder.status === 200);
  const folderStays = await api(editor, '/api/bootstrap');
  const folderStillListed = folderStays.body.clients?.flatMap((c) => c.matters).flatMap((m) => m.folders).some((f) => f.id === v65folderId);
  check('V6.5: the rejected folder still exists', folderStillListed === true);

  // The intake form: public onboarding with an upload.
  const intakeForm = new FormData();
  intakeForm.set('name', 'Jane Wanjiru');
  intakeForm.set('email', 'jane.wanjiru@client.example');
  intakeForm.set('password', 'suite-password-65');
  intakeForm.set('matterTitle', 'Land sale dispute');
  intakeForm.set('details', 'The seller refuses to transfer the title.');
  intakeForm.append('files', new Blob(['suite upload payload'], { type: 'text/plain' }), 'title-deed.txt');
  const intakeRes = await fetch(`${BASE}/api/intake`, { method: 'POST', body: intakeForm });
  const intakeBody = await intakeRes.json().catch(() => ({}));
  check('V6.5: public intake creates the matter (201 + reference)', intakeRes.status === 201 && /^[A-Z]{4}-\d{3}$/.test(intakeBody.reference ?? ''), JSON.stringify(intakeBody));
  check('V6.5: intake reference follows the client-name prefix', intakeBody.reference?.startsWith('JANE'));

  // The duplicate email must be refused — and the route only reads
  // multipart form-data, so the probe sends a real FormData (no files).
  const intakeDup = new FormData();
  intakeDup.set('name', 'Jane Again');
  intakeDup.set('email', 'jane.wanjiru@client.example');
  intakeDup.set('password', 'suite-password-65');
  intakeDup.set('matterTitle', 'Another matter');
  const intakeDupRes = await fetch(`${BASE}/api/intake`, { method: 'POST', body: intakeDup });
  check('V6.5: duplicate intake email refused (409)', intakeDupRes.status === 409);

  const bootAfterIntake = await api(owner, '/api/bootstrap');
  const janeId = bootAfterIntake.body.users?.find((u) => u.email === 'jane.wanjiru@client.example')?.id;
  check('V6.5: Jane exists as a Guest client account', Boolean(janeId));
  const janeBoot = await api(janeId, '/api/bootstrap');
  const janeClients = janeBoot.body.clients ?? [];
  const janeFolder = janeClients[0]?.matters?.[0]?.folders?.[0];
  check('V6.5: Jane sees exactly one client folder', janeClients.length === 1 && janeClients[0].name === 'Jane Wanjiru');
  check('V6.5: her upload sits in the Client Documents folder',
    janeFolder?.name === 'Client Documents' && janeClients[0].matters[0].documents.length === 1 && janeClients[0].matters[0].documents[0].fileName === 'title-deed.txt');

  const janeDocId = janeClients[0]?.matters?.[0]?.documents?.[0]?.id;
  const janeFile = await fetch(`${BASE}/api/documents/${janeDocId}/file`, { headers: { 'x-mmg-user': janeId } });
  check('V6.5: the client downloads their own upload (200)', janeFile.status === 200 && (await janeFile.text()) === 'suite upload payload');
  const editorFile = await api(editor, `/api/documents/${janeDocId}/file`);
  // VERSION 6.10 staff-floor fix: the file route used to demand a share from
  // every staffer; staff read the firm's normal uploads by role now (the
  // upload card sits in their bootstrap, after all).
  check('V6.5: a staffer pulls a drive-visible upload by role (200)', editorFile.status === 200, JSON.stringify({ status: editorFile.status }));

  const ownerBellIntake = await api(owner, '/api/notifications');
  check('V6.5: management bell holds the onboarding notice',
    ownerBellIntake.body.notifications?.some((n) => n.type === 'CLIENT_ONBOARDED' && n.message.includes('Jane Wanjiru')));

  // ── Version 6.6: uploads open in the editor; Make a copy; the audit ──────
  // Edit-as-document: the editor converts Jane's uploaded text file into an
  // editable document in one PATCH. The original bytes must survive.
  const converted = await api(editor, `/api/documents/${janeDocId}`, {
    method: 'PATCH',
    body: JSON.stringify({ content: '<h2>Title Deed — converted by the suite</h2><p>Now editable.</p>', convertedFromUpload: true }),
  });
  check('V6.6: editor converts an upload into an editable document (200)',
    converted.status === 200 && converted.body.document?.content?.includes('Title Deed'), JSON.stringify(converted.body));
  check('V6.6: the converted document keeps its original file name', converted.body.document?.fileName === 'title-deed.txt');
  const convFile = await fetch(`${BASE}/api/documents/${janeDocId}/file`, { headers: { 'x-mmg-user': janeId } });
  check('V6.6: the original bytes still download for the client (unchanged)', convFile.status === 200 && (await convFile.text()) === 'suite upload payload');

  const audit66 = await api(owner, '/api/audit?limit=50');
  check('V6.6: audit records CONVERTED_TO_DOCUMENT naming the original file',
    audit66.body.audit?.some((a) => a.action === 'CONVERTED_TO_DOCUMENT' && (a.detail ?? '').includes('title-deed.txt')));

  // The guards around conversion.
  const badConvert = await api(editor, `/api/documents/${matter65.documents[0].id}`, {
    method: 'PATCH',
    body: JSON.stringify({ content: '<p>x</p>', convertedFromUpload: true }),
  });
  check('V6.6: converting a WRITTEN document is refused (400)', badConvert.status === 400);
  const noContentConvert = await api(editor, `/api/documents/${janeDocId}`, {
    method: 'PATCH',
    body: JSON.stringify({ convertedFromUpload: true }),
  });
  check('V6.6: a conversion without content is refused (400)', noContentConvert.status === 400);
  const guestConvert = await api(guest, `/api/documents/${janeDocId}`, {
    method: 'PATCH',
    body: JSON.stringify({ content: '<p>nope</p>' }),
  });
  check('V6.6: guest cannot write into the document (403)', guestConvert.status === 403);

  // File > Make a copy: one POST carries the text, one audit row names the
  // source, and the owners still hear about every creation (V6.5 rule).
  const copy = await api(editor, '/api/documents', {
    method: 'POST',
    body: JSON.stringify({
      matterId: matter65.id,
      templateKey: 'blank',
      title: 'V6.6 Copy Target (copy)',
      content: '<p>copied body text</p>',
      copyOfTitle: 'V6.6 Copy Target',
      folderId: folder65.id,
    }),
  });
  check('V6.6: Make a copy files the duplicate with its text (201)',
    copy.status === 201 && copy.body.document?.content === '<p>copied body text</p>', JSON.stringify(copy.body));
  const auditCopy = await api(owner, '/api/audit?limit=20');
  check('V6.6: the copy audit names its source document',
    auditCopy.body.audit?.some((a) => a.action === 'CREATED' && a.targetTitle === 'V6.6 Copy Target (copy)' && (a.detail ?? '').includes('copied from')));
  const copyBell = await api(owner, '/api/notifications');
  check('V6.6: the copy announces itself to the owners', copyBell.body.notifications?.some((n) => n.type === 'DOCUMENT_CREATED' && n.message.includes('V6.6 Copy Target')));
  // The too-big guard, then clean the copy up (owner deletes outright).
  const bigCopy = await api(editor, '/api/documents', {
    method: 'POST',
    body: JSON.stringify({ matterId: matter65.id, templateKey: 'blank', title: 'Too big', content: 'x'.repeat(500_001) }),
  });
  check('V6.6: oversized copied content is refused (413)', bigCopy.status === 413);
  await api(owner, `/api/documents/${copy.body.document.id}`, { method: 'DELETE' });

  // ── Version 6.7: the editor's new building blocks survive the server ────
  // Tables, header/footer strips and line spacing are CONTENT — the server
  // must store and return them exactly as TipTap saved them, and the 500 KB
  // ceiling must guard the autosave path, not just document creation.
  const tablePatch = await api(editor, `/api/documents/${matter65.documents[0].id}`, {
    method: 'PATCH',
    body: JSON.stringify({
      content:
        '<table><tbody><tr><th>Item</th><th>Amount</th></tr><tr><td>Filing fees</td><td>KES 12,500</td></tr></tbody></table><div data-doc-header><p>MGG LLP — header strip</p></div><p style="line-height:2">Double-spaced body text.</p>',
    }),
  });
  check('V6.7: table content round-trips through the server (200)',
    tablePatch.status === 200 && tablePatch.body.document?.content?.includes('<table>'), JSON.stringify(tablePatch.body));
  check('V6.7: the header/footer strip travels as ordinary content',
    tablePatch.body.document?.content?.includes('data-doc-header'));
  check('V6.7: line spacing rides on the paragraph style attribute',
    tablePatch.body.document?.content?.includes('line-height'));
  const bigPatch = await api(editor, `/api/documents/${matter65.documents[0].id}`, {
    method: 'PATCH',
    body: JSON.stringify({ content: 'x'.repeat(500_001) }),
  });
  check('V6.7: the autosave path honors the 500 KB ceiling (413)', bigPatch.status === 413);

  // ── Version 6.8: the Gemini assistant's guards ──────────────────────────
  // Every guard here is testable WITHOUT an API key and without touching
  // Google: the cheap gates run before the network. When a key IS
  // configured, the live-path checks are skipped so the suite never burns
  // the firm's free quota.
  const aiProbe = await api(owner, '/api/ai/gemini');
  check('V6.8: GET /api/ai/gemini reports its setup status', typeof aiProbe.body.configured === 'boolean' && typeof aiProbe.body.model === 'string', JSON.stringify(aiProbe.body));
  check('V6.8: status probe names the current free-tier workhorse model', aiProbe.body.model === 'gemini-3.8-flash', aiProbe.body.model);

  const aiDocId = matter65.documents[0].id;
  const guestAi = await api(guest, '/api/ai/gemini', { method: 'POST', body: JSON.stringify({ action: 'summarize', documentId: aiDocId, target: 'whole' }) });
  check('V6.8: guest is refused at the door (403)', guestAi.status === 403, JSON.stringify(guestAi.body));

  const badAction = await api(editor, '/api/ai/gemini', { method: 'POST', body: JSON.stringify({ action: 'recipe', documentId: aiDocId }) });
  check('V6.8: out-of-scope ACTION names are refused (400)', badAction.status === 400);

  const noDoc = await api(editor, '/api/ai/gemini', { method: 'POST', body: JSON.stringify({ action: 'summarize', documentId: 'does-not-exist', target: 'whole' }) });
  check('V6.8: an unknown document is refused (404)', noDoc.status === 404);

  const emptyBrief = await api(editor, '/api/ai/gemini', { method: 'POST', body: JSON.stringify({ action: 'draft', documentId: aiDocId, prompt: '   ' }) });
  check('V6.8: an empty brief is refused (400)', emptyBrief.status === 400);

  const bigBrief = await api(editor, '/api/ai/gemini', { method: 'POST', body: JSON.stringify({ action: 'draft', documentId: aiDocId, prompt: 'x'.repeat(8001) }) });
  check('V6.8: an oversized brief is refused (413)', bigBrief.status === 413, JSON.stringify(bigBrief.body));

  // The applied receipt: when a writer accepts a suggestion (Insert /
  // Replace / a panel answer), the client files this quota-free note and the
  // trail gains the second half of the story — the change it became.
  const applied = await api(editor, '/api/ai/gemini', {
    method: 'POST',
    body: JSON.stringify({ action: 'applied', documentId: aiDocId, mode: 'insert', chars: 214 }),
  });
  check('V6.8: an applied suggestion answers ok without burning quota (200)', applied.status === 200 && applied.body.ok === true, JSON.stringify(applied.body));
  const appliedAudit = await api(owner, '/api/audit');
  const appliedRow = (appliedAudit.body.audit ?? []).find(
    (e) => e.action === 'AI_GEMINI' && (e.detail ?? '').startsWith('applied · insert · 214')
  );
  check('V6.8: the applied receipt lands in the audit trail', Boolean(appliedRow), JSON.stringify(appliedRow ?? {}));
  const guestApplied = await api(guest, '/api/ai/gemini', {
    method: 'POST',
    body: JSON.stringify({ action: 'applied', documentId: aiDocId, mode: 'insert', chars: 5 }),
  });
  check('V6.8: a guest cannot forge an applied receipt (403)', guestApplied.status === 403, JSON.stringify(guestApplied.body));

  if (!aiProbe.body.configured) {
    const notSetUp = await api(editor, '/api/ai/gemini', { method: 'POST', body: JSON.stringify({ action: 'summarize', documentId: aiDocId, target: 'whole' }) });
    check('V6.8: without a key the honest 503 says "not set up"', notSetUp.status === 503 && (notSetUp.body.error ?? '').includes('not set up'), JSON.stringify(notSetUp.body));
    // Eleven rapid calls: the per-user limiter lets ten through (they die at
    // the 503) and walls off the eleventh — protecting the shared free quota.
    const statuses = [];
    for (let i = 0; i < 11; i++) {
      const r = await api(editor, '/api/ai/gemini', { method: 'POST', body: JSON.stringify({ action: 'summarize', documentId: aiDocId, target: 'whole' }) });
      statuses.push(r.status);
    }
    const first429 = statuses.indexOf(429);
    check('V6.8: the per-user rate limit walls off call #11 (429)', first429 !== -1 && statuses.slice(first429).every((s) => s === 429), statuses.join(','));
  } else {
    console.log('SKIP  V6.8 live-path guards (a real key is configured — the suite must not burn quota)');
  }

  // ── Version 6.10: the document's People tab — audience, not directory ────
  // GET /api/documents/[id]/people answers WHO can open ONE document and HOW
  // (role / document-share / folder-share). The editor tab stopped being the
  // firm directory: at a hundred users the audience is a handful of rows.
  // Fresh fixture FIRST — a folder + a normal document inside it — so the
  // audience checks run on a document nobody has been shared yet, and the two
  // share shapes (folder vs direct) can be exercised without touching the
  // seeded shares.
  const folder610 = await api(manager, '/api/folders', { method: 'POST', body: JSON.stringify({ matterId: matter65.id, name: `V610 Audience ${Date.now()}` }) });
  const doc610 = await api(manager, '/api/documents', { method: 'POST', body: JSON.stringify({ matterId: matter65.id, folderId: folder610.body.folder.id, templateKey: 'blank', title: 'V610 Audience Document' }) });
  const folderId610 = folder610.body.folder?.id;
  const docId610 = doc610.body.document?.id;
  check('V6.10: audience fixture ready (folder + document)', Boolean(folderId610 && docId610), JSON.stringify({ folder610: folder610.status, doc610: doc610.status }));

  // The endpoint also answers for a seeded normal document — any status is
  // fine here, the fixture above carries the precise assertions.
  const pplSeeded = await api(owner, `/api/documents/${matter65.documents[0].id}/people`);
  check('V6.10: people endpoint answers for a seeded normal document (200)', pplSeeded.status === 200);

  const pplNormal = await api(owner, `/api/documents/${docId610}/people`);
  check('V6.10: people endpoint answers for a fresh normal document (200)', pplNormal.status === 200, JSON.stringify(pplNormal.body));
  const pn = pplNormal.body.people ?? [];
  check(
    'V6.10: normal audience holds every staff seat by role',
    [owner, owner2, manager, editor].every((id) => pn.find((p) => p.id === id)?.how === 'role'),
    JSON.stringify(pn.map((p) => [p.id, p.how]))
  );
  check('V6.10: an ungranted guest is NOT on a normal audience list', !pn.some((p) => p.id === guest));

  // THE STAFF-FLOOR REGRESSION (the V6.10 discovery): the document GET used
  // to demand a share from EVERY staffer, so an editor who could SEE a normal
  // document in her drive was refused it on open. The share wall is a GUEST
  // rule again; staff below manager read normal documents by role.
  const editorOpens = await api(editor, `/api/documents/${docId610}`);
  check('V6.10 FIX: an editor opens a normal document by role (200)', editorOpens.status === 200, JSON.stringify(editorOpens.body).slice(0, 140));
  const editorPeople = await api(editor, `/api/documents/${docId610}/people`);
  check(
    'V6.10 FIX: an editor lists the audience of a normal document (200, self by role)',
    editorPeople.status === 200 && editorPeople.body.people?.find((p) => p.id === editor)?.how === 'role'
  );
  const guestOpens = await api(guest, `/api/documents/${docId610}`);
  check('V6.10 FIX: an unshared guest still hits the wall on the document itself (403)', guestOpens.status === 403);

  const folderShare610 = await api(owner, '/api/grants', { method: 'POST', body: JSON.stringify({ userId: guest, folderId: folderId610 }) });
  const pplFolder = await api(owner, `/api/documents/${docId610}/people`);
  check('V6.10: a folder share badges the guest "shared via folder"', folderShare610.status === 201 && pplFolder.body.people?.find((p) => p.id === guest)?.how === 'folder-share', JSON.stringify(pplFolder.body.people?.find((p) => p.id === guest)));

  const directShare610 = await api(owner, '/api/grants', { method: 'POST', body: JSON.stringify({ userId: guest, documentId: docId610 }) });
  const pplBoth = await api(owner, `/api/documents/${docId610}/people`);
  const guestRow = pplBoth.body.people?.find((p) => p.id === guest);
  const ownerName = users.find((u) => u.id === owner)?.name;
  check('V6.10: when both shares exist the DIRECT one wins', directShare610.status === 201 && guestRow?.how === 'document-share', JSON.stringify(guestRow));
  check('V6.10: the share row records who authorized it', guestRow?.grantedByName === ownerName && typeof guestRow?.grantId === 'string', JSON.stringify(guestRow));

  // A guest who holds a share may see the audience of the document they can
  // already open — and the list is the document's, not the directory's.
  const pplGuest = await api(guest, `/api/documents/${docId610}/people`);
  check('V6.10: a shared-in guest may see the audience (200)', pplGuest.status === 200);
  check(
    'V6.10: the guest sees themself as document-share and the manager too',
    pplGuest.body.people?.find((p) => p.id === guest)?.how === 'document-share' && pplGuest.body.people?.some((p) => p.id === manager)
  );

  // The confidential note: role seats are MANAGER+ only, and the V6.2
  // section already revoked the editor's grant, so both staff-below and the
  // guest must be OFF the list right now.
  const pplWill0 = await api(owner, `/api/documents/${secretDoc.id}/people`);
  check(
    'V6.10: confidential audience is manager+ by role, nobody below',
    pplWill0.status === 200 &&
      [owner, owner2, manager].every((id) => pplWill0.body.people?.find((p) => p.id === id)?.how === 'role') &&
      !pplWill0.body.people?.some((p) => p.id === editor || p.id === guest),
    JSON.stringify(pplWill0.body.people?.map((p) => [p.id, p.role, p.how]))
  );

  // An ungranted editor/guest cannot even LIST a confidential audience —
  // the same 403 wall the document itself shows them.
  const pplEditorNo = await api(editor, `/api/documents/${secretDoc.id}/people`);
  check('V6.10: ungranted editor cannot list a confidential audience (403)', pplEditorNo.status === 403);
  const pplGuestNo = await api(guest, `/api/documents/${secretDoc.id}/people`);
  check('V6.10: ungranted guest cannot list any audience (403)', pplGuestNo.status === 403);

  // Re-share the confidential note with the editor: the direct share puts her on the
  // audience with the honest badge.
  const willShare610 = await api(owner, '/api/grants', { method: 'POST', body: JSON.stringify({ userId: editor, documentId: secretDoc.id }) });
  const pplWill1 = await api(owner, `/api/documents/${secretDoc.id}/people`);
  check('V6.10: a direct share opens the confidential audience for the editor', willShare610.status === 201 && pplWill1.body.people?.find((p) => p.id === editor)?.how === 'document-share');
  await api(owner, `/api/grants/${willShare610.body.grant.id}`, { method: 'DELETE' });

  // The revoke chain, exactly as the tab performs it (DELETE /api/grants/[id]):
  // direct first — the guest falls back to the folder share — then the
  // folder share, and the guest is off the list entirely.
  await api(owner, `/api/grants/${directShare610.body.grant.id}`, { method: 'DELETE' });
  const pplAfterDirect = await api(owner, `/api/documents/${docId610}/people`);
  check('V6.10: revoking the direct share falls back to folder-share', pplAfterDirect.body.people?.find((p) => p.id === guest)?.how === 'folder-share');
  await api(owner, `/api/grants/${folderShare610.body.grant.id}`, { method: 'DELETE' });
  const pplAfterAll = await api(owner, `/api/documents/${docId610}/people`);
  check('V6.10: revoking the folder share removes the guest entirely', !pplAfterAll.body.people?.some((p) => p.id === guest));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('BATTERY CRASH:', e);
  process.exit(1);
});
