'use client';

// Row action menus — the three-dot menus on document cards and folder rows.
// Version 6.2 adds the confidential toggle to the document menu.
// Version 6.17 splits it in two: MARKING is a manager/owner/admin decision
// (canToggleConfidential, unchanged), but REMOVING the mark is the marker's
// decision — or the admin's. Another manager cannot unmark a document they
// cannot even see (the drive never lists it for them).
// Version 6.5 adds "Add date to calendar" (the diary) to both menus — the
// same floor as creating content, canEditFloor: editors and above.
// The dialogs here are used in CONTROLLED mode (open/onOpenChange) so a menu
// item can open them without Radix trigger nesting.
// Every item re-checks its gate HERE, so the menu is honest about what the
// signed-in role may actually do; the server re-checks everything anyway.
import { useState } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Calculator, CalendarDays, Clock, CircleDollarSign, Lock, LockOpen, MoreHorizontal, Pencil, Share2, FolderInput, Trash2, UserRoundCog } from 'lucide-react';
import { toast } from 'sonner';
import { canComment, canDeleteDocument, canEditFloor, canManageAccess, canSeeBilling, canToggleConfidential, canUnmarkConfidential } from '@/lib/acl';
import { setConfidential } from '@/lib/mmg-api';
import type { DocStub, GrantRow, LexUser, FullDocument } from '@/lib/mmg-types';
import { ShareDialog } from '@/components/mmg/share-dialog';
import { MoveDocumentDialog } from '@/components/mmg/move-document-dialog';
import { DeleteDocumentDialog } from '@/components/mmg/delete-document-dialog';
import { DeleteFolderDialog } from '@/components/mmg/delete-folder-dialog';
import { RenameDialog } from '@/components/mmg/rename-dialog';
import { DeleteClientFolderDialog } from '@/components/mmg/delete-client-folder-dialog';
import { AddToCalendarDialog } from '@/components/mmg/add-to-calendar-dialog';
import { ClientBillingSheet } from '@/components/mmg/client-billing-sheet';
import { LogHoursDialog } from '@/components/mmg/log-hours-dialog';
import { MatterFeeDialog } from '@/components/mmg/matter-fee-dialog';
import { MatterResponsibleDialog } from '@/components/mmg/matter-responsible-dialog';

