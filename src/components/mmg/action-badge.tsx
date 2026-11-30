'use client';

// Audit action badges — low-saturation, green / amber / gray family only (no blue).
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

const ACTION_STYLES: Record<string, string> = {
  CREATED: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  UPDATED: 'bg-emerald-50 text-emerald-700 border-emerald-100',
  RENAMED: 'bg-amber-100 text-amber-800 border-amber-200',
  DELETED: 'bg-red-100 text-red-800 border-red-200',
  VIEWED: 'bg-stone-100 text-stone-600 border-stone-200',
  ROLE_CHANGED: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  // Structure actions — greener for creating, redder for removing, amber for moving.
  CREATED_MATTER: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  CREATED_FOLDER: 'bg-emerald-50 text-emerald-700 border-emerald-100',
  DELETED_FOLDER: 'bg-red-50 text-red-700 border-red-100',
  MOVED: 'bg-amber-50 text-amber-700 border-amber-100',
  // Guest share actions — same family: granting is a "create", revoking a "remove".
  ACCESS_GRANTED: 'bg-emerald-50 text-emerald-700 border-emerald-100',
  ACCESS_REVOKED: 'bg-red-50 text-red-700 border-red-100',
  // Outside brief invitations — neutral stone: inviting is a share, accepting
  // just records that the guest claimed the account.
  OUTSIDE_USER_INVITED: 'bg-stone-100 text-stone-600 border-stone-200',
  OUTSIDE_USER_ACCEPTED: 'bg-stone-100 text-stone-700 border-stone-200',
  // Version 6.6 — an uploaded file became an editable document (original kept).
  CONVERTED_TO_DOCUMENT: 'bg-amber-50 text-amber-800 border-amber-200',
  // Version 6.15 — drag-and-drop uploads: greener for the per-file rows and
  // the one batch headline, same emerald family as CREATED.
  UPLOADED_FILE: 'bg-emerald-50 text-emerald-700 border-emerald-100',
  UPLOADED_FILES: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  // Version 6.21 — a billing row corrected in place (amber, like RENAMED).
  BILLING_ENTRY_EDITED: 'bg-amber-50 text-amber-800 border-amber-200',
  // Secure Bin / legal hold — amber for the move, green for a restore,
  // stone for a blocked purge, red for the final removal.
  MOVED_TO_SECURE_BIN: 'bg-amber-100 text-amber-800 border-amber-200',
  RESTORED_SECURE_BATCH: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  PURGE_BLOCKED_LEGAL_HOLD: 'bg-stone-200 text-stone-800 border-stone-300',
  PURGED_SECURE_BATCH: 'bg-red-100 text-red-800 border-red-200',
  // Calendar date deletions — amber while waiting, green for a restore,
  // red for the approved final delete.
  CALENDAR_DATE_RECYCLED: 'bg-amber-100 text-amber-800 border-amber-200',
  RESTORED_CALENDAR_EVENT: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  CALENDAR_DELETE_RESTORE_APPROVED: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  CALENDAR_DELETE_APPROVED: 'bg-red-100 text-red-800 border-red-200',
};

const ACTION_LABELS: Record<string, string> = {
  OUTSIDE_USER_INVITED: 'Outside user invited',
  OUTSIDE_USER_ACCEPTED: 'Outside user accepted',
};

export function ActionBadge({ action, className }: { action: string; className?: string }) {
  return (
    <Badge variant="outline" className={cn('text-[10px] font-medium tracking-wide', ACTION_STYLES[action] ?? ACTION_STYLES.VIEWED, className)}>
      {ACTION_LABELS[action] ?? action}
    </Badge>
  );
}
