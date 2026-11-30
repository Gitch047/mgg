'use client';

// "Your Access" card — a plain-language summary of what the signed-in user can
// do with the open document. Capabilities are computed from the same shared
// permission functions the server enforces; nothing here exposes internals.
import { Card, CardContent } from '@/components/ui/card';
import { Check, X } from 'lucide-react';
import { canComment, canDeleteDocument, canEditDocument, canManageAccess, canSeeBilling } from '@/lib/acl';
import { cn } from '@/lib/utils';

export function AccessSummary({ role, isConfidential }: { role: number; isConfidential: boolean }) {
  const rows: { label: string; allowed: boolean }[] = [
    { label: 'Read documents', allowed: canComment(role) },
    { label: 'Edit documents', allowed: canEditDocument(role, isConfidential) },
    { label: 'See billing', allowed: canSeeBilling(role) },
    { label: 'Delete documents', allowed: canDeleteDocument(role) },
    { label: 'Manage access levels', allowed: canManageAccess(role) },
  ];

  const confidentialNote = isConfidential && !canEditDocument(role, true);

  return (
    <Card>
      <CardContent className="p-4">
        <h3 className="text-sm font-semibold">Your Access</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">What you can do with this document.</p>
        <ul className="mt-3 space-y-2">
          {rows.map((row) => (
            <li key={row.label} className="flex items-center gap-2.5">
              <span
                aria-hidden
                className={cn(
                  'flex h-4 w-4 shrink-0 items-center justify-center rounded-full',
                  row.allowed ? 'bg-emerald-100 text-emerald-700' : 'bg-stone-100 text-stone-400'
                )}
              >
                {row.allowed ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
              </span>
              <span className={cn('text-sm', row.allowed ? 'text-foreground' : 'text-muted-foreground')}>{row.label}</span>
              <span className="sr-only">{row.allowed ? 'Allowed' : 'Not allowed'}</span>
            </li>
          ))}
        </ul>
        {confidentialNote && (
          <p className="mt-3 border-t pt-2.5 text-xs text-amber-800">
            A confidential document is visible only to the person who marked it — and the administrator.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
