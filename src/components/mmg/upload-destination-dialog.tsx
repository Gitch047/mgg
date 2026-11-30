'use client';

// Upload destination dialog — Version 6.17.
// THE ANSWER to "a person drops a pile of documents — where do they go?"
// Nothing is filed silently. A documents-only drop asks "file into an
// existing folder" or "create a new folder". A drop that CONTAINS folders now
// asks too (the 6.15 auto-filing is retired): "recreate the structure here" —
// the default, one click = the old behaviour — or "create a new folder and
// put everything inside it", so users can wrap a dropped tree in a folder
// they name on the spot. The client picker still shows at the top of the
// drive and never re-asks when standing inside a client.
//
// Defaults are chosen so the common case is ONE click on Confirm:
//   - the client picker is pre-set to the client you stood in;
//   - "existing folder" is pre-set to the folder you stood in;
//   - "new folder" would be created inside the folder you stood in.
// Every dropped file is pre-checked here against the same two rules the
// server enforces (10 MB cap, the firm's type allowlist) — refusals are
// announced BEFORE anything uploads, never after.
import { useMemo, useState } from 'react';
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { AlertTriangle, FileText, FolderPlus, FolderTree, Loader2, Upload } from 'lucide-react';
import { cn } from '@/lib/utils';
import { folderSelectOptions } from '@/lib/folder-tree';
import type { CollectedDrop } from '@/lib/drop-files';
import { driveUploadProblem, driveUploadProblemMessage, humanBytes } from '@/lib/drive-upload';
import type { LexClient } from '@/lib/mmg-types';

// Where the batch should land. newFolderName set = create that folder under
// folderId first, then file everything (and mirror trees) inside it.
export interface UploadDestination {
  clientId: string;
  matterId: string;
  folderId: string | null;
  newFolderName: string | null;
}

const MAX_LISTED_FILES = 8;

// Radix Select reserves the empty string for "clear to placeholder", so the
// matter-root choice needs a sentinel value of its own (mapped to a null
// folderId on confirm). Found by the browser round: a value="" SelectItem
// crashed the dialog the moment a drop opened it.
const MATTER_ROOT = '__matter_root__';

