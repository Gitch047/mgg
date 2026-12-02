'use client';

// DRIVE view — Version 6.5: THE FOLDER-FIRST WALL.
// The main page is a wall of FOLDER CARDS — one per client, because a
// top-level folder is always named after the client. Clicking a folder card
// opens it and reveals what lives inside: subfolder cards first, then the
// documents filed directly in this folder. A breadcrumb above the wall shows
// the path (All folders / Client / Subfolder / …) and every segment is a
// button that walks back up one level.
//
// Matters are no longer a visible level. They still exist in the database —
// every folder and document lives inside a matter — but the wall flattens
// them away: inside a client folder you see the top-level folders of ALL its
// matters together, exactly like one big client folder. Their REFERENCE
// NUMBERS are searchable, though (Version 6.5): typing a matter number
// surfaces that client's folder card.
//
// The unified search (Version 6.2) stays: it finds client folders, folders
// and documents across everything this person may read. Place hits land you
// inside the folder you found; document hits open the card.
//
// Version 6.5 — the DIARY attach points live here too: standing inside a
// client folder, "Add to calendar" hangs a dated label on that client; the
// three-dot menus on subfolders and documents carry the same attach action.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import {
  ChevronRight,
  CircleDollarSign,
  FileText,
  Folder,
  FolderOpen,
  Lock,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { canEditFloor, canSeeBilling } from '@/lib/acl';
import { MmgApiError, ensureFolder, recordClientVisit, summarizeDriveUpload, uploadDriveFile } from '@/lib/mmg-api';
import { FirmBillingDialog } from '@/components/mmg/firm-billing-dialog';
import { collectFilesFromDataTransfer, collectedFromInputFiles, directoryOf, directoryPathsInOrder } from '@/lib/drop-files';
import type { CollectedDrop } from '@/lib/drop-files';
import { driveUploadProblem, driveUploadProblemMessage } from '@/lib/drive-upload';
import { UploadDestinationDialog, type UploadDestination } from '@/components/mmg/upload-destination-dialog';
import { UploadProgressDialog, type UploadRow } from '@/components/mmg/upload-progress-dialog';
import { DocumentActionsMenu, FolderActionsMenu, ClientFolderActionsMenu, MatterActionsMenu } from '@/components/mmg/row-actions-menu';
import { NewDocumentDialog } from '@/components/mmg/new-document-dialog';
import { NewFolderDialog } from '@/components/mmg/new-folder-dialog';
import { AddToCalendarDialog } from '@/components/mmg/add-to-calendar-dialog';
import { getTemplate } from '@/lib/templates';
import { folderPathLabel, folderPathNodes } from '@/lib/folder-tree';
import { format } from 'date-fns';
import type { DocStub, FullDocument, GrantRow, LexClient, LexFolder, LexUser } from '@/lib/mmg-types';
import { cn } from '@/lib/utils';

// Where the wall is standing. folderId null = the CLIENT folder itself (the
// folder named after the client); folderId set = a subfolder inside it.
// matterId is carried along for the places that need it (a subfolder belongs
// to one matter; the client folder spans them all). null filter = the top of
// the drive: the wall of client folders.
export interface MatterFilter {
  clientId: string;
  matterId: string | null;
  folderId: string | null;
}

// One folder card on the wall — a client folder (matterId null, id = the
// client's id) or a real subfolder (matterId set, id = the folder's id).
// Counts are RECURSIVE: a card says "9 documents" meaning nine documents
// anywhere inside it, subfolders included.
interface FolderCardData {
  id: string;
  matterId: string | null;
  name: string;
  subtitle: string | null;
  totalDocs: number;
  subfolderCount: number;
}

// One enriched document card row — the wall flattens the folder path into a
// plain list and carries the labels each card needs.
interface CardRow {
  doc: DocStub;
  clientName: string;
  matterName: string;
  folders: LexFolder[];
  folderLabel: string | null;
}

// A "place" hit from the unified search: a client folder or a subfolder you
// can stand in. Place hits render ABOVE document hits while typing.
interface PlaceHit {
  kind: 'client' | 'folder';
  id: string;
  clientId: string;
  matterId: string | null;
  title: string;
  subtitle: string;
  docCount: number;
}

// ── Pure helpers: counting what a folder holds ──────────────────────────────
// The API returns each matter's folders FLAT (every row knows its parentId),
// so "how much is inside this folder" means walking the children. These two
// functions take data in and return a number out — no fetching, no mutation.

// Every folder id that sits BELOW (and not including) the given folder.
function descendantFolderIds(folders: LexFolder[], folderId: string): string[] {
  const byParent = new Map<string | null, LexFolder[]>();
  for (const f of folders) {
    const list = byParent.get(f.parentId) ?? [];
    list.push(f);
    byParent.set(f.parentId, list);
  }
  const out: string[] = [];
  const stack = [...(byParent.get(folderId) ?? [])];
  while (stack.length > 0) {
    const f = stack.pop()!;
    out.push(f.id);
    stack.push(...(byParent.get(f.id) ?? []));
  }
  return out;
}

