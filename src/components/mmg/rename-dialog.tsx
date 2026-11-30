'use client';

// Rename dialog — one input, one save, no extra decisions. The calling menu
// checks the role gate; the PATCH routes check it again on the server. Matter
// references are never edited here — only the name changes.
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { MmgApiError, renameFolder, renameMatter } from '@/lib/mmg-api';

type RenameDialogProps = {
  userId: string;
  kind: 'folder' | 'matter';
  id: string;
  name: string;
  contextLabel?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRenamed: (nextName: string) => void;
};

export function RenameDialog({ open, name, kind, id, ...rest }: RenameDialogProps) {
  return (
    <Dialog open={open} onOpenChange={rest.onOpenChange}>
      {/* The body is mounted only while open and keyed by the target, so a
          cancelled edit never survives into the next open, and a refreshed
          name resets the input without an effect that writes state. */}
      {open && (
        <RenameDialogBody
          key={`${kind}:${id}:${name}`}
          name={name}
          kind={kind}
          id={id}
          {...rest}
        />
      )}
    </Dialog>
  );
}

function RenameDialogBody({
  userId,
  kind,
  id,
  name,
  contextLabel,
  onOpenChange,
  onRenamed,
}: Omit<RenameDialogProps, 'open'>) {
  const [draft, setDraft] = useState(name);
  const [busy, setBusy] = useState(false);

  const trimmed = draft.trim();
  const saveDisabled = busy || !trimmed || trimmed === name.trim();

  const handleSave = async () => {
    if (saveDisabled) return;
    setBusy(true);
    try {
      if (kind === 'folder') {
        const res = await renameFolder(userId, id, trimmed);
        toast.success('Folder renamed', { description: `"${name}" → "${res.folder.name}"` });
        onRenamed(res.folder.name);
      } else {
        const res = await renameMatter(userId, id, trimmed);
        toast.success('Matter renamed', { description: `"${name}" → "${res.matter.name}"` });
        onRenamed(res.matter.name);
      }
      onOpenChange(false);
    } catch (err) {
      if (err instanceof MmgApiError) {
        toast.error(err.errorText);
      } else {
        toast.error(kind === 'folder' ? 'Failed to rename the folder.' : 'Failed to rename the matter.');
      }
    } finally {
      setBusy(false);
    }
  };

  const label = kind === 'folder' ? 'folder' : 'matter';

  return (
    <DialogContent className="sm:max-w-md">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSave();
        }}
      >
        <DialogHeader>
          <DialogTitle>Rename {label}</DialogTitle>
          <DialogDescription>
            {kind === 'matter'
              ? `Rename the matter${contextLabel ? ` (${contextLabel})` : ''}. Its reference number stays the same.`
              : `Rename the folder${contextLabel ? ` (${contextLabel})` : ''}.`}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1.5 py-4">
          <Label htmlFor={`rename-${kind}-${id}`}>New name</Label>
          <Input
            id={`rename-${kind}-${id}`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            disabled={busy}
            autoComplete="off"
          />
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={saveDisabled} className="gap-2">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Save
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
