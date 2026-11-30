'use client';

// Version 6.40 — hand a matter to another internal advocate. This changes
// access and fee-editing rights, not the fixed matter reference. Managers,
// owners and admin only; the server checks again and audits the handover.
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
import { Label } from '@/components/ui/label';
import { Loader2, UserRoundCog } from 'lucide-react';
import { toast } from 'sonner';
import { assignMatterResponsibleUser, MmgApiError } from '@/lib/mmg-api';
import type { LexUser } from '@/lib/mmg-types';

export function MatterResponsibleDialog({
  userId,
  matterId,
  matterName,
  matterReference,
  currentResponsibleUserId,
  users,
  open,
  onOpenChange,
  onAssigned,
}: {
  userId: string;
  matterId: string;
  matterName: string;
  matterReference: string;
  currentResponsibleUserId: string | null;
  users: LexUser[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAssigned: () => void;
}) {
  const [selected, setSelected] = useState(currentResponsibleUserId ?? '');
  const [busy, setBusy] = useState(false);
  const internalUsers = users.filter((candidate) => !candidate.isClient && candidate.role > 1);

  const save = async () => {
    setBusy(true);
    try {
      await assignMatterResponsibleUser(userId, matterId, selected || null);
      const next = internalUsers.find((candidate) => candidate.id === selected)?.name;
      toast.success(next ? `Responsible advocate set to ${next}.` : 'Responsible advocate cleared.');
      onOpenChange(false);
      onAssigned();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not update the responsible advocate.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setSelected(currentResponsibleUserId ?? '');
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserRoundCog className="h-4 w-4 text-primary" />
            Responsible advocate
          </DialogTitle>
          <DialogDescription>
            {matterName} ({matterReference}). This person sees the matter and may edit its fee estimate. The reference stays fixed.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5 py-2">
          <Label htmlFor={`responsible-${matterId}`}>Internal advocate</Label>
          <select
            id={`responsible-${matterId}`}
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
            disabled={busy}
            className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
          >
            <option value="">Unassigned</option>
            {internalUsers.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>{candidate.name}</option>
            ))}
          </select>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={() => void save()} disabled={busy} className="gap-2">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