// Documents inside a folder INCLUDING everything filed deeper.
function countDocsRecursive(folders: LexFolder[], documents: DocStub[], folderId: string): number {
  const ids = new Set([folderId, ...descendantFolderIds(folders, folderId)]);
  return documents.filter((d) => d.folderId !== null && ids.has(d.folderId)).length;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

// Where the wall is standing, derived from the current filter: the client,
// the subfolder we are inside, and that folder's matter. At the client root
// there is no folder, but a matter is still resolved (the one in the filter,
// or the client's first one) so its name can be shown beside the heading.
// The folder is found by ID across the client's matters, so the wall keeps
// working even while matterId is only carried along for the ride. A pure
// function on purpose: data in, answers out — the React Compiler caches it
// when it matters.
function findStanding(clients: LexClient[], filter: MatterFilter | null) {
  if (!filter) return { client: null, folder: null, matter: null };
  const client = clients.find((c) => c.id === filter.clientId) ?? null;
  if (!client) return { client: null, folder: null, matter: null };
  if (!filter.folderId) {
    const matter = client.matters.find((m) => m.id === filter.matterId) ?? client.matters[0] ?? null;
    return { client, folder: null, matter };
  }
  for (const m of client.matters) {
    const folder = m.folders.find((f) => f.id === filter.folderId);
    if (folder) return { client, folder, matter: m };
  }
  return { client, folder: null, matter: null };
}

export function DriveView({
  user,
  users,
  clients,
  grants,
  filter,
  onFilterChange,
  onOpenDocument,
  onDocumentCreated,
  onDocumentDeleted,
  onDocumentMoved,
  onFolderCreated,
  onFolderDeleted,
  onFolderRenamed,
  onMatterRenamed,
  onClientFolderDeleted,
  onGrantsChanged,
  openDocumentPending,
  onUploadsComplete,
  billingDeepLink,
  onBillingDeepLinkHandled,
}: {
  user: LexUser;
  users: LexUser[];
  clients: LexClient[];
  grants: GrantRow[];
  filter: MatterFilter | null;
  onFilterChange: (f: MatterFilter | null) => void;
  onOpenDocument: (id: string) => void;
  onDocumentCreated: (doc: FullDocument) => void;
  onDocumentDeleted: (id: string, title: string) => void;
  onDocumentMoved: (doc: FullDocument) => void;
  onFolderCreated: () => void;
  onFolderDeleted: (id: string) => void;
  // Renames keep the same ids, so the parent only needs to refresh its data.
  onFolderRenamed: () => void;
  onMatterRenamed: () => void;
  // Version 6.16 — a main parent (client) folder was moved to the Recycle
  // Bin; the parent refreshes so the card leaves the top wall.
  onClientFolderDeleted: (clientId: string) => void;
  onGrantsChanged: () => void;
  openDocumentPending: boolean;
  // Version 6.15 — fired after an upload batch finishes so the parent can
  // refresh: the new documents and mirrored folders appear on the wall.
  onUploadsComplete: () => void;
  // Version 6.43 — a notification deep link opens this client's ledger and,
  // when an invoice id is present, the invoice desk.
  billingDeepLink?: { clientId: string; invoiceId?: string; nonce: number } | null;
  onBillingDeepLinkHandled?: () => void;
}) {
  const [search, setSearch] = useState('');
  const [billingOpen, setBillingOpen] = useState(false);
  const [billingInvoiceId, setBillingInvoiceId] = useState<string | null>(null);

  // ── Version 6.15 — drag-and-drop upload state ────────────────────
  // pendingDrop: a collected drop waiting for the destination dialog.
  // uploadProgress: the per-file progress dialog (open while rows exist).
  // dragActive + dragDepth: the overlay. dragenter/dragleave fire on EVERY
  // child the pointer crosses, so a plain boolean flickers — the depth counter
  // only empties (overlay hides) when the pointer truly left the wall.
  const [pendingDrop, setPendingDrop] = useState<CollectedDrop | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{ rows: UploadRow[]; done: boolean } | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const dragDepth = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  // webkitdirectory is not a React prop — set it imperatively once, or React
  // would warn about an unknown DOM property on every render.
  useEffect(() => {
    const el = folderInputRef.current;
    if (el) {
      el.setAttribute('webkitdirectory', '');
      el.setAttribute('directory', '');
    }
  }, []);

  const needle = search.trim().toLowerCase();

  // Scope helpers: which client / subfolder are we standing in?
  const { client: activeClient, folder: activeFolder, matter: activeMatter } = findStanding(clients, filter);

  // A billing notification lands on the client it names. Wait for the parent's
  // filter to point at that client, open the dialog, then tell the shell the
  // hint has been consumed so a later re-render cannot reopen it.
  useEffect(() => {
    if (!billingDeepLink) return;
    if (!activeClient || activeClient.id !== billingDeepLink.clientId) return;
    // A notification is an external navigation event: force the dialog open
    // once the drive has moved to the client it names. The shell clears the
    // hint after this call, so the effect cannot fire again for the same link.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBillingInvoiceId(billingDeepLink.invoiceId ?? null);
    setBillingOpen(true);
    onBillingDeepLinkHandled?.();
  }, [billingDeepLink, activeClient, onBillingDeepLinkHandled]);

  // Version 6.22 — the billing-recents trail. Standing anywhere inside a
  // client's tree stamps a ClientVisit (upserted server-side, one row per
  // user × client, visitedAt bumped), which is what the billing dialog's
  // "Recent clients" strip reads. Fire-and-forget with the error swallowed:
  // a recents hiccup must never disturb the wall. Deps are the two stable
  // ids, not the filter object — re-navigating inside the SAME client does
  // not re-stamp, only entering a different client's tree does.
  const standingClientId = filter?.clientId ?? null;
  const activeClientId = activeClient?.id ?? null;
  useEffect(() => {
    if (!standingClientId || !activeClientId) return;
    void recordClientVisit(user.id, activeClientId).catch(() => undefined);
  }, [standingClientId, activeClientId, user.id]);

  // THE TOP WALL: one card per client — the folder named after the client.
  // Counts cover the whole client: every document and every subfolder across
  // all of its matters. Guests already receive a filtered slice, so their
  // wall only shows the clients they may see.
  const clientCards: FolderCardData[] = useMemo(() => {
    if (filter || needle) return [];
    return clients.map((c) => ({
      id: c.id,
      matterId: null,
      name: c.name,
      subtitle: c.industry ?? 'Client folder',
      totalDocs: c.matters.reduce((sum, m) => sum + m.documents.length, 0),
      // Direct children only — the folders you will SEE when you open the
      // card. (Nested folders live inside those, one click deeper.)
      subfolderCount: c.matters.reduce((sum, m) => sum + m.folders.filter((f) => f.parentId === null).length, 0),
    }));
  }, [clients, filter, needle]);

  // THE SUBFOLDER CARDS: what you see when standing INSIDE a folder. At the
  // client level that is the top-level folders of all its matters, flattened
  // into one list (the matter layer is invisible). Inside a subfolder it is
  // just that folder's children.
  const subfolderCards: FolderCardData[] = useMemo(() => {
    if (!filter || !activeClient || needle) return [];
    const cards: FolderCardData[] = [];
    if (!activeFolder) {
      for (const m of activeClient.matters) {
        for (const f of m.folders) {
          if (f.parentId !== null) continue;
          cards.push({
            id: f.id,
            matterId: f.matterId,
            name: f.name,
            subtitle: null,
            totalDocs: countDocsRecursive(m.folders, m.documents, f.id),
            subfolderCount: m.folders.filter((x) => x.parentId === f.id).length,
          });
        }
      }
    } else if (activeMatter) {
      for (const f of activeMatter.folders) {
        if (f.parentId !== activeFolder.id) continue;
        cards.push({
          id: f.id,
          matterId: f.matterId,
          name: f.name,
          subtitle: null,
          totalDocs: countDocsRecursive(activeMatter.folders, activeMatter.documents, f.id),
          subfolderCount: activeMatter.folders.filter((x) => x.parentId === f.id).length,
        });
      }
    }
    return cards;
  }, [filter, activeClient, activeFolder, activeMatter, needle]);

  // THE DOCUMENT CARDS: everything filed DIRECTLY where we stand (documents
  // inside subfolders appear one click deeper, exactly like Google Drive).
  const documentRows: CardRow[] = useMemo(() => {
    if (!filter || !activeClient || needle) return [];
    const rows: CardRow[] = [];
    if (!activeFolder) {
      for (const m of activeClient.matters) {
        for (const d of m.documents) {
          if (d.folderId !== null) continue;
          rows.push({ doc: d, clientName: activeClient.name, matterName: m.name, folders: m.folders, folderLabel: null });
        }
      }
    } else if (activeMatter) {
      for (const d of activeMatter.documents) {
        if (d.folderId !== activeFolder.id) continue;
        rows.push({
          doc: d,
          clientName: activeClient.name,
          matterName: activeMatter.name,
          folders: activeMatter.folders,
          folderLabel: folderPathLabel(activeMatter.folders, d.folderId!),
        });
      }
    }
    rows.sort((a, b) => new Date(b.doc.updatedAt).getTime() - new Date(a.doc.updatedAt).getTime());
    return rows;
  }, [filter, activeClient, activeFolder, activeMatter, needle]);

  // SEARCH DOCUMENTS: while typing, the standing scope is set aside and the
  // wall becomes the global document results.
  const searchRows: CardRow[] = useMemo(() => {
    if (!needle) return [];
    const all: CardRow[] = [];
    for (const c of clients) {
      for (const m of c.matters) {
        for (const d of m.documents) {
          if (!d.title.toLowerCase().includes(needle)) continue;
          all.push({
            doc: d,
            clientName: c.name,
            matterName: m.name,
            folders: m.folders,
            folderLabel: d.folderId ? folderPathLabel(m.folders, d.folderId) : null,
          });
        }
      }
    }
    all.sort((a, b) => new Date(b.doc.updatedAt).getTime() - new Date(a.doc.updatedAt).getTime());
    return all;
  }, [clients, needle]);

  // PLACE HITS: client folders and subfolders matching the needle — the
  // "Folders" section of the search results. Landing in a client hit opens
  // the client folder; landing in a folder hit opens that exact folder.
  // Version 6.5 — a matter REFERENCE match also lands in its client folder
  // (the matter itself is invisible, but its number must be findable).
  const placeHits: PlaceHit[] = useMemo(() => {
    if (!needle) return [];
    const hits: PlaceHit[] = [];
    for (const c of clients) {
      const clientDocs = c.matters.reduce((sum, m) => sum + m.documents.length, 0);
      const clientMatched = c.name.toLowerCase().includes(needle);
      if (clientMatched) {
        hits.push({
          kind: 'client',
          id: c.id,
          clientId: c.id,
          matterId: null,
          title: c.name,
          subtitle: c.industry ?? 'Client folder',
          docCount: clientDocs,
        });
      }
      for (const m of c.matters) {
        const referenceMatch = m.reference.toLowerCase().includes(needle);
        if (referenceMatch && !clientMatched) {
          hits.push({
            kind: 'client',
            id: c.id,
            clientId: c.id,
            matterId: null,
            title: c.name,
            subtitle: `Matter ${m.reference} — ${m.name}`,
            docCount: clientDocs,
          });
        }
        for (const f of m.folders) {
          if (!f.name.toLowerCase().includes(needle)) continue;
          hits.push({
            kind: 'folder',
            id: f.id,
            clientId: c.id,
            matterId: m.id,
            title: f.name,
            subtitle: `${c.name} · ${folderPathLabel(m.folders, f.id)}`,
            docCount: countDocsRecursive(m.folders, m.documents, f.id),
          });
        }
      }
    }
    return hits.slice(0, 8);
  }, [clients, needle]);

  const heading = needle
    ? 'Search results'
    : !filter
      ? 'Folders'
      : activeFolder
        ? activeFolder.name
        : (activeClient?.name ?? 'Folders');

  const subheading = needle
    ? `${plural(searchRows.length, 'document')} matching “${search.trim()}” across every folder you may read`
    : !filter
      ? `${plural(clientCards.length, 'folder')} — click a folder to open it`
      : activeFolder
        ? `${plural(subfolderCards.length, 'subfolder')} · ${plural(documentRows.length, 'document')} filed directly here`
        : `${plural(subfolderCards.length, 'subfolder')} · ${plural(documentRows.length, 'document')} filed directly in this folder`;

  const landIn = (hit: PlaceHit) => {
    if (hit.kind === 'client') {
      onFilterChange({ clientId: hit.clientId, matterId: null, folderId: null });
    } else if (hit.kind === 'folder' && hit.matterId) {
      onFilterChange({ clientId: hit.clientId, matterId: hit.matterId, folderId: hit.id });
    }
    setSearch('');
  };

  // Breadcrumb chain for the folder we stand in (root-first order).
  const folderChain = activeFolder && activeMatter ? folderPathNodes(activeMatter.folders, activeFolder.id) : [];

  const openFolder = (card: FolderCardData) => {
    if (!filter) return;
    onFilterChange({ clientId: filter.clientId, matterId: card.matterId, folderId: card.id });
  };

  // ── Version 6.15 — the upload runner ──────────────────────────────
  // Mirrors the dropped tree (find-or-create per segment, parents first), then
  // uploads the files ONE BY ONE into their folders — sequential on purpose:
  // the progress list stays true and a big drop never hammers the server with
  // parallel base64 payloads — then closes the batch with ONE summary call
  // (one audit headline + one owner bell row, never one per file).
  const runUpload = async (drop: CollectedDrop, dest: UploadDestination) => {
    setPendingDrop(null);
    const rows: UploadRow[] = drop.files.map((item) => ({
      name: item.file.name,
      size: item.file.size,
      relativePath: item.relativePath,
      status: 'pending' as const,
    }));
    setUploadProgress({ rows, done: false });
    const patchRow = (index: number, patch: Partial<UploadRow>) => {
      setUploadProgress((p) => (p ? { ...p, rows: p.rows.map((r, i) => (i === index ? { ...r, ...patch } : r)) } : p));
    };

    const destinationLabel = (folderId: string | null): string => {
      const client = clients.find((c) => c.id === dest.clientId);
      if (!client) return 'the drive';
      const matter = client.matters.find((m) => m.id === dest.matterId) ?? client.matters[0];
      if (!matter) return `${client.name} folder`;
      const base = folderId ? folderPathLabel(matter.folders, folderId) : `${client.name} folder root`;
      return `${client.name} / ${base}`;
    };

    let uploaded = 0;
    let skipped = 0;
    let failed = 0;
    let summaryFolderId: string | null = dest.folderId;

    try {
      // 1. The base: an explicitly requested new folder is find-or-created first.
      let baseFolderId = dest.folderId;
      if (dest.newFolderName) {
        const res = await ensureFolder(user.id, { matterId: dest.matterId, name: dest.newFolderName, parentId: dest.folderId });
        baseFolderId = res.folder.id;
        summaryFolderId = res.folder.id;
      }

      // 2. Mirror the dropped directory tree, parents before children.
      //    folderMap: relative directory path ('' = the base) -> folder id.
      //    ensureFolder reuses an existing sibling by name, so re-dropping the
      //    same tree never duplicates folders — it files into them.
      const folderMap = new Map<string, string | null>([['', baseFolderId]]);
      for (const dir of directoryPathsInOrder(drop.files)) {
        let parentPath = '';
        let parentId: string | null = baseFolderId;
        for (const segment of dir.split('/')) {
          const path = parentPath ? `${parentPath}/${segment}` : segment;
          const known = folderMap.get(path);
          if (known !== undefined) {
            parentId = known;
          } else {
            const res = await ensureFolder(user.id, { matterId: dest.matterId, name: segment, parentId });
            folderMap.set(path, res.folder.id);
            parentId = res.folder.id;
          }
          parentPath = path;
        }
      }

      // 3. The upload loop — one request per file. Files already pre-checked
      //    in the dialog are re-checked here (the honest last gate).
      for (let i = 0; i < drop.files.length; i++) {
        const item = drop.files[i];
        const problem = driveUploadProblem(item.file);
        if (problem) {
          patchRow(i, { status: 'skipped', message: driveUploadProblemMessage(problem) });
          skipped += 1;
          continue;
        }
        patchRow(i, { status: 'uploading' });
        const mapped = folderMap.get(directoryOf(item.relativePath));
        const folderId = mapped === undefined ? baseFolderId : mapped;
        const form = new FormData();
        form.append('file', item.file);
        form.append('matterId', dest.matterId);
        if (folderId) form.append('folderId', folderId);
        try {
          await uploadDriveFile(user.id, form);
          patchRow(i, { status: 'done' });
          uploaded += 1;
        } catch (err) {
          patchRow(i, { status: 'error', message: err instanceof MmgApiError ? err.errorText : 'The upload failed. Please try again.' });
          failed += 1;
        }
      }
    } catch {
      // Folder mirroring died mid-way — whatever is still pending has failed.
      setUploadProgress((p) =>
        p ? { ...p, rows: p.rows.map((r) => (r.status === 'pending' ? { ...r, status: 'error', message: 'Could not prepare the folders.' } : r)) } : p
      );
      failed += drop.files.length - uploaded - skipped;
    }

    // 4. ONE summary row + bell for the whole drop.
    if (uploaded > 0 || skipped > 0 || failed > 0) {
      void summarizeDriveUpload(user.id, { uploaded, skipped, failed, destinationLabel: destinationLabel(summaryFolderId) }).catch(() => undefined);
    }
    setUploadProgress((p) => (p ? { ...p, done: true } : p));
    onUploadsComplete();
  };

  // Where a drop would land right now — the overlay's honest hint text.
  const dropHint = !activeClient
    ? 'choose the client folder after dropping'
    : activeFolder
      ? `into ${activeClient.name} / ${folderPathLabel(activeMatter?.folders ?? [], activeFolder.id)}`
      : `into the ${activeClient.name} folder`;

  // The single decision both doors (drag and button) share — Version 6.17:
  // EVERY drop asks first via the destination dialog. Until now a folder tree
  // dropped inside a client landed automatically where we stood ("structure
  // is the intent"); the firm wants the CHOICE, so folder drops now ride the
  // same dialog — recreate the structure here (default, one click = the old
  // behaviour) or wrap everything in a newly named folder. The dialog keeps
  // the pre-checked file list, the client picker at the top of the drive and
  // the no-case-file guard (the runUpload call needs a matter).
  const acceptDrop = (drop: CollectedDrop) => {
    if (drop.files.length === 0 && drop.folderCount === 0) {
      if (drop.readErrors.length > 0) {
        toast.error(`Could not read ${drop.readErrors.length} item${drop.readErrors.length === 1 ? '' : 's'} — try copying them onto the desktop first.`);
      }
      return;
    }
    if (drop.folderCount > 0 && activeClient) {
      const matterId = (activeFolder ? activeMatter?.id : undefined) ?? activeClient.matters[0]?.id;
      if (!matterId) {
        toast.error('This client has no case file yet — ask a manager to create one.');
        return;
      }
    }
    setPendingDrop(drop);
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragActive(false);
    if (uploadProgress && !uploadProgress.done) {
      toast.error('An upload is already running — wait for it to finish.');
      return;
    }
    if (!canEditFloor(user.role)) {
      toast.error("You don't have access to upload documents yet.");
      return;
    }
    // collectFilesFromDataTransfer captures the DataTransfer items
    // SYNCHRONOUSLY inside this event — they die when the handler yields.
    void collectFilesFromDataTransfer(event.dataTransfer).then(acceptDrop);
  };

  const handleInputFiles = (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const drop = collectedFromInputFiles(input.files);
    input.value = ''; // allows re-picking the same folder next time
    acceptDrop(drop);
  };

  return (
    <div
      className="space-y-5"
      onDragEnter={(e) => {
        e.preventDefault();
        if (!canEditFloor(user.role)) return;
        dragDepth.current += 1;
        setDragActive(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragActive(false);
      }}
      onDrop={handleDrop}
    >
      {/* Version 6.15 — the drag overlay: the wall answers an OS drag with a
          clear statement of where things will land. pointer-events-none so it
          never steals the drop itself. */}
      {dragActive && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-6 backdrop-blur-sm">
          <div className="flex w-full max-w-md flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-primary bg-card px-8 py-10 text-center shadow-lg">
            <Upload className="h-8 w-8 text-primary" aria-hidden />
            <p className="text-base font-semibold">Drop to upload</p>
            <p className="text-sm text-muted-foreground">{dropHint}</p>
          </div>
        </div>
      )}
      {/* Toolbar: search + the buttons */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search folders, documents and matter numbers"
            className="pl-9"
            aria-label="Search folders, documents and matter numbers"
          />
          {search && (
            <button
              type="button"
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-sm p-0.5 text-muted-foreground hover:text-foreground"
              onClick={() => setSearch('')}
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Version 6.5 — the diary attach point for the CLIENT folder:
              standing inside one, an editor or above can hang a date on it. */}
          {filter && activeClient && !activeFolder && canEditFloor(user.role) && (
            <AddToCalendarDialog
              userId={user.id}
              target={{ kind: 'client', id: activeClient.id, name: activeClient.name, contextLabel: 'the client folder' }}
            />
          )}
          {canSeeBilling(user.role) && (
            // Version 6.22 — the Billing button is CONTEXT-AWARE: standing
            // inside a client's folder it opens the dialog STRAIGHT on that
            // client's ledger (initialClientId/Name come from the standing
            // breadcrumb); at the top of the drive it opens the firm view
            // with the recent-clients strip and search.
            <>
              <Button variant="outline" className="gap-2" onClick={() => { setBillingInvoiceId(null); setBillingOpen(true); }}>
                <CircleDollarSign className="h-4 w-4" />
                Billing
              </Button>
              <FirmBillingDialog
                /* Remount on each open (and when the standing client changes)
                   so its local view initializer is the reset — no effect that
                   writes state synchronously on open. */
                key={`${billingOpen ? 'open' : 'closed'}:${activeClient?.id ?? 'firm'}:${billingInvoiceId ?? 'none'}`}
                userId={user.id}
                userRole={user.role}
                open={billingOpen}
                onOpenChange={setBillingOpen}
                initialClientId={activeClient?.id ?? null}
                initialClientName={activeClient?.name ?? null}
                initialInvoiceId={billingInvoiceId}
              />
            </>
          )}
          {/* Version 6.15 — the Upload button: the no-drag door (touch and
              mobile have no drag-and-drop). Files and folders ride the exact
              same pipeline a drop does — destination dialog, mirroring,
              per-file progress. */}
          {canEditFloor(user.role) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="gap-2" disabled={!!uploadProgress && !uploadProgress.done}>
                  <Upload className="h-4 w-4" />
                  Upload
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => fileInputRef.current?.click()}>Upload files…</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => folderInputRef.current?.click()}>Upload a folder…</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <input ref={fileInputRef} type="file" multiple className="hidden" onChange={handleInputFiles} aria-hidden tabIndex={-1} />
          <input ref={folderInputRef} type="file" multiple className="hidden" onChange={handleInputFiles} aria-hidden tabIndex={-1} />
          <NewFolderDialog
            user={user}
            clients={clients}
            users={users}
            lockedClientId={filter?.clientId ?? null}
            lockedMatterId={filter?.matterId ?? null}
            lockedFolderId={filter?.folderId ?? null}
            onCreated={onFolderCreated}
            onClientFolderCreated={(clientId) => {
              onFilterChange({ clientId, matterId: null, folderId: null });
              onFolderCreated();
            }}
          />
          <NewDocumentDialog
            user={user}
            clients={clients}
            lockedClientId={filter?.clientId ?? null}
            lockedMatterId={filter?.matterId ?? null}
            lockedFolderId={filter?.folderId ?? null}
            locationLabel={
              !filter || !activeClient
                ? null
                : activeFolder
                  ? `${activeClient.name} / ${folderPathLabel(activeMatter?.folders ?? [], activeFolder.id)}`
                  : `${activeClient.name} folder`
            }
            onCreated={onDocumentCreated}
          />
        </div>
      </div>

      {/* Breadcrumb: the path back up, one clickable segment per level */}
      {filter && !needle && (
        <nav aria-label="Folder path" className="flex flex-wrap items-center gap-0.5 text-sm">
          <button
            type="button"
            className="rounded px-1.5 py-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            onClick={() => onFilterChange(null)}
          >
            All folders
          </button>
          {activeClient && (
            <>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <button
                type="button"
                className={cn(
                  'rounded px-1.5 py-0.5 transition-colors hover:bg-accent',
                  activeFolder ? 'text-muted-foreground hover:text-foreground' : 'font-medium text-foreground'
                )}
                onClick={() => onFilterChange({ clientId: activeClient.id, matterId: null, folderId: null })}
              >
                {activeClient.name}
              </button>
            </>
          )}
          {folderChain.map((f, i) => (
            <span key={f.id} className="flex items-center gap-0.5">
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <button
                type="button"
                className={cn(
                  'max-w-[220px] truncate rounded px-1.5 py-0.5 transition-colors hover:bg-accent',
                  i === folderChain.length - 1 ? 'font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'
                )}
                onClick={() => onFilterChange({ clientId: filter.clientId, matterId: f.matterId, folderId: f.id })}
              >
                {f.name}
              </button>
            </span>
          ))}
        </nav>
      )}

      {/* Heading */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold tracking-tight">{heading}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{subheading}</p>
          {/* The matter layer is hidden, but its name is the one thing a matter
              rename changes — show it here with its own three-dot menu. */}
          {filter && !needle && activeMatter && (
            <div className="mt-1.5 flex items-center gap-1.5">
              <span className="text-xs text-muted-foreground">Matter</span>
              <span className="max-w-[220px] truncate text-xs font-medium text-foreground" title={activeMatter.name}>
                {activeMatter.name}
              </span>
              <MatterActionsMenu user={user} users={users} matter={activeMatter} onRenamed={() => onMatterRenamed()} />
            </div>
          )}
        </div>
      </div>

      {/* THE WALL */}
      {needle ? (
        /* SEARCH RESULTS: folders first, then documents */
        <div className="space-y-5">
          {placeHits.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-muted-foreground">Folders</h3>
              <div className="grid gap-2 md:grid-cols-2">
                {placeHits.map((hit) => (
                  <button
                    key={`${hit.kind}-${hit.id}`}
                    type="button"
                    onClick={() => landIn(hit)}
                    className="flex items-start gap-3 rounded-lg border bg-card p-3 text-left transition-colors hover:border-primary/40 hover:bg-accent/40"
                  >
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                      <FolderOpen className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold">{hit.title}</span>
                        <Badge variant="outline" className="shrink-0 text-[10px] font-normal">
                          Folder
                        </Badge>
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-muted-foreground">{hit.subtitle}</span>
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">{plural(hit.docCount, 'doc')}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          <section className="space-y-3">
            <h3 className="text-sm font-semibold text-muted-foreground">Documents</h3>
            {searchRows.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
                No document matches “{search.trim()}”.{placeHits.length > 0 ? ' The matches above are folders.' : ''}
              </p>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
                {searchRows.map((row) => (
                  <DocumentCard
                    key={row.doc.id}
                    row={row}
                    user={user}
                    users={users}
                    grants={grants}
                    onOpen={onOpenDocument}
                    onDeleted={onDocumentDeleted}
                    onMoved={onDocumentMoved}
                    onGrantsChanged={onGrantsChanged}
                    openPending={openDocumentPending}
                  />
                ))}
              </div>
            )}
          </section>
        </div>
      ) : !filter ? (
        /* TOP WALL: folder cards only — never documents */
        clientCards.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
            No folders yet. Managers and owners can create the first client folder with New Folder.
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
            {clientCards.map((card) => (
              <FolderCard
                key={card.id}
                card={card}
                onOpen={() => onFilterChange({ clientId: card.id, matterId: null, folderId: null })}
                menu={
                  <ClientFolderActionsMenu user={user} card={card} onDeleted={onClientFolderDeleted} />
                }
              />
            ))}
          </div>
        )
      ) : subfolderCards.length === 0 && documentRows.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
          This folder is empty. Use New Folder or New Document to fill it.
        </p>
      ) : (
        <div className="space-y-6">
          {subfolderCards.length > 0 && (
            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-muted-foreground">Subfolders</h3>
              <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
                {subfolderCards.map((card) => (
                  <FolderCard
                    key={card.id}
                    card={card}
                    onOpen={() => openFolder(card)}
                    menu={
                      card.matterId ? (
                        <FolderActionsMenu
                          user={user}
                          users={users}
                          grants={grants}
                          folder={{ id: card.id, name: card.name }}
                          onGrantsChanged={onGrantsChanged}
                          onDeleted={onFolderDeleted}
                          onRenamed={() => onFolderRenamed()}
                        />
                      ) : undefined
                    }
                  />
                ))}
              </div>
            </section>
          )}

          <section className="space-y-3">
            {subfolderCards.length > 0 && <h3 className="text-sm font-semibold text-muted-foreground">Documents</h3>}
            {documentRows.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
                No documents are filed directly here — open a subfolder to go deeper.
              </p>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
                {documentRows.map((row) => (
                  <DocumentCard
                    key={row.doc.id}
                    row={row}
                    user={user}
                    users={users}
                    grants={grants}
                    onOpen={onOpenDocument}
                    onDeleted={onDocumentDeleted}
                    onMoved={onDocumentMoved}
                    onGrantsChanged={onGrantsChanged}
                    openPending={openDocumentPending}
                  />
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Version 6.15 — the upload dialogs: the destination question first,
          then the per-file progress. The destination dialog unmounts the
          moment a destination is confirmed; the progress dialog stays until
          the batch is finished and the person closes it. */}
      {pendingDrop && (
        <UploadDestinationDialog
          clients={clients}
          drop={pendingDrop}
          standing={{
            clientId: filter?.clientId ?? null,
            matterId: filter?.matterId ?? null,
            folderId: filter?.folderId ?? null,
            locationLabel:
              !filter || !activeClient
                ? null
                : activeFolder
                  ? `${activeClient.name} / ${folderPathLabel(activeMatter?.folders ?? [], activeFolder.id)}`
                  : `${activeClient.name} folder`,
          }}
          busy={!!uploadProgress && !uploadProgress.done}
          onConfirm={(dest) => void runUpload(pendingDrop, dest)}
          onCancel={() => setPendingDrop(null)}
        />
      )}
      {uploadProgress && (
        <UploadProgressDialog rows={uploadProgress.rows} done={uploadProgress.done} onClose={() => setUploadProgress(null)} />
      )}
    </div>
  );
}

// A folder card — the same card renders client folders (top wall) and
// subfolders (inside a folder). The optional `menu` slot carries the
// three-dot actions; client folders have none (sharing and deleting stay at
// the subfolder and document level, exactly where the access rules live).
function FolderCard({
  card,
  onOpen,
  menu,
}: {
  card: FolderCardData;
  onOpen: () => void;
  menu?: React.ReactNode;
}) {
  return (
    <Card
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        // Version 6.9 fix: the card answers only to its OWN focused keystroke.
        // Keydowns from a child control (the three-dot menu) or from INSIDE a
        // dialog bubble here through the REACT tree — Radix portals dialogs to
        // <body>, but React synthetic events follow the component tree — so a
        // space typed in the Add-to-calendar dialog's Label field used to
        // activate the card and navigate away, slamming the dialog shut.
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
      className="group cursor-pointer p-4 transition-all hover:border-primary/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2.5">
          <Folder className="mt-0.5 h-5 w-5 shrink-0 fill-amber-200/70 text-amber-600" aria-hidden />
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold leading-snug">{card.name}</h3>
            {card.subtitle && <p className="mt-0.5 truncate text-xs text-muted-foreground">{card.subtitle}</p>}
          </div>
        </div>
        {menu}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <Badge variant="outline" className="gap-1 text-[10px] font-normal" title="Documents anywhere inside, subfolders included">
          <FileText className="h-3 w-3 shrink-0" />
          {plural(card.totalDocs, 'document')}
        </Badge>
        {card.subfolderCount > 0 && (
          <Badge variant="outline" className="gap-1 text-[10px] font-normal" title="Folders you will see when you open this card">
            <Folder className="h-3 w-3 shrink-0" />
            {plural(card.subfolderCount, 'subfolder')}
          </Badge>
        )}
      </div>
    </Card>
  );
}

function DocumentCard({
  row,
  user,
  users,
  grants,
  onOpen,
  onDeleted,
  onMoved,
  onGrantsChanged,
  openPending,
}: {
  row: CardRow;
  user: LexUser;
  users: LexUser[];
  grants: GrantRow[];
  onOpen: (id: string) => void;
  onDeleted: (id: string, title: string) => void;
  onMoved: (doc: FullDocument) => void;
  onGrantsChanged: () => void;
  openPending: boolean;
}) {
  const { doc, clientName, matterName, folders, folderLabel } = row;
  return (
    <Card
      role="button"
      tabIndex={0}
      onClick={() => !openPending && onOpen(doc.id)}
      onKeyDown={(e) => {
        // Version 6.9 fix — same guard as FolderCard: the card answers only
        // for its own focused keystroke, never for one typed inside a dialog
        // or a child button (see the FolderCard note for the portal bubbling
        // story).
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen(doc.id);
        }
      }}
      className={cn(
        'group cursor-pointer p-4 transition-all hover:shadow-md hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        openPending && 'pointer-events-none opacity-60'
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2.5 min-w-0">
          <FileText className="mt-0.5 h-[18px] w-[18px] shrink-0 text-primary/70" />
          <div className="min-w-0">
            <h3 className="truncate text-sm font-semibold leading-snug">{doc.title}</h3>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {clientName} · {matterName}
            </p>
          </div>
        </div>
        <DocumentActionsMenu
          user={user}
          users={users}
          grants={grants}
          doc={doc}
          clientName={clientName}
          folders={folders}
          onDeleted={onDeleted}
          onMoved={onMoved}
          onGrantsChanged={onGrantsChanged}
          onConfidentialChanged={onGrantsChanged}
        />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {doc.isConfidential && (
          <Badge className="gap-1 border-amber-300 bg-amber-100 text-amber-800 hover:bg-amber-100">
            <Lock className="h-3 w-3" />
            Confidential
          </Badge>
        )}
        {doc.templateKey && (
          <Badge variant="secondary" className="max-w-[160px] truncate text-[10px]">
            {getTemplate(doc.templateKey).name}
          </Badge>
        )}
        {folderLabel && (
          <Badge variant="outline" className="max-w-[180px] truncate gap-1 text-[10px] font-normal">
            <Folder className="h-3 w-3 shrink-0" />
            {folderLabel}
          </Badge>
        )}
        <span className="ml-auto text-[11px] text-muted-foreground">
          Updated {format(new Date(doc.updatedAt), 'd MMM yyyy, HH:mm')}
        </span>
      </div>
    </Card>
  );
}

// (Version 6.5: the sidebar's folder map is gone, and with it the old
// re-export of FolderActionsMenu and RoleBadge that only the map imported.)
