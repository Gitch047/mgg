'use client';

// Delete confirmation + API call, shared by the drive grid and the editor danger zone.
// The button renders only for managers and owners; the server enforces it again.
// Version 6.16 — the RECYCLE BIN: both roles move the document to the bin,
// restorable for 30 days. The old owner-vs-manager request wording is gone.
import { useState } from 'react';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { deleteDocument, MmgApiError } from '@/lib/mmg-api';
import { cn } from '@/lib/utils';

export function DeleteDocumentDialog({
  userId,
  role: _role,
  docId,
  docTitle,
  onDeleted,
  variant = 'icon',
  className,
  open: controlledOpen,
  onOpenChange: controlledChange,
}: {
  userId: string;
  role: number;
  docId: string;
  docTitle: string;
  onDeleted: (id: string, title: string) => void;
  variant?: 'icon' | 'full';
  className?: string;
  // Controlled mode (three-dot menus): no trigger, open state managed outside.
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
}) {
  const [innerOpen, setInnerOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? (controlledOpen as boolean) : innerOpen;
  const setOpen = (o: boolean) => {
    setInnerOpen(o);
    controlledChange?.(o);
  };

  const handleDelete = async () => {
    setBusy(true);
    try {
      const res = await deleteDocument(userId, docId);
      if (res.pending) {
        // Legacy wording safety net (the server no longer creates requests).
        toast.success('Delete request sent', {
          description: res.message ?? 'An owner must confirm this deletion. You will get a notification with the decision.',
        });
      } else {
        toast.success('Moved to the Recycle Bin', {
          description: `"${docTitle}" was removed from the drive and is restorable for 30 days.`,
        });
        onDeleted(docId, docTitle);
      }
      setOpen(false);
    } catch (err) {
      if (err instanceof MmgApiError) {
        toast.error(err.errorText);
      } else {
        toast.error('Failed to delete document.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      {!isControlled && (
        <AlertDialogTrigger asChild>
          {variant === 'icon' ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Delete ${docTitle}`}
              className={cn('h-8 w-8 text-muted-foreground hover:text-destructive', className)}
              onClick={(e) => e.stopPropagation()}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          ) : (
            <Button
              variant="outline"
              className={cn('w-full gap-2 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive', className)}
            >
              <Trash2 className="h-4 w-4" />
              Delete document
            </Button>
          )}
        </AlertDialogTrigger>
      )}
      <AlertDialogContent
        // Same React-portal rule as the move dialog: this alert is a component
        // child of the document Card, so inner clicks must not bubble up to the
        // Card's onClick (they would open the document behind the dialog).
        onClick={(e) => e.stopPropagation()}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>Move "{docTitle}" to the Recycle Bin?</AlertDialogTitle>
          <AlertDialogDescription>
            A normal delete puts the document in the Recycle Bin for 30 days. Managers, Owners and Admins can restore it
            until then. An Owner or Admin can move it to the Secure Bin for 60 days instead. If it is on legal hold,
            final deletion is blocked.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={busy}
            className="bg-destructive text-white hover:bg-destructive/90"
            onClick={(e) => {
              e.preventDefault();
              void handleDelete();
            }}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
            Move to Recycle Bin
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
