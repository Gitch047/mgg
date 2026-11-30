'use client';

// Move Document dialog: file an existing document into a subfolder (or back
// to the top of its client folder). Gated by the SAME rule as editing
// content — canEditDocument(role, doc.isConfidential) — because moving a
// document is a kind of editing. The card renders the trigger only for
// allowed roles; the server re-checks with the identical function.
// Version 6.4 wording: destinations are described folder-first (the client
// folder at the top, subfolders below). The server still requires the target
// to sit inside the document's own case file, so the list stays within it.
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
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { FolderInput, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { canEditDocument } from '@/lib/acl';
import { moveDocument, MmgApiError } from '@/lib/mmg-api';
import { folderSelectOptions } from '@/lib/folder-tree';
import type { DocStub, FullDocument, LexFolder, LexUser } from '@/lib/mmg-types';
import { cn } from '@/lib/utils';

const ROOT_SENTINEL = '__matter_root__';

export function MoveDocumentDialog({
  user,
  doc,
  clientName,
  folders,
  onMoved,
  className,
  open: controlledOpen,
  onOpenChange: controlledChange,
}: {
  user: LexUser;
  doc: DocStub;
  clientName: string;
  folders: LexFolder[];
  onMoved: (doc: FullDocument) => void;
  className?: string;
  // Controlled mode (three-dot menus): no trigger, open state managed outside.
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
}) {
  const [innerOpen, setInnerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState<string>(doc.folderId ?? ROOT_SENTINEL);

  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? (controlledOpen as boolean) : innerOpen;
  const setOpen = (o: boolean) => {
    setInnerOpen(o);
    controlledChange?.(o);
    if (o) setTarget(doc.folderId ?? ROOT_SENTINEL);
  };

  const allowed = canEditDocument(user.role, doc.isConfidential);
  const options = folderSelectOptions(folders);
  const currentLabel = doc.folderId
    ? options.find((o) => o.id === doc.folderId)?.label ?? 'a subfolder'
    : `the ${clientName} folder`;

  const handleMove = async () => {
    setBusy(true);
    try {
      const res = await moveDocument(user.id, doc.id, target === ROOT_SENTINEL ? null : target);
      toast.success('Document moved', {
        description:
          target === ROOT_SENTINEL
            ? `"${res.document.title}" now sits at the top of the ${clientName} folder.`
            : `"${res.document.title}" was filed into the selected subfolder.`,
      });
      setOpen(false);
      onMoved(res.document);
    } catch (err) {
      if (err instanceof MmgApiError) {
        toast.error(err.errorText);
      } else {
        toast.error('Failed to move the document.');
      }
    } finally {
      setBusy(false);
    }
  };

  if (!allowed) return null;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => setOpen(o)}
    >
      {!isControlled && (
        <DialogTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Move ${doc.title}`}
            title={`Move (currently in ${currentLabel})`}
            className={cn('h-8 w-8 text-muted-foreground hover:text-foreground', className)}
            onClick={(e) => e.stopPropagation()}
          >
            <FolderInput className="h-4 w-4" />
          </Button>
        </DialogTrigger>
      )}
      <DialogContent
        className="sm:max-w-lg"
        // React portals bubble SYNTHETIC events through the React tree, not the
        // DOM tree — this dialog is a component child of the document Card, so
        // without this guard ANY click inside the dialog would reach the Card's
        // onClick and open the document. One guard here covers every control.
        onClick={(e) => e.stopPropagation()}
      >
        <DialogHeader>
          <DialogTitle>Move &quot;{doc.title}&quot;</DialogTitle>
          <DialogDescription>
            Choose where it lives inside the {clientName} folder. Moving is recorded in the audit log like any edit.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1.5 py-1">
          <Label htmlFor="move-doc-folder">Destination</Label>
          <Select value={target} onValueChange={setTarget}>
            <SelectTrigger id="move-doc-folder" className="w-full">
              <SelectValue placeholder="Choose a folder" />
            </SelectTrigger>
            <SelectContent className="max-h-72">
              <SelectItem value={ROOT_SENTINEL}>{clientName} folder (top level)</SelectItem>
              {options.map((o) => (
                <SelectItem key={o.id} value={o.id}>
                  <span style={{ paddingLeft: `${o.depth * 12}px` }}>
                    {o.depth > 0 ? '↳ ' : ''}
                    {o.label}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">Currently filed in: {currentLabel}</p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void handleMove()} disabled={busy} className="gap-2">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FolderInput className="h-4 w-4" />}
            Move document
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