export function UploadDestinationDialog({
  clients,
  drop,
  standing,
  busy,
  onConfirm,
  onCancel,
}: {
  clients: LexClient[];
  drop: CollectedDrop;
  // Where the drop happened. clientId null = the top of the drive (the client
  // picker shows); folderId set = standing inside that subfolder.
  standing: { clientId: string | null; matterId: string | null; folderId: string | null; locationLabel: string | null };
  busy: boolean;
  onConfirm: (dest: UploadDestination) => void;
  onCancel: () => void;
}) {
  const [clientId, setClientId] = useState(standing.clientId ?? clients[0]?.id ?? '');
  const [mode, setMode] = useState<'existing' | 'new'>('existing');
  const [existingFolderId, setExistingFolderId] = useState(standing.folderId ?? MATTER_ROOT);
  const [newFolderName, setNewFolderName] = useState('');

  const effectiveClient = clients.find((c) => c.id === clientId) ?? null;
  // The hidden first case file hosts the batch — the same rule the New
  // Document dialog follows. Standing inside a subfolder pins its matter.
  const effectiveMatter =
    (standing.matterId ? effectiveClient?.matters.find((m) => m.id === standing.matterId) : undefined) ??
    effectiveClient?.matters[0] ??
    null;
  const missingCaseFile = !!effectiveClient && !effectiveMatter;

  // The pre-check: every file gets its verdict BEFORE the upload starts.
  const verdicts = useMemo(
    () => drop.files.map((item) => ({ item, problem: driveUploadProblem(item.file) })),
    [drop.files]
  );
  const refused = verdicts.filter((v) => v.problem !== null);
  const acceptedCount = verdicts.length - refused.length;
  const totalBytes = drop.files.reduce((sum, f) => sum + f.file.size, 0);

  const existingOptions = useMemo(() => {
    if (!effectiveMatter) return [];
    return folderSelectOptions(effectiveMatter.folders);
  }, [effectiveMatter]);

  // The destination the CONFIRM button would produce — also feeds the hints.
  const existingLabel = (() => {
    if (!effectiveClient) return null;
    const base =
      existingFolderId && existingFolderId !== MATTER_ROOT
        ? (existingOptions.find((o) => o.id === existingFolderId)?.label ?? 'a folder')
        : `${effectiveClient.name} folder root`;
    return `${effectiveClient.name} / ${base}`;
  })();

  const newFolderHint = standing.locationLabel
    ? `A new folder will be created inside: ${standing.locationLabel}${drop.folderCount > 0 ? ' — your folder structure will be recreated inside it.' : ''}`
    : effectiveClient
      ? `A new folder will be created at the top of the ${effectiveClient.name} folder${drop.folderCount > 0 ? ', and your folder structure will be recreated inside it.' : '.'}`
      : 'Pick a client folder first.';

  const canConfirm =
    !!effectiveMatter &&
    !busy &&
    (mode === 'existing' || newFolderName.trim().length > 0) &&
    (acceptedCount > 0 || drop.folderCount > 0);

  const confirm = () => {
    if (!effectiveClient || !effectiveMatter) return;
    onConfirm({
      clientId: effectiveClient.id,
      matterId: effectiveMatter.id,
      folderId: mode === 'existing' ? (existingFolderId && existingFolderId !== MATTER_ROOT ? existingFolderId : null) : (standing.folderId ?? null),
      newFolderName: mode === 'new' && newFolderName.trim() ? newFolderName.trim() : null,
    });
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onCancel(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Upload className="h-4 w-4 text-primary" />
            Where should these go?
          </DialogTitle>
          <DialogDescription>
            {drop.files.length === 0
              ? 'The drop contained folders only — their structure will be recreated.'
              : `${drop.files.length} document${drop.files.length === 1 ? '' : 's'} · ${humanBytes(totalBytes)}`}
            {drop.folderCount > 0 && ` · ${drop.folderCount} folder${drop.folderCount === 1 ? '' : 's'} to recreate`}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {/* The dropped files, honestly listed (refusals flagged in place) */}
          <div className="max-h-36 overflow-y-auto rounded-md border bg-accent/30 p-2 mmg-scroll">
            <ul className="space-y-1">
              {verdicts.slice(0, MAX_LISTED_FILES).map(({ item, problem }) => (
                <li key={item.relativePath} className="flex items-start gap-2 text-xs">
                  <FileText className="mt-0.5 h-3 w-3 shrink-0 text-primary/70" />
                  <span className={cn('min-w-0 flex-1 truncate', problem && 'text-amber-700')}>{item.relativePath}</span>
                  {problem ? (
                    <span className="flex shrink-0 items-center gap-1 text-amber-700">
                      <AlertTriangle className="h-3 w-3" />
                      {problem === 'too-large' ? 'too large' : 'type not accepted'}
                    </span>
                  ) : (
                    <span className="shrink-0 text-muted-foreground">{humanBytes(item.file.size)}</span>
                  )}
                </li>
              ))}
              {verdicts.length > MAX_LISTED_FILES && (
                <li className="pl-5 text-xs text-muted-foreground">… and {verdicts.length - MAX_LISTED_FILES} more</li>
              )}
            </ul>
          </div>
          {refused.length > 0 && (
            <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              {refused.length} file{refused.length === 1 ? '' : 's'} will be skipped —{' '}
              {driveUploadProblemMessage(refused[0].problem!)}
            </p>
          )}

          {/* The client picker: only when the drop happened at the top */}
          {!standing.clientId && (
            <div className="space-y-1.5">
              <Label htmlFor="upload-client">Client folder</Label>
              <Select value={clientId} onValueChange={setClientId}>
                <SelectTrigger id="upload-client" className="w-full">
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
              {missingCaseFile && (
                <p className="text-xs text-amber-700">This client has no case file yet — ask a manager to create one.</p>
              )}
            </div>
          )}

          {drop.folderCount > 0 ? (
            /* A tree is dropping — Version 6.17 gives the CHOICE the firm
               asked for: recreate here (default, one click), or wrap the
               whole tree in a folder the user names right now. */
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setMode('existing')}
                aria-pressed={mode === 'existing'}
                className={cn(
                  'flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors',
                  mode === 'existing' ? 'border-primary bg-accent ring-1 ring-primary' : 'border-border bg-card hover:bg-accent/60'
                )}
              >
                <FolderTree className={cn('mt-0.5 h-4 w-4 shrink-0', mode === 'existing' ? 'text-primary' : 'text-muted-foreground')} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium leading-tight">Recreate the structure here</span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                    {standing.locationLabel
                      ? `Inside ${standing.locationLabel}`
                      : effectiveClient
                        ? `Inside the ${effectiveClient.name} folder`
                        : 'Pick a client folder first.'}
                    {drop.files.length > 0 &&
                      ` — ${acceptedCount} loose document${acceptedCount === 1 ? '' : 's'} will be filed by their folders.`}
                  </span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => setMode('new')}
                aria-pressed={mode === 'new'}
                className={cn(
                  'flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors',
                  mode === 'new' ? 'border-primary bg-accent ring-1 ring-primary' : 'border-border bg-card hover:bg-accent/60'
                )}
              >
                <FolderPlus className={cn('mt-0.5 h-4 w-4 shrink-0', mode === 'new' ? 'text-primary' : 'text-muted-foreground')} />
                <span className="min-w-0">
                  <span className="block text-sm font-medium leading-tight">Create a new folder for them</span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">{newFolderHint}</span>
                </span>
              </button>
              {mode === 'new' && (
                <div className="space-y-1.5 pl-1">
                  <Label htmlFor="upload-new-folder">New folder name</Label>
                  <Input
                    id="upload-new-folder"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder="e.g. Client Documents"
                    autoFocus
                  />
                </div>
              )}
            </div>
          ) : (
            /* THE two choices the user asked for — documents-only drops */
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setMode('existing')}
                aria-pressed={mode === 'existing'}
                className={cn(
                  'flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors',
                  mode === 'existing' ? 'border-primary bg-accent ring-1 ring-primary' : 'border-border bg-card hover:bg-accent/60'
                )}
              >
                <FolderTree className={cn('mt-0.5 h-4 w-4 shrink-0', mode === 'existing' ? 'text-primary' : 'text-muted-foreground')} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium leading-tight">File into an existing folder</span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">{existingLabel ?? 'Pick a client folder first.'}</span>
                </span>
              </button>
              {mode === 'existing' && (
                <div className="pl-1">
                  <Select value={existingFolderId} onValueChange={setExistingFolderId}>
                    <SelectTrigger className="w-full" aria-label="Existing folder">
                      <SelectValue placeholder="Choose a folder" />
                    </SelectTrigger>
                    <SelectContent className="max-h-64">
                      <SelectItem value={MATTER_ROOT}>Matter root (top level)</SelectItem>
                      {existingOptions.map((o) => (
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
                onClick={() => setMode('new')}
                aria-pressed={mode === 'new'}
                className={cn(
                  'flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors',
                  mode === 'new' ? 'border-primary bg-accent ring-1 ring-primary' : 'border-border bg-card hover:bg-accent/60'
                )}
              >
                <FolderPlus className={cn('mt-0.5 h-4 w-4 shrink-0', mode === 'new' ? 'text-primary' : 'text-muted-foreground')} />
                <span className="min-w-0">
                  <span className="block text-sm font-medium leading-tight">Create a new folder for them</span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">{newFolderHint}</span>
                </span>
              </button>
              {mode === 'new' && (
                <div className="space-y-1.5 pl-1">
                  <Label htmlFor="upload-new-folder">New folder name</Label>
                  <Input
                    id="upload-new-folder"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder="e.g. Client Documents"
                    autoFocus
                  />
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={confirm} disabled={!canConfirm} className="gap-2">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            {acceptedCount > 0
              ? `Upload ${acceptedCount} document${acceptedCount === 1 ? '' : 's'}`
              : 'Recreate folders'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
