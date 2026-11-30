'use client';

// New Folder dialog — Version 6.4: SCOPE-AWARE, FOLDER-FIRST.
// Where you stand decides what "New Folder" means:
//   - At the top of the drive: a top-level folder is always named after the
//     CLIENT, so the dialog asks for the client's name (+ optional industry)
//     and managers/owners only — starting a client is a business decision on
//     the manager key. The client's hidden first case file (matter) is opened
//     automatically; the wall lands inside the new client folder.
//   - Inside a client folder or a subfolder: the dialog asks for ONE name and
//     files the new subfolder exactly where you stand (editors and above —
//     the same floor that may edit documents).
// The server re-checks every gate; the matter layer stays invisible here.
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { FolderPlus, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { canEditFloor, canManageAccess } from '@/lib/acl';
import { createClient, createFolder, createMatter, MmgApiError } from '@/lib/mmg-api';
import type { LexClient, LexFolder, LexUser } from '@/lib/mmg-types';
import { cn } from '@/lib/utils';

export function NewFolderDialog({
  user,
  clients,
  users,
  lockedClientId,
  lockedMatterId,
  lockedFolderId,
  onCreated,
  onClientFolderCreated,
}: {
  user: LexUser;
  clients: LexClient[];
  users: LexUser[];
  lockedClientId: string | null;
  lockedMatterId: string | null;
  lockedFolderId: string | null;
  onCreated: (folder: LexFolder) => void;
  // Fires after a brand-new client folder was created at the top, so the
  // wall can land inside it.
  onClientFolderCreated?: (clientId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  // Inline new-client fields (top-level path, managers and owners only).
  const [newClientName, setNewClientName] = useState('');
  const [newClientIndustry, setNewClientIndustry] = useState('');
  const [responsibleUserId, setResponsibleUserId] = useState(user.id);

  const internalUsers = users.filter((candidate) => !candidate.isClient && candidate.role > 1);
  const atRoot = !lockedClientId;
  const inSubfolder = !!lockedFolderId;
  // Editors may organize INSIDE folders; opening a CLIENT needs the manager key.
  const allowed = atRoot ? canManageAccess(user.role) : canEditFloor(user.role);

  // The matter that will host a subfolder created where we stand: the folder
  // we are inside decides it; at the client level the client's first matter
  // hosts it (invisible in the folder-first view, so the choice is safe).
  const hostMatterId = inSubfolder
    ? (lockedMatterId ?? '')
    : (clients.find((c) => c.id === lockedClientId)?.matters[0]?.id ?? '');

  const handleCreate = async () => {
    if (atRoot) {
      if (!newClientName.trim()) {
        toast.error('Give the client folder a name.');
        return;
      }
      setBusy(true);
      try {
        // Client first, then its hidden first matter ("General"), so documents
        // and subfolders have somewhere to live from the very first minute.
        const clientRes = await createClient(user.id, {
          name: newClientName.trim(),
          ...(newClientIndustry.trim() ? { industry: newClientIndustry.trim() } : {}),
        });
        await createMatter(user.id, {
          clientId: clientRes.client.id,
          name: 'General',
          responsibleUserId,
        });
        toast.success('Client folder created', {
          description: `“${clientRes.client.name}” is ready — you are standing inside it.`,
        });
        setOpen(false);
        setNewClientName('');
        setNewClientIndustry('');
        onClientFolderCreated?.(clientRes.client.id);
      } catch (err) {
        if (err instanceof MmgApiError) {
          toast.error(err.errorText);
        } else {
          toast.error('Failed to create the client folder.');
        }
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!name.trim()) {
      toast.error('Give the folder a name.');
      return;
    }
    if (!hostMatterId) {
      toast.error('This client has no case file yet — ask a manager or owner to set it up.');
      return;
    }
    setBusy(true);
    try {
      const body: { matterId: string; name: string; parentId?: string } = {
        matterId: hostMatterId,
        name: name.trim(),
      };
      if (inSubfolder && lockedFolderId) body.parentId = lockedFolderId;
      const res = await createFolder(user.id, body);
      toast.success('Folder created', { description: `“${res.folder.name}” is ready to file documents into.` });
      setOpen(false);
      setName('');
      onCreated({
        id: res.folder.id,
        name: res.folder.name,
        matterId: res.folder.matterId,
        parentId: res.folder.parentId,
        createdAt: new Date().toISOString(),
      });
    } catch (err) {
      if (err instanceof MmgApiError) {
        toast.error(err.errorText);
      } else {
        toast.error('Failed to create the folder.');
      }
    } finally {
      setBusy(false);
    }
  };

  const createDisabled = atRoot ? busy || !newClientName.trim() : busy || !name.trim();

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!allowed) return;
        setOpen(o);
        if (o) {
          setName('');
          setResponsibleUserId(user.id);
        }
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={allowed ? -1 : 0} className={cn('inline-block', !allowed && 'cursor-not-allowed')}>
            <DialogTrigger asChild>
              <Button
                disabled={!allowed}
                variant="outline"
                className={cn('gap-2', !allowed && 'pointer-events-none')}
                aria-describedby={allowed ? undefined : 'new-folder-gate'}
              >
                <FolderPlus className="h-4 w-4" />
                New Folder
              </Button>
            </DialogTrigger>
          </span>
        </TooltipTrigger>
        {!allowed && (
          <TooltipContent side="bottom" className="max-w-xs text-xs">
            {atRoot
              ? 'Starting a client folder needs manager or owner access.'
              : 'You don’t have access to create folders yet. Organizing tools require editor permissions.'}
          </TooltipContent>
        )}
      </Tooltip>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{atRoot ? 'New client folder' : 'New subfolder'}</DialogTitle>
          <DialogDescription>
            {atRoot
              ? 'A top-level folder is always named after the client. Managers and owners only.'
              : 'The subfolder is filed exactly where you are standing.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {atRoot ? (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="new-folder-client-name">Client name</Label>
                <Input
                  id="new-folder-client-name"
                  value={newClientName}
                  onChange={(e) => setNewClientName(e.target.value)}
                  placeholder="e.g. Rift Valley Builders Ltd"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="new-folder-client-industry">Industry (optional)</Label>
                <Input
                  id="new-folder-client-industry"
                  value={newClientIndustry}
                  onChange={(e) => setNewClientIndustry(e.target.value)}
                  placeholder="e.g. Construction"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="new-client-responsible">Responsible advocate</Label>
                <select
                  id="new-client-responsible"
                  value={responsibleUserId}
                  onChange={(e) => setResponsibleUserId(e.target.value)}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                >
                  {internalUsers.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.name}{candidate.id === user.id ? ' (you)' : ''}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">
                  This person can see the matter and edit its fee estimate. The folder card appears on the wall named after the client; a first case file opens in the background.
                </p>
              </div>
            </>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="new-folder-name">Folder name</Label>
              <Input
                id="new-folder-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Pleadings"
              />
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void handleCreate()} disabled={createDisabled} className="gap-2">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FolderPlus className="h-4 w-4" />}
            {atRoot ? 'Create client folder' : 'Create folder'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