export function DocumentActionsMenu({
  user,
  users,
  grants,
  doc,
  clientName,
  folders,
  onDeleted,
  onMoved,
  onGrantsChanged,
  onConfidentialChanged,
}: {
  user: LexUser;
  users: LexUser[];
  grants: GrantRow[];
  doc: DocStub;
  clientName: string;
  folders: { id: string; name: string; matterId: string; parentId: string | null; createdAt: string }[];
  onDeleted: (id: string, title: string) => void;
  onMoved: (doc: FullDocument) => void;
  onGrantsChanged: () => void;
  onConfidentialChanged: (doc: FullDocument) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const canShare = canManageAccess(user.role);
  // Version 6.17 — the toggle is two different decisions:
  //   mark ON  -> manager/owner/admin (canToggleConfidential);
  //   mark OFF -> the marker only (or the admin).
  const canMark = canToggleConfidential(user.role) && !doc.isConfidential;
  const canUnmark = doc.isConfidential && canUnmarkConfidential(user.role, user.id, doc);
  const deletable = canDeleteDocument(user.role);
  const canAttachDate = canEditFloor(user.role);
  if (!canShare && !deletable && !canMark && !canUnmark && !canAttachDate) return null;

  const toggleConfidential = async () => {
    setBusy(true);
    try {
      const res = await setConfidential(user.id, doc.id, !doc.isConfidential);
      onConfidentialChanged(res.document);
      toast.success(doc.isConfidential ? 'Confidential mark removed.' : 'Marked as confidential.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not change the confidential mark.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`Actions for ${doc.title}`}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            onClick={(e) => e.stopPropagation()}
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52" onClick={(e) => e.stopPropagation()}>
          {canShare && (
            <DropdownMenuItem onSelect={(e) => { e.preventDefault(); setShareOpen(true); }}>
              <Share2 className="h-4 w-4" />
              Share access
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={(e) => { e.preventDefault(); setMoveOpen(true); }}>
            <FolderInput className="h-4 w-4" />
            Move
          </DropdownMenuItem>
          {canAttachDate && (
            <DropdownMenuItem onSelect={(e) => { e.preventDefault(); setCalendarOpen(true); }}>
              <CalendarDays className="h-4 w-4" />
              Add date to calendar
            </DropdownMenuItem>
          )}
          {(canMark || canUnmark) && (
            <DropdownMenuItem disabled={busy} onSelect={(e) => { e.preventDefault(); void toggleConfidential(); }}>
              {doc.isConfidential ? <LockOpen className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
              {doc.isConfidential ? 'Remove confidential mark' : 'Mark as confidential'}
            </DropdownMenuItem>
          )}
          {deletable && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={(e) => { e.preventDefault(); setDeleteOpen(true); }}>
                <Trash2 className="h-4 w-4" />
                Delete
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Controlled dialogs — opened from the menu items above. */}
      {canShare && (
        <ShareDialog
          user={user}
          grants={grants}
          people={users}
          target={{ kind: 'document', id: doc.id, name: doc.title }}
          onChanged={onGrantsChanged}
          open={shareOpen}
          onOpenChange={setShareOpen}
        />
      )}
      <MoveDocumentDialog
        user={user}
        doc={doc}
        clientName={clientName}
        folders={folders}
        onMoved={onMoved}
        open={moveOpen}
        onOpenChange={setMoveOpen}
      />
      {canAttachDate && (
        <AddToCalendarDialog
          userId={user.id}
          variant="controlled"
          target={{ kind: 'document', id: doc.id, name: doc.title, contextLabel: clientName }}
          open={calendarOpen}
          onOpenChange={setCalendarOpen}
        />
      )}
      {deletable && (
        <DeleteDocumentDialog
          userId={user.id}
          role={user.role}
          docId={doc.id}
          docTitle={doc.title}
          onDeleted={onDeleted}
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
        />
      )}
    </>
  );
}

// The MAIN PARENT folders — the client cards on the top wall — keep their
// own three-dot menu (Version 6.16): "Add date to calendar" (the diary
// accepts a client as a source; the dialog already speaks kind 'client') and
// "Delete", which moves the WHOLE client folder — every folder and document
// beneath it — into the Recycle Bin as one restorable batch. No Share access
// here on purpose: the grants model shares folders and documents, not
// clients.
// Version 6.19 — BILLING joins the menu: "Billing" (managers and up) opens
// the client's ledger — rate, hours, costs, totals; "Log hours" (every staff
// account below manager) records time worked WITHOUT any money on screen.
// Guests get neither: they cannot even see this menu (both gates fail).
export function ClientFolderActionsMenu({
  user,
  card,
  onDeleted,
}: {
  user: LexUser;
  card: { id: string; name: string; totalDocs: number; subfolderCount: number };
  onDeleted: (clientId: string) => void;
}) {
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [billingOpen, setBillingOpen] = useState(false);
  const [logHoursOpen, setLogHoursOpen] = useState(false);
  const deletable = canDeleteDocument(user.role);
  const canAttachDate = canEditFloor(user.role);
  const canBill = canSeeBilling(user.role);
  // Staff below manager log their own hours; managers log inside the ledger.
  const canLogHours = !canBill && canComment(user.role);
  if (!deletable && !canAttachDate && !canBill && !canLogHours) return null;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`Actions for folder ${card.name}`}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            onClick={(e) => e.stopPropagation()}
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52" onClick={(e) => e.stopPropagation()}>
          {canBill && (
            <DropdownMenuItem onSelect={(e) => { e.preventDefault(); setBillingOpen(true); }}>
              <CircleDollarSign className="h-4 w-4" />
              Billing
            </DropdownMenuItem>
          )}
          {canLogHours && (
            <DropdownMenuItem onSelect={(e) => { e.preventDefault(); setLogHoursOpen(true); }}>
              <Clock className="h-4 w-4" />
              Log hours worked
            </DropdownMenuItem>
          )}
          {canAttachDate && (
            <DropdownMenuItem onSelect={(e) => { e.preventDefault(); setCalendarOpen(true); }}>
              <CalendarDays className="h-4 w-4" />
              Add date to calendar
            </DropdownMenuItem>
          )}
          {deletable && (
            <DropdownMenuItem variant="destructive" onSelect={(e) => { e.preventDefault(); setDeleteOpen(true); }}>
              <Trash2 className="h-4 w-4" />
              Delete
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {canBill && (
        <ClientBillingSheet
          userId={user.id}
          clientId={card.id}
          clientName={card.name}
          userRole={user.role}
          open={billingOpen}
          onOpenChange={setBillingOpen}
        />
      )}
      {canLogHours && (
        <LogHoursDialog
          userId={user.id}
          clientId={card.id}
          clientName={card.name}
          open={logHoursOpen}
          onOpenChange={setLogHoursOpen}
        />
      )}

      {canAttachDate && (
        <AddToCalendarDialog
          userId={user.id}
          variant="controlled"
          target={{ kind: 'client', id: card.id, name: card.name }}
          open={calendarOpen}
          onOpenChange={setCalendarOpen}
        />
      )}
      {deletable && (
        <DeleteClientFolderDialog
          userId={user.id}
          clientId={card.id}
          clientName={card.name}
          docCount={card.totalDocs}
          subfolderCount={card.subfolderCount}
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
          onDeleted={onDeleted}
        />
      )}
    </>
  );
}

// Folder rows keep their own three-dot menu: Rename + Share access + Delete.
// Rename and sharing sit on the same manager/owner/admin floor; the server
// re-checks both. Version 6.1 moved this menu from the old drive nav to the
// sidebar folder map, Version 6.2 teaches its ShareDialog that a folder share
// never carries a confidential document.
export function FolderActionsMenu({
  user,
  users,
  grants,
  folder,
  onGrantsChanged,
  onDeleted,
  onRenamed,
}: {
  user: LexUser;
  users: LexUser[];
  grants: GrantRow[];
  folder: { id: string; name: string };
  onGrantsChanged: () => void;
  onDeleted: (id: string) => void;
  onRenamed: (nextName: string) => void;
}) {
  const [renameOpen, setRenameOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const canRename = canManageAccess(user.role);
  const canShare = canRename;
  const deletable = canDeleteDocument(user.role);
  const canAttachDate = canEditFloor(user.role);
  if (!canRename && !deletable && !canAttachDate) return null;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`Actions for folder ${folder.name}`}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            onClick={(e) => e.stopPropagation()}
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52" onClick={(e) => e.stopPropagation()}>
          {canRename && (
            <DropdownMenuItem onSelect={(e) => { e.preventDefault(); setRenameOpen(true); }}>
              <Pencil className="h-4 w-4" />
              Rename
            </DropdownMenuItem>
          )}
          {canShare && (
            <DropdownMenuItem onSelect={(e) => { e.preventDefault(); setShareOpen(true); }}>
              <Share2 className="h-4 w-4" />
              Share access
            </DropdownMenuItem>
          )}
          {canAttachDate && (
            <DropdownMenuItem onSelect={(e) => { e.preventDefault(); setCalendarOpen(true); }}>
              <CalendarDays className="h-4 w-4" />
              Add date to calendar
            </DropdownMenuItem>
          )}
          {deletable && (
            <DropdownMenuItem variant="destructive" onSelect={(e) => { e.preventDefault(); setDeleteOpen(true); }}>
              <Trash2 className="h-4 w-4" />
              Delete
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {canRename && (
        <RenameDialog
          userId={user.id}
          kind="folder"
          id={folder.id}
          name={folder.name}
          open={renameOpen}
          onOpenChange={setRenameOpen}
          onRenamed={onRenamed}
        />
      )}
      {canShare && (
        <ShareDialog
          user={user}
          grants={grants}
          people={users}
          target={{ kind: 'folder', id: folder.id, name: folder.name }}
          onChanged={onGrantsChanged}
          open={shareOpen}
          onOpenChange={setShareOpen}
        />
      )}
      {canAttachDate && (
        <AddToCalendarDialog
          userId={user.id}
          variant="controlled"
          target={{ kind: 'folder', id: folder.id, name: folder.name }}
          open={calendarOpen}
          onOpenChange={setCalendarOpen}
        />
      )}
      {deletable && (
        <DeleteFolderDialog
          userId={user.id}
          role={user.role}
          folderId={folder.id}
          folderName={folder.name}
          onDeleted={onDeleted}
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
        />
      )}
    </>
  );
}

// Matters are hidden behind the folder-first wall, but the client-level
// heading shows the matter name. This is its three-dot menu: Rename only,
// manager/owner/admin only. The reference number is not editable.
export function MatterActionsMenu({
  user,
  users,
  matter,
  onRenamed,
}: {
  user: LexUser;
  users: LexUser[];
  matter: { id: string; name: string; reference: string; responsibleUser?: { id: string; name: string } | null };
  onRenamed: (nextName: string) => void;
}) {
  const [renameOpen, setRenameOpen] = useState(false);
  const [responsibleOpen, setResponsibleOpen] = useState(false);
  const [feesOpen, setFeesOpen] = useState(false);
  const canRename = canManageAccess(user.role);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`Actions for matter ${matter.name}`}
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            onClick={(e) => e.stopPropagation()}
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52" onClick={(e) => e.stopPropagation()}>
          <DropdownMenuItem onSelect={(e) => { e.preventDefault(); setFeesOpen(true); }}>
            <Calculator className="h-4 w-4" />
            Fees / Estimate
          </DropdownMenuItem>
          {canRename && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={(e) => { e.preventDefault(); setResponsibleOpen(true); }}>
                <UserRoundCog className="h-4 w-4" />
                Responsible advocate
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={(e) => { e.preventDefault(); setRenameOpen(true); }}>
                <Pencil className="h-4 w-4" />
                Rename
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {canRename && (
        <>
          <RenameDialog
            userId={user.id}
            kind="matter"
            id={matter.id}
            name={matter.name}
            contextLabel={matter.reference || undefined}
            open={renameOpen}
            onOpenChange={setRenameOpen}
            onRenamed={onRenamed}
          />
          <MatterResponsibleDialog
            userId={user.id}
            matterId={matter.id}
            matterName={matter.name}
            matterReference={matter.reference}
            currentResponsibleUserId={matter.responsibleUser?.id ?? null}
            users={users}
            open={responsibleOpen}
            onOpenChange={setResponsibleOpen}
            onAssigned={() => onRenamed(matter.name)}
          />
        </>
      )}
      <MatterFeeDialog
        userId={user.id}
        matterId={matter.id}
        matterName={matter.name}
        matterReference={matter.reference}
        open={feesOpen}
        onOpenChange={setFeesOpen}
        onChanged={() => onRenamed(matter.name)}
      />
    </>
  );
}
