// POST /api/drive/upload — the server half of drag-and-drop / Upload (v6.15).
//
// The browser pre-checks every file before showing the destination dialog, but
// THAT IS A KINDNESS, NOT A DOOR. This route is the authoritative re-check:
// session, edit floor, type allowlist, per-file cap, matter/folder ownership,
// and the soft-delete state of the destination. One request carries ONE file;
// the client loops over a drop and closes the batch with /drive/upload-summary
// (one bell row) after the last file lands.
//
// The file bytes are stored as base64 on the Document row — the same shape the
// public intake form has used since v6.5 — so no schema change is needed.
// Every successful file writes an UPLOADED_FILE audit row here; the single
// human-readable batch headline is written by upload-summary.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canEditFloor } from '@/lib/acl';
import { canAccessMatter } from '@/lib/matter-access';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { driveUploadProblem, driveUploadProblemMessage } from '@/lib/drive-upload';
import { classifyUpload } from '@/lib/upload-safety';

export async function POST(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canEditFloor(user.role)) {
    return NextResponse.json(
      { error: `You don't have access to upload documents yet. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: 'The file could not be read. Please try again.' }, { status: 400 });
  }

  const file = form.get('file');
  const matterId = typeof form.get('matterId') === 'string' ? (form.get('matterId') as string) : '';
  const rawFolderId = form.get('folderId');
  const folderId = typeof rawFolderId === 'string' && rawFolderId.length > 0 ? rawFolderId : null;
  const rawRenameTo = form.get('renameTo');
  const renameTo = typeof rawRenameTo === 'string' ? rawRenameTo.trim() : '';

  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ error: 'Choose a document to upload.' }, { status: 400 });
  }
  if (!matterId) return NextResponse.json({ error: 'matterId is required' }, { status: 400 });

  // A rename may change the human name, never the vetted file type. Keep the
  // original extension so the byte-level allowlist still means the same thing.
  const dot = file.name.lastIndexOf('.');
  const originalExtension = dot > 0 ? file.name.slice(dot) : '';
  let finalName = file.name;
  if (renameTo) {
    const suppliedDot = renameTo.lastIndexOf('.');
    const suppliedExtension = suppliedDot > 0 ? renameTo.slice(suppliedDot) : '';
    if (suppliedExtension && suppliedExtension.toLowerCase() !== originalExtension.toLowerCase()) {
      return NextResponse.json(
        { error: `Keep the ${originalExtension || 'original'} file type when renaming this document.` },
        { status: 400 }
      );
    }
    const baseName = suppliedExtension ? renameTo.slice(0, suppliedDot) : renameTo;
    finalName = `${baseName}${originalExtension}`.trim();
  }

  // The same allowlist and cap the browser pre-check uses (drive-upload.ts).
  const problem = driveUploadProblem(file);
  if (problem) {
    return NextResponse.json(
      { error: `"${file.name}" ${driveUploadProblemMessage(problem)}` },
      { status: problem === 'too-large' ? 413 : 415 }
    );
  }

  const matter = await db.matter.findUnique({
    where: { id: matterId },
    include: { client: { select: { name: true, deletedAt: true } } },
  });
  if (!matter || matter.client.deletedAt) {
    return NextResponse.json({ error: 'Matter not found' }, { status: 404 });
  }
  if (!(await canAccessMatter(user, matter.id))) {
    return NextResponse.json({ error: 'You do not have access to this matter.' }, { status: 403 });
  }

  let folderName: string | null = null;
  if (folderId !== null) {
    const folder = await db.folder.findUnique({ where: { id: folderId } });
    if (!folder || folder.deletedAt) {
      return NextResponse.json({ error: 'Folder not found' }, { status: 404 });
    }
    if (folder.matterId !== matterId) {
      return NextResponse.json({ error: 'The target folder belongs to a different matter.' }, { status: 400 });
    }
    folderName = folder.name;
  }

  // v6.36 — the browser's file.type is NEVER authoritative. Verify the real
  // bytes, agree on an exact extension→MIME mapping, and store that mapping.
  const rawBytes = Buffer.from(await file.arrayBuffer());
  const classified = classifyUpload(file, rawBytes);
  if (!classified.ok) {
    return NextResponse.json(
      {
        error:
          classified.reason === 'mismatch'
            ? `"${file.name}" does not match its file type. Please upload a genuine ${file.name.split('.').pop()?.toUpperCase() ?? 'document'} file.`
            : `"${file.name}" ${driveUploadProblemMessage('type')}`,
      },
      { status: 415 }
    );
  }
  const bytes = rawBytes.toString('base64');
  const doc = await db.document.create({
    data: {
      title: finalName,
      content: '',
      templateKey: 'upload',
      matterId: matter.id,
      folderId,
      fileName: finalName,
      fileType: classified.mime,
      fileSize: file.size,
      fileData: bytes,
    },
    include: { matter: { include: { client: true } } },
  });

  await writeAudit(
    user.name,
    user.role,
    'UPLOADED_FILE',
    doc.title,
    `${file.size.toLocaleString('en-US')} bytes · ${folderName ? `folder ${folderName} · ` : ''}${matter.reference} — ${matter.client.name}${finalName !== file.name ? ` · renamed from "${file.name}"` : ''}`
  );

  return NextResponse.json({ document: doc }, { status: 201 });
}
