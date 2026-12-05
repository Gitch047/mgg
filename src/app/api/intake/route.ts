// POST /api/intake — the public CLIENT INTAKE form (Version 6.5).
// No sign-in: this is the firm's front door, reached from /intake. A new
// client fills in who they are, chooses a password, describes what they need
// help with, and may attach documents. The server then does the whole
// onboarding in ONE transaction:
//   1. a Client record (their folder on the wall is named after them),
//   2. their first Matter with a generated reference (JWAN-001 style),
//   3. a "Client Documents" folder inside it,
//   4. their USER account — role 1 GUEST, isClient: true,
//   5. every uploaded file as a read-only file Document in that folder,
//   6. a ResourceGrant so THIS account sees exactly this folder and its
//      contents — nothing else in the drive,
//   7. a bell notification to every manager and owner, plus audit rows.
// The response never hands out a session: the client signs in afterwards
// through the normal door with the email + password they chose here.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { hashPassword } from '@/lib/password';
import { writeAudit } from '@/lib/server-audit';
import { notifyManagement } from '@/lib/notify';
import { INTAKE_TYPE_MESSAGE, isAllowedIntakeFile } from '@/lib/intake-files';
import { classifyUpload } from '@/lib/upload-safety';
import { ensureMatterFeeProfile } from '@/lib/matter-profile';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_FILES = 5;
const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB per file
const MAX_TOTAL_BYTES = 20 * 1024 * 1024; // 20 MB across the whole form

class UploadRejected extends Error {
  constructor(
    readonly fileName: string,
    readonly reason: 'type' | 'mismatch'
  ) {
    super(fileName);
  }
}

// Same generator the matters API uses: first four letters of the client
// name, then the next free number. Checked against EVERY reference with that
// prefix, because the client is brand new — a collision would come from
// another client whose name starts the same way.
function makeReference(clientName: string, existingReferences: string[]): string {
  const letters = clientName.replace(/[^a-zA-Z]/g, '').toUpperCase();
  const prefix = letters.slice(0, 4) || 'MATTER';
  let highest = 0;
  for (const reference of existingReferences) {
    const match = reference.match(new RegExp(`^${prefix}-(\\d+)$`));
    if (match) {
      const number = Number(match[1]);
      if (number > highest) highest = number;
    }
  }
  return `${prefix}-${String(highest + 1).padStart(3, '0')}`;
}

