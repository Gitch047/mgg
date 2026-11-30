// POST /api/documents — create a document from a template.
// Gate: canEditFloor(user.role) — editors and above.
// Version 6.6 — the body may carry `content` (HTML) with an optional
// `copyOfTitle`: this is how File > Make a copy duplicates a document with
// its text intact in ONE audited step (a plain template creation never
// sends content). Editors could already write arbitrary HTML into an
// existing document via PATCH, so this adds no new capability — just a
// cleaner audit row. CONFIDENTIAL (Version 6.2): the body may carry
// isConfidential: true — accepted only from managers and owners
// (canToggleConfidential), the same key that guards flipping the flag
// afterwards. Anyone else's request is created WITHOUT the flag, silently,
// so a lesser role can never mark a document by sneaking the field in.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canEditFloor, canToggleConfidential } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { getTemplate } from '@/lib/templates';
import { notifyOwners, notifyActor } from '@/lib/notify';
import { canAccessMatter } from '@/lib/matter-access';

export async function POST(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  if (!canEditFloor(user.role)) {
    return NextResponse.json(
      { error: `You don't have access to create documents yet. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const matterId = typeof body?.matterId === 'string' ? body.matterId : null;
  const templateKey = typeof body?.templateKey === 'string' ? body.templateKey : 'blank';
  const requestedTitle = typeof body?.title === 'string' && body.title.trim().length > 0 ? body.title.trim() : null;
  // Optional: which folder inside the matter receives the document.
  // Absent or null = the matter root (exactly how Week 1 behaved).
  const folderId = typeof body?.folderId === 'string' && body.folderId.length > 0 ? body.folderId : null;
  // Version 6.6 — Make a copy: explicit content overrides the template body.
  // Capped so one request cannot balloon the SQLite row unreasonably.
  const rawContent = typeof body?.content === 'string' ? body.content : null;
  const copiedContent = rawContent !== null && rawContent.length > 0 && rawContent.length <= 500_000 ? rawContent : null;
  const copyOfTitle = typeof body?.copyOfTitle === 'string' && body.copyOfTitle.trim().length > 0 ? body.copyOfTitle.trim() : null;
  if (rawContent !== null && copiedContent === null) {
    return NextResponse.json({ error: 'The copied content is too large to file (the limit is 500 KB of text).' }, { status: 413 });
  }

  if (!matterId) return NextResponse.json({ error: 'matterId is required' }, { status: 400 });

  const matter = await db.matter.findUnique({ where: { id: matterId }, include: { client: true } });
  // v6.36 — a recycled client's matter is not a filing destination.
  if (!matter || matter.client.deletedAt) return NextResponse.json({ error: 'Matter not found' }, { status: 404 });
  if (!(await canAccessMatter(user, matter.id))) {
    return NextResponse.json({ error: 'You do not have access to this matter.' }, { status: 403 });
  }

  // The folder must exist AND belong to the matter being filed into —
  // a document can never reach into another matter's folder tree.
  let folderName: string | null = null;
  if (folderId !== null) {
    const folder = await db.folder.findUnique({ where: { id: folderId } });
    if (!folder || folder.deletedAt) return NextResponse.json({ error: 'Folder not found' }, { status: 404 });
    if (folder.matterId !== matterId) {
      return NextResponse.json({ error: 'The target folder belongs to a different matter.' }, { status: 400 });
    }
    folderName = folder.name;
  }

  const template = getTemplate(templateKey);
  const title = requestedTitle ?? template.defaultTitle;

  // CONFIDENTIAL (rewritten in 6.17): marking stays a manager/owner/admin
  // decision (canToggleConfidential), and the marker's id is recorded — the
  // single key that opens the document from then on.
  const wantsConfidential = body?.isConfidential === true && canToggleConfidential(user.role);

  const doc = await db.document.create({
    data: {
      title,
      content: copiedContent ?? template.content,
      templateKey: template.key,
      matterId: matter.id,
      folderId,
      isConfidential: wantsConfidential,
      confidentialById: wantsConfidential ? user.id : null,
    },
    include: { matter: { include: { client: true } } },
  });

  const detail = copiedContent
    ? `copied from "${copyOfTitle ?? 'an existing document'}"${folderName ? ` into folder ${folderName}` : ''}`
    : folderName
      ? `from template ${template.key} into folder ${folderName}`
      : `from template ${template.key}`;
  await writeAudit(user.name, user.role, 'CREATED', doc.title, detail);
  if (wantsConfidential) {
    await writeAudit(user.name, user.role, 'MARKED_CONFIDENTIAL', doc.title, 'Document created with the confidential mark — visible ONLY to its marker and the administrator');
  }

  // Version 6.5 — every document created is announced to the owners (the
  // bell). Version 6.17 — the creator hears their own action too ("You …").
  await notifyOwners(
    `${user.name} created the document "${doc.title}" in ${matter.reference} — ${matter.client.name}.`,
    'DOCUMENT_CREATED',
    user.id
  );
  await notifyActor(
    user.id,
    `You created the document "${doc.title}" in ${matter.reference} — ${matter.client.name}.`,
    'DOCUMENT_CREATED'
  );

  return NextResponse.json({ document: doc }, { status: 201 });
}
