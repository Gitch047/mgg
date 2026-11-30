// SERVER-ONLY: the single door both file routes use — Version 6.24.
//
// GET /api/documents/[id]/file (download) and GET /api/documents/[id]/view
// (inline PDF reader) must enforce *identical* rules. Keeping the checks in
// one helper means adding a new read path can never quietly bypass the
// marker-only wall, the folder-share walk or the recycle bin.
//
// Order matters and is inherited from the original download route:
//   session → document exists → not recycled → has bytes → marker-only wall
//   → below-manager share walk (guests need a share) → bytes.

import { db } from '@/lib/db';
import { ADMIN, MANAGER } from '@/lib/acl';
import { getUserFromRequest } from '@/lib/server-auth';
import { canAccessDocumentMatter } from '@/lib/matter-access';

type FileDoc = {
  fileName: string;
  fileType: string | null;
  fileSize: number | null;
  fileData: string;
};

export type FileAccessResult =
  | { ok: true; doc: FileDoc; bytes: Buffer }
  | { ok: false; status: number; error: string };

const SELECT = {
  fileName: true,
  fileType: true,
  fileSize: true,
  fileData: true,
  isConfidential: true,
  confidentialById: true,
  folderId: true,
  matterId: true,
  deletedAt: true,
} as const;

export async function readUploadedFile(request: Request, id: string): Promise<FileAccessResult> {
  const user = await getUserFromRequest(request);
  if (!user) {
    return { ok: false, status: 401, error: 'Your session has expired. Please sign in again.' };
  }

  const doc = await db.document.findUnique({ where: { id }, select: SELECT });
  if (!doc) return { ok: false, status: 404, error: 'Document not found' };
  // The Recycle Bin hides content from every read path, downloads included.
  if (doc.deletedAt) return { ok: false, status: 404, error: 'Document not found' };
  const { fileName, fileData } = doc;
  if (!fileName || !fileData) {
    return { ok: false, status: 404, error: 'This document was written in the editor — there is no file to read.' };
  }

  // Version 6.17 — the marker-only wall, ahead of every other rule. While the
  // mark is on, the marker and the admin are the only readers; everyone else
  // gets the same 404 the drive list gives them.
  if (doc.isConfidential && doc.confidentialById !== user.id && user.role !== ADMIN) {
    return { ok: false, status: 404, error: 'Document not found' };
  }

  if (user.role < MANAGER) {
    // Version 6.40 — the same matter-access door as the document GET. This
    // closes the old gap where an expired direct grant still opened a file.
    if (!(await canAccessDocumentMatter(user, { matterId: doc.matterId }))) {
      return { ok: false, status: 403, error: 'This matter has not been shared with you yet.' };
    }
  }

  return {
    ok: true,
    doc: { fileName, fileType: doc.fileType, fileSize: doc.fileSize, fileData },
    bytes: Buffer.from(fileData, 'base64'),
  };
}

// A file name is always quoted into a header. Strip quotes and control
// characters so a crafted upload name cannot break out of the header.
export function safeFileName(name: string): string {
  return name.replace(/["\r\n\t]/g, '').slice(0, 240);
}