export async function POST(request: Request) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: 'The form could not be read. Please try again.' }, { status: 400 });
  }

  const name = String(form.get('name') ?? '').trim();
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  const password = String(form.get('password') ?? '');
  const matterTitle = String(form.get('matterTitle') ?? '').trim();
  const details = String(form.get('details') ?? '').trim();

  if (!name) return NextResponse.json({ error: 'Please tell us your full name.' }, { status: 400 });
  if (!EMAIL_PATTERN.test(email)) {
    return NextResponse.json({ error: 'Please enter a valid email address.' }, { status: 400 });
  }
  if (password.length < 8) {
    return NextResponse.json({ error: 'Please choose a password of at least 8 characters.' }, { status: 400 });
  }
  if (!matterTitle) {
    return NextResponse.json({ error: 'Please describe what you need help with.' }, { status: 400 });
  }

  // Collect and check the uploads BEFORE touching the database.
  const rawFiles = form.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
  if (rawFiles.length > MAX_FILES) {
    return NextResponse.json({ error: `Please attach at most ${MAX_FILES} documents.` }, { status: 400 });
  }
  let totalBytes = 0;
  for (const file of rawFiles) {
    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json({ error: `"${file.name}" is larger than 5 MB. Please attach a smaller file.` }, { status: 400 });
    }
    // Version 6.13 (production review) — the allowlist re-check. The browser
    // input filters gently; THIS is the authoritative door: a crafted request
    // cannot store an executable, an archive, or anything unnamed in the
    // allowlist as a "document" on the firm's drive.
    if (!isAllowedIntakeFile(file)) {
      return NextResponse.json({ error: `"${file.name}" ${INTAKE_TYPE_MESSAGE}` }, { status: 415 });
    }
    totalBytes += file.size;
  }
  if (totalBytes > MAX_TOTAL_BYTES) {
    return NextResponse.json({ error: 'The documents together are larger than 20 MB. Please attach fewer files.' }, { status: 400 });
  }

  const existingUser = await db.user.findUnique({ where: { email } });
  if (existingUser) {
    return NextResponse.json(
      { error: 'An account with this email already exists. Please sign in instead, or use a different email.' },
      { status: 409 }
    );
  }

  // Read the uploads into base64 now (outside the transaction) so the
  // database work stays quick and deterministic.
  let uploads: Array<{ title: string; fileName: string; fileType: string; fileSize: number; fileData: string }>;
  try {
    uploads = await Promise.all(
      rawFiles.map(async (file) => {
        const raw = Buffer.from(await file.arrayBuffer());
        // v6.36 — real bytes decide the type; browser metadata never does.
        const classified = classifyUpload(file, raw);
        if (!classified.ok) throw new UploadRejected(file.name, classified.reason);
        return {
          title: file.name,
          fileName: file.name,
          fileType: classified.mime,
          fileSize: file.size,
          fileData: raw.toString('base64'),
        };
      })
    );
  } catch (error) {
    if (error instanceof UploadRejected) {
      return NextResponse.json(
        {
          error:
            error.reason === 'mismatch'
              ? `"${error.fileName}" does not match its file type.`
              : `"${error.fileName}" ${INTAKE_TYPE_MESSAGE}`,
        },
        { status: 415 }
      );
    }
    throw error;
  }

  const matterTitleFinal = matterTitle;
  const detailsNote = details ? ` — ${details}` : '';

  const result = await db.$transaction(async (tx) => {
    // 1. The client record. Their wall card is named after them; industry
    // stays empty so the card shows the plain "Client folder" subtitle.
    const client = await tx.client.create({
      data: { name, industry: null },
    });

    // 2. Their first matter, with a globally collision-checked reference.
    const letters = client.name.replace(/[^a-zA-Z]/g, '').toUpperCase();
    const prefix = letters.slice(0, 4) || 'MATTER';
    const clash = await tx.matter.findMany({
      where: { reference: { startsWith: prefix } },
      select: { reference: true },
    });
    const reference = makeReference(client.name, clash.map((m) => m.reference));
    const matter = await tx.matter.create({
      data: { name: matterTitleFinal, reference, clientId: client.id },
    });

    // Version 6.45 — every matter gets its ONE opening fee profile in the same
    // transaction that opens it. The intake form does not know the schedule, so
    // the profile is deliberately blank and the fee screen flags it for
    // configuration. Nothing about the client's legal matter is invented here.
    await ensureMatterFeeProfile(tx, matter.id, { name: 'Client intake form' });

    // 3. The folder every upload lands in — the client's main folder.
    const folder = await tx.folder.create({
      data: { name: 'Client Documents', matterId: matter.id },
    });

    // 4. Their account: a GUEST until the firm promotes them.
    const user = await tx.user.create({
      data: { name, email, role: 1, isClient: true, passwordHash: hashPassword(password) },
    });

    // 5. The uploads become read-only file documents in that folder.
    for (const upload of uploads) {
      await tx.document.create({
        data: {
          title: upload.title,
          content: '',
          templateKey: 'upload',
          matterId: matter.id,
          folderId: folder.id,
          fileName: upload.fileName,
          fileType: upload.fileType,
          fileSize: upload.fileSize,
          fileData: upload.fileData,
        },
      });
    }

    // 6. The share that opens EXACTLY this folder for THIS account — the
    // whole Guest access model in one row.
    await tx.resourceGrant.create({
      data: { userId: user.id, folderId: folder.id, grantedBy: 'Client intake form' },
    });

    return { client, matter, user, folder, uploadCount: uploads.length };
  });

  // 7. Tell the management floor and write the audit story. (Outside the
  // transaction on purpose: a bell row must never roll back the onboarding.)
  await notifyManagement(
    `New client onboarded: ${name} opened matter ${result.matter.reference} "${matterTitleFinal}"${detailsNote} with ${result.uploadCount} document${result.uploadCount === 1 ? '' : 's'}.`,
    'CLIENT_ONBOARDED'
  );
  await writeAudit('MGG Drive', 5, 'ACCOUNT_CREATED', name, `${email} joined as Guest via the client intake form`);
  await writeAudit('MGG Drive', 5, 'CLIENT_ONBOARDED', result.matter.name, `Matter ${result.matter.reference} opened by intake for ${name} — ${result.uploadCount} document${result.uploadCount === 1 ? '' : 's'} attached`);

  return NextResponse.json(
    { ok: true, reference: result.matter.reference, name, email },
    { status: 201 }
  );
}
