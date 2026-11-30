'use client';

// New Document dialog — Version 6.17: FILE INTO WHERE YOU STAND, OR WHERE YOU
// NAME. The destination is a three-way choice:
//   - "This folder" (default) — exactly where you are standing, the 6.4
//     behaviour every existing user knows;
//   - "Another existing folder" — an indented picker across the case file;
//   - "A new folder" — the user NAMES the folder; it is find-or-created at
//     save time (under where you stand, or under a picked parent) and the
//     document is filed inside it. Users are no longer restricted to folders
//     that already exist — the same primitive the upload flow uses
//     (/api/folders/ensure: typing an existing name reuses that folder, it
//     never duplicates).
// The template picker, the optional title and the manager-only confidential
// switch stay. The server re-checks every rule, including that the folder
// belongs to the document's matter.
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { FolderPlus, FolderTree, Loader2, Lock, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { canEditFloor, canToggleConfidential } from '@/lib/acl';
import { Switch } from '@/components/ui/switch';
import { createDocument, ensureFolder, MmgApiError } from '@/lib/mmg-api';
import { TEMPLATES } from '@/lib/templates';
import { folderSelectOptions } from '@/lib/folder-tree';
import type { FullDocument, LexClient, LexUser } from '@/lib/mmg-types';
import { BookOpen, ClipboardList, FileSignature, FileText, ScrollText } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

// Radix Select reserves the empty string, so "matter root" needs a sentinel
// (mapped to a null parent on save) — the same trick the upload dialog uses.
const MATTER_ROOT = '__matter_root__';

const TEMPLATE_ICONS: Record<string, LucideIcon> = {
  blank: FileText,
  nda: ScrollText,
  engagement: FileSignature,
  memo: ClipboardList,
  research: BookOpen,
};

export function NewDocumentDialog({
  user,
  clients,
  lockedClientId,
  lockedMatterId,
  lockedFolderId,
  locationLabel,
  onCreated,
  open: controlledOpen,
  onOpenChange: controlledChange,
}: {
  user: LexUser;
  clients: LexClient[];
  lockedClientId: string | null;
  lockedMatterId: string | null;
  lockedFolderId: string | null;
  // Human label of the destination shown inside the dialog when the place is
  // already fixed (e.g. "Acacia Hills Coffee Estate Ltd / Research").
  locationLabel: string | null;
  onCreated: (doc: FullDocument) => void;
  // Version 6.6 — optional controlled open state: the editor's File > New
  // document menu item opens this dialog without a trigger of its own.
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
  // Only used at the top of the drive, where the client folder is picked.
  const [clientId, setClientId] = useState<string>(clients[0]?.id ?? '');
  const [templateKey, setTemplateKey] = useState<string>('blank');
  const [title, setTitle] = useState<string>('');
  // Version 6.2 — born confidential. Only managers and owners see the switch;
  // the server applies the same canToggleConfidential gate either way.
  const [confidential, setConfidential] = useState(false);
  // Version 6.17 — the destination choice.
  const [destMode, setDestMode] = useState<'here' | 'existing' | 'new'>('here');
  const [destFolderId, setDestFolderId] = useState<string>(lockedFolderId ?? MATTER_ROOT);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderParent, setNewFolderParent] = useState<string>(lockedFolderId ?? MATTER_ROOT);

  const allowed = canEditFloor(user.role);

  // The client whose folder receives the document (fixed or picked).
  const effectiveClientId = lockedClientId ?? clientId;
  const effectiveClient = clients.find((c) => c.id === effectiveClientId) ?? null;
  // The hidden first case file of that client hosts the document.
  const effectiveMatterId =
    lockedFolderId && lockedMatterId
      ? lockedMatterId
      : (effectiveClient?.matters[0]?.id ?? '');
  // Version 6.17 — the matter object itself, for the folder pickers.
  const effectiveMatter = effectiveClient?.matters.find((m) => m.id === effectiveMatterId) ?? null;
  const folderOptions = effectiveMatter ? folderSelectOptions(effectiveMatter.folders) : [];
  const destinationLabel =
    locationLabel ?? (effectiveClient ? `${effectiveClient.name} folder` : null);
  const missingCaseFile = !!effectiveClient && !effectiveMatterId;

  const handleCreate = async () => {
    if (!effectiveMatterId) {
      toast.error('Pick a client folder first.');
      return;
    }
    if (destMode === 'new' && !newFolderName.trim()) {
      toast.error('Name the new folder first.');
      return;
    }
    setBusy(true);
    try {
      // Version 6.17 — resolve the destination. "A new folder" is
      // find-or-created first (a name clash REUSES the existing folder —
      // never a duplicate), then the document is filed inside it.
      let folderId: string | null;
      if (destMode === 'here') {
        folderId = lockedFolderId ?? null;
      } else if (destMode === 'existing') {
        folderId = destFolderId && destFolderId !== MATTER_ROOT ? destFolderId : null;
      } else {
        const res = await ensureFolder(user.id, {
          matterId: effectiveMatterId,
          name: newFolderName.trim(),
          parentId: newFolderParent && newFolderParent !== MATTER_ROOT ? newFolderParent : null,
        });
        folderId = res.folder.id;
      }
      const res = await createDocument(user.id, {
        matterId: effectiveMatterId,
        templateKey,
        ...(title.trim() ? { title: title.trim() } : {}),
        folderId,
        isConfidential: confidential,
      });
      toast.success('Document created', { description: `“${res.document.title}” is ready to edit.` });
      setOpen(false);
      setTitle('');
      setTemplateKey('blank');
      setConfidential(false);
      setNewFolderName('');
      onCreated(res.document);
    } catch (err) {
      if (err instanceof MmgApiError) {
        toast.error(err.errorText);
      } else {
        toast.error('Failed to create document.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!allowed) return;
        setOpen(o);
        if (o) {
          setTitle('');
          setTemplateKey('blank');
          setConfidential(false);
          setClientId(clients[0]?.id ?? '');
          setDestMode('here');
          setDestFolderId(lockedFolderId ?? MATTER_ROOT);
          setNewFolderName('');
          setNewFolderParent(lockedFolderId ?? MATTER_ROOT);
        }
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={allowed ? -1 : 0} className={cn('inline-block', !allowed && 'cursor-not-allowed')}>
            <DialogTrigger asChild>
              <Button disabled={!allowed} className={cn('gap-2', !allowed && 'pointer-events-none')} aria-describedby={allowed ? undefined : 'new-doc-gate'}>
                <Plus className="h-4 w-4" />
                New Document
              </Button>
            </DialogTrigger>
          </span>
        </TooltipTrigger>
        {!allowed && (
          <TooltipContent side="left" className="max-w-xs text-xs">
            You don&apos;t have access to create documents yet. Editing tools require editor permissions.
          </TooltipContent>
        )}
      </Tooltip>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>New document</DialogTitle>
          <DialogDescription>Pick where it lands, then pick a template to start from.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {!lockedClientId && (
            <div className="space-y-1.5">
              <Label htmlFor="new-doc-client">Client folder</Label>
              <Select value={clientId} onValueChange={setClientId}>
                <SelectTrigger id="new-doc-client" className="w-full">
                  <SelectValue placeholder="Pick a client folder" />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  {clients.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                      {c.industry ? ` — ${c.industry}` : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {destinationLabel && (
            <div className="space-y-2">
              <Label>Destination</Label>
              <p className="text-xs text-muted-foreground">
                Standing in: <span className="font-medium text-foreground">{destinationLabel}</span>
                {missingCaseFile && ' — this client has no case file yet, ask a manager.'}
              </p>
              <div className="grid gap-2">
                <button
                  type="button"
                  onClick={() => setDestMode('here')}
                  aria-pressed={destMode === 'here'}
                  className={cn(
                    'flex w-full items-start gap-3 rounded-lg border p-2.5 text-left transition-colors',
                    destMode === 'here' ? 'border-primary bg-accent ring-1 ring-primary' : 'border-border bg-card hover:bg-accent/60'
                  )}
                >
                  <FolderTree className={cn('mt-0.5 h-4 w-4 shrink-0', destMode === 'here' ? 'text-primary' : 'text-muted-foreground')} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium leading-tight">This folder</span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">{destinationLabel ?? 'Pick a client folder first.'}</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setDestMode('existing')}
                  aria-pressed={destMode === 'existing'}
                  className={cn(
                    'flex w-full items-start gap-3 rounded-lg border p-2.5 text-left transition-colors',
                    destMode === 'existing' ? 'border-primary bg-accent ring-1 ring-primary' : 'border-border bg-card hover:bg-accent/60'
                  )}
                >
                  <FolderTree className={cn('mt-0.5 h-4 w-4 shrink-0', destMode === 'existing' ? 'text-primary' : 'text-muted-foreground')} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium leading-tight">Another existing folder</span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">Pick any folder inside this case file.</span>
                  </span>
                </button>
                {destMode === 'existing' && (
                  <div className="pl-1">
                    <Select value={destFolderId} onValueChange={setDestFolderId}>
                      <SelectTrigger className="w-full" aria-label="Existing folder">
                        <SelectValue placeholder="Choose a folder" />
                      </SelectTrigger>
                      <SelectContent className="max-h-64">
                        <SelectItem value={MATTER_ROOT}>Matter root (top level)</SelectItem>
                        {folderOptions.map((o) => (
                          <SelectItem key={o.id} value={o.id}>
                            {'\u2003'.repeat(o.depth)}
                            {o.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setDestMode('new')}
                  aria-pressed={destMode === 'new'}
                  className={cn(
                    'flex w-full items-start gap-3 rounded-lg border p-2.5 text-left transition-colors',
                    destMode === 'new' ? 'border-primary bg-accent ring-1 ring-primary' : 'border-border bg-card hover:bg-accent/60'
                  )}
                >
                  <FolderPlus className={cn('mt-0.5 h-4 w-4 shrink-0', destMode === 'new' ? 'text-primary' : 'text-muted-foreground')} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium leading-tight">A new folder</span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">Name it now — it is created when the document is saved.</span>
                  </span>
                </button>
                {destMode === 'new' && (
                  <div className="space-y-1.5 pl-1">
                    <Label htmlFor="new-doc-dest-folder">New folder name</Label>
                    <Input
                      id="new-doc-dest-folder"
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      placeholder="e.g. Client Documents"
                    />
                    <Label htmlFor="new-doc-dest-parent">Inside</Label>
                    <Select value={newFolderParent} onValueChange={setNewFolderParent}>
                      <SelectTrigger id="new-doc-dest-parent" className="w-full" aria-label="Parent folder">
                        <SelectValue placeholder="Choose the parent folder" />
                      </SelectTrigger>
                      <SelectContent className="max-h-64">
                        <SelectItem value={MATTER_ROOT}>Matter root (top level)</SelectItem>
                        {folderOptions.map((o) => (
                          <SelectItem key={o.id} value={o.id}>
                            {'\u2003'.repeat(o.depth)}
                            {o.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label>Template</Label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto mmg-scroll pr-1">
              {TEMPLATES.map((t) => {
                const Icon = TEMPLATE_ICONS[t.icon] ?? FileText;
                const selected = templateKey === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setTemplateKey(t.key)}
                    aria-pressed={selected}
                    className={cn(
                      'flex items-start gap-3 rounded-lg border p-3 text-left transition-colors',
                      selected
                        ? 'border-primary bg-accent ring-1 ring-primary'
                        : 'border-border bg-card hover:bg-accent/60'
                    )}
                  >
                    <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', selected ? 'text-primary' : 'text-muted-foreground')} />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium leading-tight">{t.name}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground leading-snug">{t.description}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="new-doc-title">Title (optional)</Label>
            <Input
              id="new-doc-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={TEMPLATES.find((t) => t.key === templateKey)?.defaultTitle}
            />
          </div>

          {canToggleConfidential(user.role) && (
            <div className="flex items-start justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3">
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-sm font-medium text-amber-900">
                  <Lock className="h-3.5 w-3.5" />
                  Mark as confidential
                </span>
                <span className="mt-0.5 block text-xs text-amber-800 leading-snug">
                  Only YOU and the administrator will see it — no one else, shares included — until it is unmarked.
                </span>
              </span>
              <Switch checked={confidential} onCheckedChange={setConfidential} aria-label="Mark as confidential" />
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void handleCreate()} disabled={busy || !effectiveMatterId || (destMode === 'new' && !newFolderName.trim())} className="gap-2">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            Create document
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
