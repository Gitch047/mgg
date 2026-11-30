'use client';

// Delete CLIENT folder confirmation (Version 6.16) — the dialog behind the
// new three-dot menu on the main parent folders (the top-wall client cards).
// "Delete" here means MOVE TO THE RECYCLE BIN: every folder and every
// document across the client's matters travels as ONE batch, restorable for
// 30 days by any manager or owner. The client's account record and case
// files are untouched — this is the drive tree, not the firm register.
import { useState } from 'react';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { recycleClientFolder, MmgApiError } from '@/lib/mmg-api';

export function DeleteClientFolderDialog({
  userId,
  clientId,
  clientName,
  docCount,
  subfolderCount,
  open,
  onOpenChange,
  onDeleted,
}: {
  userId: string;
  clientId: string;
  clientName: string;
  docCount: number;
  subfolderCount: number;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDeleted: (clientId: string) => void;
}) {
  const [busy, setBusy] = useState(false);

  const handleDelete = async () => {
    setBusy(true);
    try {
      const res = await recycleClientFolder(userId, clientId);
      toast.success('Moved to the Recycle Bin', {
        description: res.message ?? `"${clientName}" was removed from the drive and is restorable for 30 days.`,
      });
      onOpenChange(false);
      onDeleted(clientId);
    } catch (err) {
      if (err instanceof MmgApiError) {
        toast.error(err.errorText);
      } else {
        toast.error('Failed to delete the client folder.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Move the whole "{clientName}" folder to the Recycle Bin?</AlertDialogTitle>
          <AlertDialogDescription>
            A normal delete puts every folder ({subfolderCount}) and every document ({docCount}) filed under this client
            in the Recycle Bin for 30 days. Managers, Owners and Admins can restore the whole folder until then. An Owner
            or Admin can move it to the Secure Bin for 60 days instead. If it is on legal hold, final deletion is
            blocked. The client's account record and case files are not touched.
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
