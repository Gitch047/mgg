'use client';

// Delete Folder confirmation, rendered inside the three-dot folder menu.
// Version 6.16 — THE RECYCLE BIN: delete means MOVE TO THE BIN, for managers
// and owners alike (the old owner-vs-manager request wording is gone). The
// folder may hold content — its whole subtree travels with it and everything
// is restorable for 30 days. The server re-checks the role gate and refuses
// (403) for anyone below manager.
import { useState } from 'react';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { deleteFolder, MmgApiError } from '@/lib/mmg-api';

export function DeleteFolderDialog({
  userId,
  role: _role,
  folderId,
  folderName,
  onDeleted,
  open: controlledOpen,
  onOpenChange: controlledChange,
}: {
  userId: string;
  role: number;
  folderId: string;
  folderName: string;
  onDeleted: (id: string) => void;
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
      const res = await deleteFolder(userId, folderId);
      if (res.pending) {
        // Legacy wording safety net (the server no longer creates requests).
        toast.success('Delete request sent', {
          description: res.message ?? 'An owner must confirm this deletion. You will get a notification with the decision.',
        });
      } else {
        toast.success('Moved to the Recycle Bin', {
          description: `"${folderName}" was removed from the drive and is restorable for 30 days.`,
        });
        onDeleted(folderId);
      }
      setOpen(false);
    } catch (err) {
      if (err instanceof MmgApiError) {
        toast.error(err.errorText);
      } else {
        toast.error('Failed to delete folder.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      {!isControlled && (
        <AlertDialogTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Delete folder ${folderName}`}
            className="h-5 w-5 text-muted-foreground/70 opacity-0 transition-opacity hover:text-destructive focus-visible:opacity-100 group-hover/row:opacity-100"
            onClick={(e) => e.stopPropagation()}
          >
            <Trash2 className="h-3 w-3" />
          </Button>
        </AlertDialogTrigger>
      )}
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Move "{folderName}" to the Recycle Bin?</AlertDialogTitle>
          <AlertDialogDescription>
            A normal delete puts the folder and everything inside it in the Recycle Bin for 30 days. Managers, Owners and
            Admins can restore it until then. An Owner or Admin can move it to the Secure Bin for 60 days instead. If it
            is on legal hold, final deletion is blocked.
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
