// Server-side helper: appends an entry to the audit trail.
// Every mutation flows through here, so every action is logged in one place.
import { db } from '@/lib/db';

export async function writeAudit(
  actorName: string,
  actorRole: number,
  action: string,
  targetTitle: string,
  detail?: string
) {
  await db.auditEntry.create({
    data: { actorName, actorRole, action, targetTitle, detail: detail ?? null },
  });
}
