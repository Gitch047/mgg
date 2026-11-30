// v6.36 — the marker-only wall must not be defeated through the audit feed.
// Audit rows are firm history and stay visible to management, but the TITLE of
// a document that is currently marked confidential is only for the marker and
// the admin. Everywhere else it is replaced by a neutral label.

import { db } from '@/lib/db';
import { ADMIN } from '@/lib/acl';

type AuditLike = {
  targetTitle: string;
  detail: string | null;
};

const REDACTION = '[confidential document]';

export async function redactConfidentialAudit<T extends AuditLike>(
  rows: T[],
  viewer: { id: string; role: number }
): Promise<T[]> {
  if (rows.length === 0) return rows;
  if (viewer.role === ADMIN) return rows;

  const marked = await db.document.findMany({
    where: { isConfidential: true },
    select: { title: true, confidentialById: true },
  });
  const hidden = marked.filter((doc) => doc.confidentialById !== viewer.id);
  if (hidden.length === 0) return rows;

  return rows.map((row) => {
    let targetTitle = row.targetTitle;
    let detail = row.detail;
    let changed = false;
    for (const doc of hidden) {
      const title = doc.title.trim();
      if (!title) continue;
      if (targetTitle === title || targetTitle.includes(title)) {
        targetTitle = targetTitle.split(title).join(REDACTION);
        changed = true;
      }
      if (detail?.includes(title)) {
        detail = detail.split(title).join(REDACTION);
        changed = true;
      }
    }
    return changed ? { ...row, targetTitle, detail } : row;
  });
}
