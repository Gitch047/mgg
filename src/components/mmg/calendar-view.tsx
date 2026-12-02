'use client';

// CALENDAR view — the read side of the diary. Every date attached to a client
// folder, a folder or a document shows up on a month grid. Clicking an event
// says where it came from and can walk you there (into the client folder, into
// the folder, or into the document).
// The master-calendar toggle and the matter-file actions are role-gated here
// and re-checked by the API on every call. All times shown are Nairobi time.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  AlertTriangle,
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Folder,
  FolderOpen,
  Landmark,
  Loader2,
  Search,
  Send,
  Trash2,
  Undo2,
  Upload,
  Video,
} from 'lucide-react';
import { toast } from 'sonner';
import { eachDayOfInterval, endOfMonth, endOfWeek, format, isSameMonth, isToday, startOfMonth, startOfWeek } from 'date-fns';
import {
  canConfirmCalendarCompletion,
  canEditFloor,
  canManageAccess,
  canManageCourtDirectory,
  canSeeMasterCalendar,
  canVerifyWorkMaterial,
} from '@/lib/acl';
import {
  addCalendarWorkMaterial,
  checkCourtLink,
  deleteCalendarEvent,
  ensureFolder,
  fetchBootstrap,
  fetchCalendarEvents,
  keepCourtLink,
  MmgApiError,
  patchCalendarEvent,
  runCalendarReminders,
  uploadDriveFile,
} from '@/lib/mmg-api';
import type { BootstrapData, CalendarEventKind, CalendarEventRow, CalendarEventStatus, LexUser } from '@/lib/mmg-types';
import { driveUploadProblem, driveUploadProblemMessage } from '@/lib/drive-upload';
import { folderPathLabel } from '@/lib/folder-tree';
import { prepModeLabel } from '@/lib/prep-mode';
import {
  formatNairobiDate,
  isPublicHolidayNairobiDateKey,
  isWeekendNairobiDateKey,
  isValidNairobiTime,
  nairobiDateKey,
  publicHolidayNameNairobiDateKey,
} from '@/lib/nairobi-date';
import { cn } from '@/lib/utils';
import {
  CALENDAR_EVENT_TYPE_LABELS,
  CALENDAR_EVENT_TYPES,
  COURT_LINK_CHECK_DAYS,
  calendarEventTypeLabel,
  isCalendarEventType,
  usualMaterialHint,
  type CalendarEventType,
} from '@/lib/event-types';
import { addDaysToNairobiDateKey } from '@/lib/nairobi-date';
import { NewCalendarEventDialog } from '@/components/mmg/new-calendar-event-dialog';
import { CourtDirectoryDialog } from '@/components/mmg/court-directory-dialog';

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Where the event came from, as one human line + a badge label.
function describeSource(event: CalendarEventRow): { label: string; line: string } {
  if (event.client) return { label: 'Client folder', line: `${event.client.name} (client folder)` };
  if (event.folder) {
    return {
      label: 'Folder',
      line: `${event.folder.matter.client.name} · ${event.folder.matter.reference} — ${event.folder.name}`,
    };
  }
  if (event.document) {
    return {
      label: 'Document',
      line: `${event.document.matter.client.name} · ${event.document.matter.reference} — ${event.document.title}`,
    };
  }
  return { label: 'Unknown', line: 'Unknown source' };
}

// Stored event dates are noon UTC — the shared Nairobi helper turns them into
// the wall-clock day shown to the user. The grid bucket uses the raw date part,
// which the same noon rule keeps identical.
function formatNairobiClock(time: string): string {
  if (!isValidNairobiTime(time)) return `${time} Nairobi`;
  const [rawHour, minute] = time.split(':');
  const hour = Number(rawHour ?? 0);
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}:${minute} ${suffix} Nairobi`;
}

function pricingKes(value: number): string {
  return `KES ${value.toLocaleString('en-KE', { maximumFractionDigits: Number.isInteger(value) ? 0 : 2 })}`;
}

function workMaterialLabel(status: CalendarEventRow['workMaterialStatus']): string {
  if (status === 'CHECKED') return 'Checked';
  if (status === 'NOT_NEEDED') return 'Marked not needed';
  if (status === 'ADDED') return 'Added';
  return 'Nothing added yet';
}

function isOverdue(event: CalendarEventRow): boolean {
  return nairobiDateKey(event.date) < nairobiDateKey() && event.status !== 'COMPLETED';
}

// The prompt is advisory. A link with no recorded check, or one older than the
// firm's 30-day check window, offers the three plain answers. It never changes
// the link or the calendar date until someone clicks one of them.
function courtLinkNeedsCheck(event: CalendarEventRow): boolean {
  if (!event.hearingLink) return false;
  const checked = event.hearingLink.lastCheckedAt;
  if (!checked) return true;
  try {
    return nairobiDateKey(checked) < addDaysToNairobiDateKey(nairobiDateKey(), -COURT_LINK_CHECK_DAYS);
  } catch {
    return true;
  }
}

// The date's own kind always owns the word and the colour. Work material has
// its own badge — it never takes over the "Actual event" / "Prep Event" label.
// Solid fills with white text give the two date kinds the strongest contrast.
function eventTone(event: CalendarEventRow): { label: string; className: string } {
  if (event.kind === 'PREP') {
    return { label: 'Prep Event', className: 'border-teal-700 bg-teal-700 text-white' };
  }
  return { label: 'Actual event', className: 'border-red-700 bg-red-700 text-white' };
}

// A grid chip counts only words in the stored title. The Nairobi clock prefix
// and the kind suffix are rendered beside the name, never inside this count;
// a legacy title carrying either is normalised before the words are taken.
function shortChipTitle(title: string): string {
  const cleaned = title
    .replace(/^\s*\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?\s*Nairobi\s*[·—-]?\s*/i, '')
    .replace(/\s*[·—-]?\s*\((?:Actual event|Prep Event|Prep date)\)\s*$/i, '')
    .trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  return words.length > 3 ? `${words.slice(0, 3).join(' ')}…` : words.join(' ');
}

function chipName(event: CalendarEventRow): string {
  const label = shortChipTitle(event.title);
  return event.kind === 'PREP' ? `Prep Event — ${label}` : label;
}

// Checked stays blue; slate is for waivers. Amber is reserved for warnings:
// an overdue date with material linked gets the highlight, nothing else does.
function workMaterialTone(status: CalendarEventRow['workMaterialStatus'], overdue = false): string {
  if (status === 'CHECKED') return 'border-sky-600 bg-sky-50 text-sky-900';
  if (status === 'NOT_NEEDED') return 'border-slate-400 bg-slate-100 text-slate-700';
  if (status === 'ADDED' && overdue) return 'border-amber-500 bg-amber-50 text-amber-900 ring-1 ring-amber-400';
  return '';
}

// The documents in the event's matter, as offered by the same bootstrap the
// drive uses. A confidential document the caller cannot see is already absent.
function matterDocuments(event: CalendarEventRow, boot: BootstrapData | null): { id: string; title: string; context: string }[] {
  if (!boot) return [];
  const matter = event.folder?.matter ?? event.document?.matter ?? null;
  const clients = matter
    ? boot.clients.filter((client) => client.id === matter.client.id)
    : event.client
      ? boot.clients.filter((client) => client.id === event.client?.id)
      : [];
  return clients
    .flatMap((client) =>
      client.matters
        .filter((candidate) => !matter || candidate.id === matter.id)
        .flatMap((candidate) => candidate.documents.map((doc) => ({
          id: doc.id,
          title: doc.title,
          context: `${client.name} · ${candidate.reference}`,
        })))
    )
    .sort((a, b) => a.title.localeCompare(b.title));
}

// Whole folders are LIVE work material: the link points at the folder, so
// documents filed there later stay part of this date.
function matterFolders(event: CalendarEventRow, boot: BootstrapData | null): { id: string; label: string }[] {
  if (!boot) return [];
  const matter = event.folder?.matter ?? event.document?.matter ?? null;
  const clients = matter
    ? boot.clients.filter((client) => client.id === matter.client.id)
    : event.client
      ? boot.clients.filter((client) => client.id === event.client?.id)
      : [];
  return clients
    .flatMap((client) =>
      client.matters
        .filter((candidate) => !matter || candidate.id === matter.id)
        .flatMap((candidate) =>
          candidate.folders.map((folder) => ({
            id: folder.id,
            label: `${folderPathLabel(candidate.folders, folder.id)} — ${candidate.reference}`,
          }))
        )
    )
    .sort((a, b) => a.label.localeCompare(b.label));
}

function withoutExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

export function CalendarView({
  user,
  onOpenClient,
  onOpenFolder,
  onOpenDocument,
  onChanged,
  focusEventId,
  onFocusEventHandled,
}: {
  user: LexUser;
  onOpenClient: (clientId: string) => void;
  onOpenFolder: (clientId: string, matterId: string, folderId: string) => void;
  onOpenDocument: (id: string) => void;
  onChanged?: () => void;
  // Version 6.43 — a notification opens the exact calendar date.
  focusEventId?: string | null;
  onFocusEventHandled?: () => void;
}) {
  const [events, setEvents] = useState<CalendarEventRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [cursor, setCursor] = useState<Date>(() => startOfMonth(new Date()));
  const [selected, setSelected] = useState<CalendarEventRow | null>(null);
  const [removing, setRemoving] = useState(false);
  const [newEventOpen, setNewEventOpen] = useState(false);
  const [view, setView] = useState<'mine' | 'all'>('mine');
  const [kindFilter, setKindFilter] = useState<'' | CalendarEventKind>('');
  const [statusFilter, setStatusFilter] = useState<'' | CalendarEventStatus>('');
  const [search, setSearch] = useState('');
  const [courtOpen, setCourtOpen] = useState(false);
  const [boot, setBoot] = useState<BootstrapData | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerDoc, setPickerDoc] = useState('');
  const [pickerFolder, setPickerFolder] = useState('');
  const [pickerBusy, setPickerBusy] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadMatterId, setUploadMatterId] = useState('');
  const [uploadRename, setUploadRename] = useState(false);
  const [uploadName, setUploadName] = useState('');
  const [uploadNewFolder, setUploadNewFolder] = useState(false);
  const [uploadFolderName, setUploadFolderName] = useState('');
  const [uploadBusy, setUploadBusy] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const [reason, setReason] = useState('');
  // Version 6.43 — Owner/Admin send-back note for a proposed completion.
  const [sendBackOpen, setSendBackOpen] = useState(false);
  const [completionNote, setCompletionNote] = useState('');
  const [mismatchNote, setMismatchNote] = useState('');
  const [working, setWorking] = useState(false);
  const remindersRunFor = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const master = canSeeMasterCalendar(user.role);
  const manager = canVerifyWorkMaterial(user.role);
  const canConfirmCompletion = canConfirmCalendarCompletion(user.role);
  const canCreate = canEditFloor(user.role);
  const effectiveView: 'mine' | 'all' = master ? view : 'mine';

  const load = useCallback(async () => {
    try {
      const res = await fetchCalendarEvents(user.id, effectiveView, {
        ...(kindFilter ? { kind: kindFilter } : {}),
        ...(statusFilter ? { status: statusFilter } : {}),
      });
      setEvents(res.events);
    } catch (err) {
      if (!(err instanceof MmgApiError) || err.status !== 403) {
        toast.error('Could not load the calendar.');
      }
    } finally {
      setLoading(false);
    }
  }, [user.id, effectiveView, kindFilter, statusFilter]);

  useEffect(() => {
    // Intentional mount-fetch — same post-hydration convention as
    // editor-view's pageSetup load.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  // A notification can name one date. Once the list carries it, open the
  // dialog and move the grid to that month; the shell then clears the hint.
  useEffect(() => {
    if (!focusEventId) return;
    const target = events.find((event) => event.id === focusEventId);
    if (!target) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelected(target);
    setCursor(startOfMonth(new Date(target.date)));
    onFocusEventHandled?.();
  }, [focusEventId, events, onFocusEventHandled]);

  // One idempotent sweep per signed-in account per mounted calendar. The route
  // dedupes bells by date, so repeated calls are harmless — but there is no
  // reason to call it on every render or every filter change.
  useEffect(() => {
    if (remindersRunFor.current === user.id) return;
    remindersRunFor.current = user.id;
    void runCalendarReminders(user.id).catch(() => undefined);
  }, [user.id]);

  // One bootstrap load serves both the "Add to matter file" picker and the
  // manager's assignment controls. It runs only when one of them is actually
  // needed, and only once while the data is still in hand.
  const loadBoot = useCallback(async () => {
    try {
      const res = await fetchBootstrap(user.id);
      setBoot(res);
    } catch {
      toast.error('Could not load the matter documents.');
    }
  }, [user.id]);

  useEffect(() => {
    if (!pickerOpen && !(manager && selected)) return;
    if (boot) return;
    // Intentional mount-fetch — same post-hydration convention as the calendar
    // load above and editor-view's pageSetup load.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadBoot();
  }, [pickerOpen, manager, selected, boot, loadBoot]);

  const visibleEvents = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return events;
    return events.filter((event) =>
      [
        event.title,
        event.notes ?? '',
        event.client?.name ?? '',
        event.folder?.matter.reference ?? '',
        event.folder?.matter.name ?? '',
        event.document?.title ?? '',
        event.assignedTo?.name ?? '',
        event.court?.name ?? '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(term)
    );
  }, [events, search]);

  // Staff for the assignment control come from the same bootstrap the drive
  // uses.
  const staff = useMemo(() => (boot?.users ?? []).filter((u) => !u.isClient), [boot]);

  // Version 6.43 - the maintained directory is the source. Calendar labels are
  // only a fallback for old deployments whose bootstrap predates the directory.
  const eventDepartments = useMemo(() => {
    const managed = (boot?.departments ?? [])
      .filter((department) => department.active)
      .map((department) => ({ id: department.id, name: department.name }));
    if (managed.length > 0) return managed;
    const map = new Map<string, string>();
    for (const event of events) {
      if (event.department) map.set(event.department.id, event.department.name);
    }
    if (selected?.department) map.set(selected.department.id, selected.department.name);
    return [...map.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [boot, events, selected]);

  // Where a newly uploaded file can land. A folder/document date already knows
  // its matter; a client-level date can use any of that client's matters.
  const uploadMatters = useMemo(() => {
    if (!selected) return [];
    const matter = selected.folder?.matter ?? selected.document?.matter ?? null;
    if (matter) return [{ id: matter.id, label: `${matter.reference} — ${matter.name}` }];
    if (selected.client) {
      const client = boot?.clients.find((candidate) => candidate.id === selected.client?.id);
      return (client?.matters ?? []).map((candidate) => ({ id: candidate.id, label: `${candidate.reference} — ${candidate.name}` }));
    }
    return [];
  }, [selected, boot]);
  const activeUploadMatterId = uploadMatters.some((matter) => matter.id === uploadMatterId)
    ? uploadMatterId
    : uploadMatters[0]?.id ?? '';

  // Bucket the events by their all-day date (UTC date part = Nairobi date
  // part, thanks to the noon-UTC storage rule).
  const byDay = useMemo(() => {
    const map = new Map<string, CalendarEventRow[]>();
    for (const event of visibleEvents) {
      const key = event.date.slice(0, 10);
      const list = map.get(key) ?? [];
      list.push(event);
      map.set(key, list);
    }
    return map;
  }, [visibleEvents]);

  // Six weeks of days covering the visible month (Sunday-start, matching the
  // WEEKDAY_LABELS row above).
  const days = useMemo(
    () =>
      eachDayOfInterval({
        start: startOfWeek(startOfMonth(cursor)),
        end: endOfWeek(endOfMonth(cursor)),
      }),
    [cursor]
  );

  const openSource = (event: CalendarEventRow) => {
    if (event.client) {
      setSelected(null);
      onOpenClient(event.client.id);
    } else if (event.folder) {
      setSelected(null);
      onOpenFolder(event.folder.matter.client.id, event.folder.matter.id, event.folder.id);
    } else if (event.document) {
      setSelected(null);
      onOpenDocument(event.document.id);
    }
  };

  const removeEvent = async (event: CalendarEventRow) => {
    setRemoving(true);
    try {
      const result = await deleteCalendarEvent(user.id, event.id);
      toast.success('Moved to the Recycle Bin', {
        description: result.message ?? 'An Owner or Admin will review it before anything is permanent.',
      });
      setSelected(null);
      await load();
      onChanged?.();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not remove the date.');
    } finally {
      setRemoving(false);
    }
  };

  const openPicker = () => {
    setPickerDoc('');
    setPickerFolder('');
    setUploadFile(null);
    setUploadMatterId(uploadMatters[0]?.id ?? '');
    setUploadRename(false);
    setUploadName('');
    setUploadNewFolder(false);
    setUploadFolderName('');
    if (fileInputRef.current) fileInputRef.current.value = '';
    setPickerOpen(true);
  };

  const addMaterial = async () => {
    if (!selected || !pickerDoc) {
      toast.error('Pick a document from the matter folder.');
      return;
    }
    setPickerBusy(true);
    try {
      const res = await addCalendarWorkMaterial(user.id, selected.id, { documentId: pickerDoc });
      toast.success('Added to the matter file.');
      setPickerOpen(false);
      if (res.event) setSelected(res.event);
      await load();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not add the document to this date.');
    } finally {
      setPickerBusy(false);
    }
  };

  const addFolderMaterial = async () => {
    if (!selected || !pickerFolder) {
      toast.error('Pick a folder from the matter.');
      return;
    }
    setPickerBusy(true);
    try {
      const res = await addCalendarWorkMaterial(user.id, selected.id, { folderId: pickerFolder });
      toast.success('Folder added to the matter file.');
      setPickerOpen(false);
      if (res.event) setSelected(res.event);
      await load();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not add the folder to this date.');
    } finally {
      setPickerBusy(false);
    }
  };

  const uploadAndAdd = async () => {
    if (!selected || !uploadFile) {
      toast.error('Choose a file to add.');
      return;
    }
    const matterId = activeUploadMatterId;
    if (!matterId) {
      toast.error('Pick the matter for this file.');
      return;
    }
    const problem = driveUploadProblem(uploadFile);
    if (problem) {
      toast.error(driveUploadProblemMessage(problem));
      return;
    }
    const finalName = uploadRename && uploadName.trim() ? uploadName.trim() : uploadFile.name;
    const newFolderName = uploadFolderName.trim() || withoutExtension(finalName);
    setUploadBusy(true);
    try {
      const form = new FormData();
      form.append('file', uploadFile);
      form.append('matterId', matterId);
      if (uploadRename) form.append('renameTo', finalName);

      let target: { folderId?: string; documentId?: string } = {};
      if (uploadNewFolder) {
        const ensured = await ensureFolder(user.id, { matterId, name: newFolderName });
        form.append('folderId', ensured.folder.id);
        target = { folderId: ensured.folder.id };
      }

      const created = await uploadDriveFile(user.id, form);
      if (!uploadNewFolder) target = { documentId: created.document.id };
      const res = await addCalendarWorkMaterial(user.id, selected.id, target);
      toast.success('Uploaded and added to the matter file.');
      setPickerOpen(false);
      setUploadFile(null);
      setUploadRename(false);
      setUploadName('');
      setUploadNewFolder(false);
      setUploadFolderName('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (res.event) setSelected(res.event);
      await load();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not add the new file to this date.');
    } finally {
      setUploadBusy(false);
    }
  };

  const applyPatch = async (body: Parameters<typeof patchCalendarEvent>[2], message: string) => {
    if (!selected) return;
    setWorking(true);
    try {
      const res = await patchCalendarEvent(user.id, selected.id, body);
      toast.success(message);
      setSelected(res.event);
      setReasonOpen(false);
      setReason('');
      await load();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not save the change.');
    } finally {
      setWorking(false);
    }
  };

  // Completion is proposed by whoever did the work; only Owner/Admin can
  // confirm it or send it back with the note Billing will read.
  const setCompletion = async (action: 'PROPOSE' | 'CONFIRM' | 'SEND_BACK') => {
    if (!selected) return;
    if (action === 'SEND_BACK' && !completionNote.trim()) {
      toast.error('Say what still needs work before sending the date back.');
      return;
    }
    await applyPatch(
      {
        completionAction: action,
        ...(action === 'SEND_BACK' ? { needsWorkNote: completionNote.trim() } : {}),
      },
      action === 'PROPOSE'
        ? 'Completion proposed. An Owner or Admin must confirm it before Billing can approve the charge.'
        : action === 'CONFIRM'
          ? 'Completion confirmed. The ARO charge can now be approved in Billing.'
          : 'Sent back for more work. The assignee has the note.'
    );
    setSendBackOpen(false);
    setCompletionNote('');
  };

  // Three separate answers to the amber court-link prompt. "Check link" uses
  // the existing refresh path on THIS date only; "Link checked today" records
  // who checked the curated directory link; "Keep this link" changes nothing
  // and only records the decision in the audit trail.
  const checkLinkFromDirectory = async () => {
    await applyPatch({ refreshMeetingUrl: true }, 'Checked against the directory; this date now uses the curated link.');
  };

  const markLinkCheckedToday = async () => {
    if (!selected?.hearingLink) return;
    setWorking(true);
    try {
      const res = await checkCourtLink(user.id, selected.hearingLink.id);
      setSelected((current) =>
        current && current.hearingLink
          ? { ...current, hearingLink: { ...current.hearingLink, ...res.link } }
          : current
      );
      toast.success('Link checked today.', { description: `Recorded for ${user.name} in the audit trail.` });
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not record the link check.');
    } finally {
      setWorking(false);
    }
  };

  const keepCurrentLink = async () => {
    if (!selected) return;
    setWorking(true);
    try {
      await keepCourtLink(user.id, selected.id);
      toast.success('Kept the current link on this date.', { description: 'The court directory was not changed.' });
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not record that decision.');
    } finally {
      setWorking(false);
    }
  };

  const monthLabel = format(cursor, 'MMMM yyyy');
  const selectedTone = selected ? eventTone(selected) : null;
  const selectedOverdue = selected ? isOverdue(selected) : false;
  const documentOptions = selected ? matterDocuments(selected, boot) : [];
  const folderOptions = selected ? matterFolders(selected, boot) : [];
  const canAddMaterial = selected
    ? selected.assignedToId === user.id || (!selected.assignedToId && selected.createdBy === user.name) || manager
    : false;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-tight">Calendar</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Dates attached to client folders, folders and documents — the firm&apos;s diary, all times Nairobi.
          </p>
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          {canCreate && (
            <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={() => setNewEventOpen(true)}>
              <CalendarPlus className="h-4 w-4" />
              New event
            </Button>
          )}
          {canManageCourtDirectory(user.role) && (
            <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={() => setCourtOpen(true)}>
              <Landmark className="h-4 w-4" />
              Court links
            </Button>
          )}
          <Button variant="outline" size="icon" className="h-8 w-8" aria-label="Previous month" onClick={() => setCursor((m) => startOfMonth(new Date(m.getFullYear(), m.getMonth() - 1, 1)))}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="sm" className="h-8 px-3" onClick={() => setCursor(startOfMonth(new Date()))}>
            Today
          </Button>
          <Button variant="outline" size="icon" className="h-8 w-8" aria-label="Next month" onClick={() => setCursor((m) => startOfMonth(new Date(m.getFullYear(), m.getMonth() + 1, 1)))}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {master && (
          <div className="flex items-center rounded-md border bg-muted/40 p-0.5" role="group" aria-label="Calendar view">
            <Button
              type="button"
              size="sm"
              variant={view === 'mine' ? 'secondary' : 'ghost'}
              className="h-7 px-2.5 text-xs"
              aria-pressed={view === 'mine'}
              onClick={() => setView('mine')}
            >
              My calendar
            </Button>
            <Button
              type="button"
              size="sm"
              variant={view === 'all' ? 'secondary' : 'ghost'}
              className="h-7 px-2.5 text-xs"
              aria-pressed={view === 'all'}
              onClick={() => setView('all')}
            >
              Master calendar
            </Button>
          </div>
        )}
        <Select value={kindFilter || 'all'} onValueChange={(v) => setKindFilter(v === 'all' ? '' : (v as CalendarEventKind))}>
          <SelectTrigger className="h-8 w-40 text-xs" aria-label="Filter by kind">
            <SelectValue placeholder="All kinds" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All kinds</SelectItem>
            <SelectItem value="ACTUAL">Actual event</SelectItem>
            <SelectItem value="PREP">Prep Event</SelectItem>
          </SelectContent>
        </Select>
        <Select value={statusFilter || 'all'} onValueChange={(v) => setStatusFilter(v === 'all' ? '' : (v as CalendarEventStatus))}>
          <SelectTrigger className="h-8 w-40 text-xs" aria-label="Filter by status">
            <SelectValue placeholder="All statuses" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="SCHEDULED">Scheduled</SelectItem>
            <SelectItem value="COMPLETED">Completed</SelectItem>
            <SelectItem value="MISSED">Missed</SelectItem>
          </SelectContent>
        </Select>
        <div className="relative min-w-44 flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search dates, people, matters"
            className="h-8 pl-8 text-xs"
            aria-label="Search calendar"
          />
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        Deep red dates are the real event. Deep teal dates are Prep Events for the firm.
      </p>

      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">{monthLabel}</p>
        {loading && (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
          </span>
        )}
      </div>

      <Card className="overflow-hidden p-0">
        <CardContent className="p-0">
          <div className="grid grid-cols-7 border-b bg-muted/50">
            {WEEKDAY_LABELS.map((d) => (
              <div key={d} className="px-2 py-2 text-center text-xs font-medium text-muted-foreground">
                {d}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {days.map((day) => {
              const key = format(day, 'yyyy-MM-dd');
              const dayEvents = byDay.get(key) ?? [];
              const outside = !isSameMonth(day, cursor);
              const weekend = isWeekendNairobiDateKey(key);
              const holiday = isPublicHolidayNairobiDateKey(key);
              const holidayName = publicHolidayNameNairobiDateKey(key);
              return (
                <div
                  key={key}
                  className={cn(
                    'min-h-[92px] border-b border-r px-1.5 py-1.5 sm:min-h-[104px]',
                    outside && 'bg-muted/30 text-muted-foreground',
                    (weekend || holiday) && !outside && 'bg-muted/20',
                    '[&:nth-child(7n)]:border-r-0'
                  )}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={cn(
                        'inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs tabular-nums',
                        isToday(day) ? 'bg-primary font-semibold text-primary-foreground' : outside ? 'text-muted-foreground/70' : ''
                      )}
                      title={holidayName ?? undefined}
                    >
                      {format(day, 'd')}
                    </span>
                  </div>
                  <div className="mt-1 space-y-1">
                    {dayEvents.slice(0, 3).map((event) => {
                      const tone = eventTone(event);
                      const overdue = isOverdue(event);
                      return (
                        <button
                          key={event.id}
                          type="button"
                          onClick={() => setSelected(event)}
                          className={cn(
                            'block w-full truncate rounded border px-1.5 py-0.5 text-left text-[11px] font-medium transition-colors hover:brightness-95',
                            tone.className,
                            overdue && 'ring-1 ring-amber-500'
                          )}
                          title={`${event.title} — ${tone.label} — ${describeSource(event).line}`}
                        >
                          {overdue && <AlertTriangle className="mr-1 inline h-3 w-3 align-[-2px] text-amber-600" />}
                          {event.kind === 'PREP' ? (
                            <Clock className="mr-1 inline h-3 w-3 align-[-2px]" />
                          ) : (
                            <CalendarDays className="mr-1 inline h-3 w-3 align-[-2px]" />
                          )}
                          {event.startTime && !event.allDay ? `${formatNairobiClock(event.startTime)} · ` : ''}
                          {chipName(event)}
                          {event.kind === 'ACTUAL' && <span className="font-normal"> ({tone.label})</span>}
                        </button>
                      );
                    })}
                    {dayEvents.length > 3 && (
                      <button
                        type="button"
                        onClick={() => setSelected(dayEvents[3])}
                        className="block px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        +{dayEvents.length - 3} more
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {visibleEvents.length === 0 && !loading && (
        <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          No dates match this view. Use &quot;New event&quot; above, or stand in any client folder, folder or document and choose &quot;Add to calendar&quot; — the date will appear here.
        </p>
      )}

      {/* Create straight from the calendar; the event must still be tied to one
          file or folder via the picker. */}
      {canCreate && (
        <NewCalendarEventDialog
          userId={user.id}
          open={newEventOpen}
          onOpenChange={setNewEventOpen}
          onCreated={() => void load()}
        />
      )}

      {canManageCourtDirectory(user.role) && (
        <CourtDirectoryDialog user={user} open={courtOpen} onOpenChange={setCourtOpen} />
      )}

      {/* "Add to matter file" — a small document picker from the event's matter. */}
      <Dialog open={pickerOpen} onOpenChange={(o) => !o && setPickerOpen(false)}>
        <DialogContent onClick={(e) => e.stopPropagation()}>
          <DialogHeader>
            <DialogTitle>Add to matter file</DialogTitle>
            <DialogDescription>
              Pick a document or a whole folder from this matter. It stays where it is; it is linked to this date as work material.
              {selected && selected.kind === 'ACTUAL' && (
                <span className="mt-1 block text-xs text-muted-foreground">{usualMaterialHint(selected.eventType)}</span>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="cal-material-doc">Work material document</Label>
            <Select
              value={pickerDoc}
              onValueChange={(value) => {
                setPickerDoc(value);
                if (value) setPickerFolder('');
              }}
            >
              <SelectTrigger id="cal-material-doc" className="w-full">
                <SelectValue placeholder={documentOptions.length ? 'Pick a document' : 'No documents in this matter yet'} />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {documentOptions.map((doc) => (
                  <SelectItem key={doc.id} value={doc.id}>
                    {doc.title} — {doc.context}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5 rounded-md border px-3 py-2.5">
            <Label htmlFor="cal-material-folder">Or pick a whole folder</Label>
            <Select
              value={pickerFolder}
              onValueChange={(value) => {
                setPickerFolder(value);
                if (value) setPickerDoc('');
              }}
              disabled={pickerBusy}
            >
              <SelectTrigger id="cal-material-folder" className="w-full">
                <SelectValue placeholder={folderOptions.length ? 'Pick a folder' : 'No folders in this matter yet'} />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {folderOptions.map((folder) => (
                  <SelectItem key={folder.id} value={folder.id}>
                    {folder.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              Live link: documents added to this folder later stay part of the date&apos;s work material.
            </p>
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              disabled={pickerBusy || uploadBusy || !pickerFolder}
              onClick={() => void addFolderMaterial()}
            >
              {pickerBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Folder className="h-3.5 w-3.5" />}
              Add folder to matter file
            </Button>
          </div>

          <div className="space-y-2 border-t pt-4">
            <div>
              <p className="text-sm font-medium">Or add a new file to the matter</p>
              <p className="text-xs text-muted-foreground">
                The file goes into the same matter as this date and is added here as work material.
              </p>
            </div>
            {uploadMatters.length === 0 ? (
              <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
                {boot
                  ? 'This date is not attached to a matter, so a new file cannot be added here.'
                  : 'Loading the matters for this date…'}
              </p>
            ) : (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="cal-upload-file">New file</Label>
                  <Input
                    id="cal-upload-file"
                    ref={fileInputRef}
                    type="file"
                    disabled={uploadBusy}
                    className="h-auto py-1.5 text-xs"
                    onChange={(e) => {
                      const file = e.target.files?.[0] ?? null;
                      setUploadFile(file);
                      setUploadRename(false);
                      setUploadName(file?.name ?? '');
                      setUploadNewFolder(false);
                      setUploadFolderName(file ? withoutExtension(file.name) : '');
                    }}
                  />
                </div>
                {uploadMatters.length > 1 ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="cal-upload-matter">Matter</Label>
                    <Select value={activeUploadMatterId} onValueChange={setUploadMatterId} disabled={uploadBusy}>
                      <SelectTrigger id="cal-upload-matter" className="w-full">
                        <SelectValue placeholder="Pick a matter" />
                      </SelectTrigger>
                      <SelectContent className="max-h-72">
                        {uploadMatters.map((matter) => (
                          <SelectItem key={matter.id} value={matter.id}>
                            {matter.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">Matter: {uploadMatters[0]?.label}</p>
                )}
                {uploadFile ? (
                  <div className="space-y-2 rounded-md bg-muted/40 px-3 py-2.5">
                    <label className="flex items-start gap-2 text-xs">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={uploadNewFolder}
                        disabled={uploadBusy}
                        onChange={(e) => setUploadNewFolder(e.target.checked)}
                      />
                      <span>
                        <span className="font-medium">Create a new folder for this file</span>
                        <span className="block text-muted-foreground">The folder is created inside the matter and linked to this date.</span>
                      </span>
                    </label>
                    {uploadNewFolder ? (
                      <div className="space-y-1.5">
                        <Label htmlFor="cal-upload-folder">New folder name</Label>
                        <Input
                          id="cal-upload-folder"
                          value={uploadFolderName}
                          disabled={uploadBusy}
                          onChange={(e) => setUploadFolderName(e.target.value)}
                          className="h-8 text-xs"
                        />
                      </div>
                    ) : null}
                    <label className="flex items-start gap-2 text-xs">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={uploadRename}
                        disabled={uploadBusy}
                        onChange={(e) => setUploadRename(e.target.checked)}
                      />
                      <span>
                        <span className="font-medium">Rename this file before adding it</span>
                        <span className="block text-muted-foreground">The file type stays the same.</span>
                      </span>
                    </label>
                    {uploadRename ? (
                      <div className="space-y-1.5">
                        <Label htmlFor="cal-upload-name">File name</Label>
                        <Input
                          id="cal-upload-name"
                          value={uploadName}
                          disabled={uploadBusy}
                          onChange={(e) => setUploadName(e.target.value)}
                          className="h-8 text-xs"
                        />
                      </div>
                    ) : null}
                  </div>
                ) : null}
                <Button
                  size="sm"
                  className="gap-2"
                  disabled={uploadBusy || !uploadFile}
                  onClick={() => void uploadAndAdd()}
                >
                  {uploadBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                  Upload and add to matter file
                </Button>
              </>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={pickerBusy} onClick={() => setPickerOpen(false)}>
              Cancel
            </Button>
            <Button disabled={pickerBusy || !pickerDoc} onClick={() => void addMaterial()} className="gap-2">
              {pickerBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
              Add to matter file
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Event detail: where it came from, the matter-file check, and the
          actions this account is allowed to take. */}
      <Dialog open={selected !== null} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="sm:max-w-2xl">
          {selected && selectedTone && (
            <>
              <DialogHeader>
                <DialogTitle className="flex flex-wrap items-center gap-2">
                  <CalendarDays className="h-4 w-4 text-primary" />
                  {selected.title}
                </DialogTitle>
                <DialogDescription>
                  {formatNairobiDate(selected.date)}
                  {selected.startTime && !selected.allDay ? ` · ${formatNairobiClock(selected.startTime)}` : ' · all day'}
                </DialogDescription>
              </DialogHeader>
              <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1 mmg-scroll">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className={cn('gap-1 text-[10px] font-normal', selectedTone.className)}>
                    {selected.kind === 'PREP' ? <Clock className="h-3 w-3" /> : <CalendarDays className="h-3 w-3" />}
                    {selectedTone.label}
                  </Badge>
                  {selected.kind === 'PREP' && (
                    <Badge variant="outline" className="text-[10px] font-normal">{prepModeLabel(selected.prepLeadDays)}</Badge>
                  )}
                  <Badge variant="outline" className="text-[10px] font-normal">
                    {selected.status === 'COMPLETED' ? 'Completed' : selected.status === 'MISSED' ? 'Missed' : 'Scheduled'}
                  </Badge>
                  {selected.status === 'SCHEDULED' && (
                    <span className="w-full text-xs text-muted-foreground">
                      Status: Scheduled means the date is still on the calendar.
                    </span>
                  )}
                  {isOverdue(selected) && (
                    <Badge variant="outline" className="gap-1 border-slate-400 bg-slate-100 text-[10px] font-normal text-slate-700">
                      <AlertTriangle className="h-3 w-3" /> Overdue
                    </Badge>
                  )}
                  <Badge variant="outline" className={cn('text-[10px] font-normal', workMaterialTone(selected.workMaterialStatus, selectedOverdue))}>{workMaterialLabel(selected.workMaterialStatus)}</Badge>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="gap-1 text-[10px] font-normal">
                    {describeSource(selected).label === 'Client folder' ? (
                      <FolderOpen className="h-3 w-3" />
                    ) : describeSource(selected).label === 'Folder' ? (
                      <Folder className="h-3 w-3" />
                    ) : (
                      <FileText className="h-3 w-3" />
                    )}
                    {describeSource(selected).label}
                  </Badge>
                  <span className="text-sm text-muted-foreground">{describeSource(selected).line}</span>
                </div>

                {selected.notes && <p className="whitespace-pre-wrap rounded-md bg-muted p-3 text-sm">{selected.notes}</p>}

                <div className="grid gap-2 text-xs sm:grid-cols-2">
                  {manager ? (
                    <div className="space-y-1.5 rounded-md border px-3 py-2">
                      <Label htmlFor="cal-assigned-to">Assigned to</Label>
                      <Select
                        value={selected.assignedToId ?? 'none'}
                        disabled={working}
                        onValueChange={(value) => void applyPatch(
                          { assignedToId: value === 'none' ? null : value },
                          'Assignment saved.'
                        )}
                      >
                        <SelectTrigger id="cal-assigned-to" className="h-8 w-full text-xs">
                          <SelectValue placeholder="Unassigned" />
                        </SelectTrigger>
                        <SelectContent className="max-h-72">
                          <SelectItem value="none">Unassigned</SelectItem>
                          {staff.map((person) => (
                            <SelectItem key={person.id} value={person.id}>
                              {person.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ) : (
                    <p className="rounded-md border px-3 py-2">
                      <span className="text-muted-foreground">Assigned to: </span>
                      <span className="font-medium">{selected.assignedTo?.name ?? 'Not assigned'}</span>
                    </p>
                  )}
                  {manager ? (
                    <div className="space-y-1.5 rounded-md border px-3 py-2">
                      <Label htmlFor="cal-department">Department</Label>
                      <Select
                        value={selected.departmentId ?? 'none'}
                        disabled={working}
                        onValueChange={(value) => void applyPatch(
                          { departmentId: value === 'none' ? null : value },
                          'Department saved.'
                        )}
                      >
                        <SelectTrigger id="cal-department" className="h-8 w-full text-xs">
                          <SelectValue placeholder="Not set" />
                        </SelectTrigger>
                        <SelectContent className="max-h-72">
                          <SelectItem value="none">Not set</SelectItem>
                          {eventDepartments.map((department) => (
                            <SelectItem key={department.id} value={department.id}>
                              {department.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ) : (
                    <p className="rounded-md border px-3 py-2">
                      <span className="text-muted-foreground">Department: </span>
                      <span className="font-medium">{selected.department?.name ?? 'Not set'}</span>
                    </p>
                  )}
                  {manager ? (
                    <div className="space-y-1.5 rounded-md border px-3 py-2">
                      <Label htmlFor="cal-event-type">Event type</Label>
                      <Select
                        value={isCalendarEventType(selected.eventType) ? selected.eventType : 'OTHER'}
                        disabled={working}
                        onValueChange={(value) => void applyPatch(
                          { eventType: value as CalendarEventType },
                          'Event type saved. ARO pricing for this date follows this type.'
                        )}
                      >
                        <SelectTrigger id="cal-event-type" className="h-8 w-full text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="max-h-72">
                          {CALENDAR_EVENT_TYPES.map((type) => (
                            <SelectItem key={type} value={type}>{CALENDAR_EVENT_TYPE_LABELS[type]}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ) : (
                    <p className="rounded-md border px-3 py-2">
                      <span className="text-muted-foreground">Event type: </span>
                      <span className="font-medium">{calendarEventTypeLabel(selected.eventType)}</span>
                    </p>
                  )}
                  {/* Version 6.43 — ARO is matched from this date's event type.
                      The figure is a proposal until Billing approves it; a
                      manager can change the type above to re-match the trigger
                      or override the amount in the Billing desk. */}
                  {selected.kind === 'ACTUAL' && selected.draftCharges !== undefined && (
                    <div className="space-y-1 rounded-md border border-sky-300 bg-sky-50 px-3 py-2 text-xs text-sky-950 sm:col-span-2">
                      <p className="flex items-center gap-1.5 font-medium">
                        <Landmark className="h-3.5 w-3.5" />
                        ARO pricing for this date
                      </p>
                      {selected.draftCharges.length === 0 ? (
                        <p className="text-[11px]">
                          No draft yet. Saving this actual date prices it from its matter&apos;s ARO rules; a client-only
                          date lands at zero and needs a figure.
                        </p>
                      ) : (
                        (() => {
                          const draft = selected.draftCharges[0];
                          const corrected = draft.adjustedAt !== null;
                          return (
                            <>
                              <p className="text-[11px]">
                                <span className="font-semibold">{pricingKes(draft.amount)}</span>
                                {draft.calculatedAmount !== null ? ` · ARO estimate ${pricingKes(draft.calculatedAmount)}` : ' · no rule estimate'}
                                {` · ${draft.status.toLowerCase()}`}
                                {corrected ? ' · corrected by a manager' : ''}
                              </p>
                              {draft.note && <p className="text-[11px] text-sky-900">{draft.note}</p>}
                              {corrected && draft.adjustmentReason && (
                                <p className="text-[11px] text-sky-900">Reason: {draft.adjustmentReason}</p>
                              )}
                              <p className="text-[11px] text-sky-900">
                                The trigger follows the event type. Change it above to re-match, or override the figure in
                                Billing before approval.
                              </p>
                            </>
                          );
                        })()
                      )}
                    </div>
                  )}

                  {/* Version 6.42 — completion is a real action, not a read-only
                      badge. Completing an ACTUAL date is the moment its ARO
                      draft becomes due; the draft itself already exists. */}
                  {manager || selected.assignedToId === user.id || (!selected.assignedToId && selected.createdBy === user.name) ? (
                    <div className="space-y-1.5 rounded-md border px-3 py-2">
                      <Label htmlFor="cal-status">Status</Label>
                      <Select
                        value={selected.status}
                        disabled={working}
                        onValueChange={(value) => {
                          if (value === 'COMPLETED') {
                            void setCompletion('PROPOSE');
                          } else {
                            void applyPatch(
                              { status: value as CalendarEventStatus },
                              'Status saved.'
                            );
                          }
                        }}
                      >
                        <SelectTrigger id="cal-status" className="h-8 w-full text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="SCHEDULED">Scheduled</SelectItem>
                          <SelectItem value="COMPLETED">Completed — propose for confirmation</SelectItem>
                          <SelectItem value="MISSED">Missed</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  ) : (
                    <p className="rounded-md border px-3 py-2">
                      <span className="text-muted-foreground">Status: </span>
                      <span className="font-medium">
                        {selected.status === 'COMPLETED' ? 'Completed' : selected.status === 'MISSED' ? 'Missed' : 'Scheduled'}
                      </span>
                    </p>
                  )}

                  {/* Version 6.43 — the second key. The assignee's proposal alone
                      never unlocks Billing; an Owner/Admin confirms or sends it
                      back with a note the assignee can act on. */}
                  {selected.status === 'COMPLETED' && (
                    <div className={cn(
                      'space-y-1.5 rounded-md border px-3 py-2 text-xs sm:col-span-2',
                      selected.completionConfirmedAt
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                        : 'border-amber-400 bg-amber-50 text-amber-950'
                    )}>
                      <p className="flex items-center gap-1.5 font-medium">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {selected.completionConfirmedAt ? 'Completion confirmed' : 'Completion awaiting confirmation'}
                      </p>
                      {selected.completionConfirmedAt ? (
                        <p className="text-[11px]">
                          Confirmed by {selected.completionConfirmedBy ?? 'an Owner/Admin'}
                          {selected.completionConfirmedAt ? ` on ${formatNairobiDate(selected.completionConfirmedAt)}` : ''}. The ARO charge can now be approved in Billing.
                        </p>
                      ) : (
                        <>
                          <p className="text-[11px]">
                            {selected.completionProposedAt
                              ? `Proposed by ${selected.completionProposedBy ?? 'the assignee'}${selected.completionProposedAt ? ` on ${formatNairobiDate(selected.completionProposedAt)}` : ''}.`
                              : 'This date is marked completed and is waiting for a proposal/confirmation.'}
                            {' '}Billing cannot approve its charge until an Owner or Admin confirms.
                          </p>
                          {canConfirmCompletion && (
                            <div className="flex flex-wrap gap-1.5">
                              <Button
                                size="sm"
                                className="h-7 gap-1 px-2 text-[11px]"
                                disabled={working}
                                onClick={() => void setCompletion('CONFIRM')}
                              >
                                <CheckCircle2 className="h-3 w-3" /> Confirm completion
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 gap-1 px-2 text-[11px]"
                                disabled={working}
                                onClick={() => setSendBackOpen((open) => !open)}
                              >
                                <Undo2 className="h-3 w-3" /> Send back
                              </Button>
                            </div>
                          )}
                          {canConfirmCompletion && sendBackOpen && (
                            <div className="space-y-1.5 rounded border border-amber-300 bg-white/70 p-2">
                              <Label htmlFor="completion-note" className="text-[10px]">What still needs work?</Label>
                              <Input
                                id="completion-note"
                                value={completionNote}
                                onChange={(event) => setCompletionNote(event.target.value)}
                                placeholder="A short note for the assignee"
                                maxLength={300}
                                className="h-8 text-xs"
                              />
                              <Button
                                size="sm"
                                variant="destructive"
                                className="h-7 gap-1 px-2 text-[11px]"
                                disabled={working || !completionNote.trim()}
                                onClick={() => void setCompletion('SEND_BACK')}
                              >
                                <Send className="h-3 w-3" /> Send back with note
                              </Button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  {selected.status !== 'COMPLETED' && selected.needsWorkNote && (
                    <p className="rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-[11px] text-amber-950 sm:col-span-2">
                      <Undo2 className="mr-1 inline h-3.5 w-3.5" />
                      Sent back by {selected.needsWorkBy ?? 'an Owner/Admin'}
                      {selected.needsWorkAt ? ` on ${formatNairobiDate(selected.needsWorkAt)}` : ''}: {selected.needsWorkNote}
                    </p>
                  )}
                  {selected.parentEvent && (
                    <p className="rounded-md border px-3 py-2 sm:col-span-2">
                      <span className="text-muted-foreground">Prep for: </span>
                      <span className="font-medium">{selected.parentEvent.title}</span>
                    </p>
                  )}
                  {selected.prepEvents.length > 0 && (
                    <p className="rounded-md border px-3 py-2 sm:col-span-2">
                      <span className="text-muted-foreground">Prep Events</span>
                      <span className="font-medium">
                        {selected.prepEvents.map((prep) => (
                          <span key={prep.id} className="mt-1 flex flex-wrap items-center gap-2 font-medium">
                            {prep.title} ({formatNairobiDate(prep.date)})
                            <Badge variant="outline" className="text-[10px] font-normal">{prepModeLabel(prep.prepLeadDays)}</Badge>
                          </span>
                        ))}
                      </span>
                    </p>
                  )}
                </div>

                {(selected.court || selected.hearingLink || selected.meetingUrl) && (
                  <div className="space-y-1.5 rounded-md border px-3 py-2 text-xs">
                    <p className="flex items-center gap-1.5 font-medium">
                      <Landmark className="h-3.5 w-3.5 text-primary" />
                      {selected.court?.name ?? 'Court not set'}
                      {selected.court?.location ? ` — ${selected.court.location}` : ''}
                    </p>
                    {selected.hearingLink && (
                      <p className="text-muted-foreground">
                        Magistrate / judge: {selected.hearingLink.officialName}
                        {selected.hearingLink.platform ? ` · ${selected.hearingLink.platform}` : ''}
                        {' · last checked: '}
                        {selected.hearingLink.lastCheckedAt
                          ? `${formatNairobiDate(selected.hearingLink.lastCheckedAt)} by ${selected.hearingLink.lastCheckedBy ?? 'unknown'}`
                          : 'never'}
                      </p>
                    )}
                    {/* A meeting link is shown only when the API returned one for
                        this account — never assembled locally. */}
                    {selected.meetingUrl && (
                      <a
                        href={selected.meetingUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1.5 text-primary hover:underline"
                      >
                        <Video className="h-3.5 w-3.5" />
                        {selected.meetingUrlEdited ? 'Meeting link (changed)' : 'Meeting link'}
                      </a>
                    )}
                    {selected.hearingLink && courtLinkNeedsCheck(selected) && (
                      <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-2 text-amber-900">
                        <p className="flex items-start gap-1.5 font-medium">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>
                            This court link has not been checked in the last {COURT_LINK_CHECK_DAYS} days. The date still works — choose what to do.
                          </span>
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-[11px]"
                            disabled={working}
                            title="Use the current curated link on this date only"
                            onClick={() => void checkLinkFromDirectory()}
                          >
                            Check link
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-[11px]"
                            disabled={working}
                            title="Record that the saved court link was checked today"
                            onClick={() => void markLinkCheckedToday()}
                          >
                            Link checked today
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-[11px]"
                            disabled={working}
                            title="Keep this date's current link and record the decision"
                            onClick={() => void keepCurrentLink()}
                          >
                            Keep this link
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-2 rounded-md border px-3 py-2.5 text-xs">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    <FileText className="h-3.5 w-3.5 text-primary" />
                    Work material
                    <Badge variant="outline" className={cn('text-[10px] font-normal', workMaterialTone(selected.workMaterialStatus, selectedOverdue))}>{workMaterialLabel(selected.workMaterialStatus)}</Badge>
                    {selected.requiresWorkMaterial ? <span className="text-muted-foreground">Required for this date</span> : null}
                  </p>
                  {selected.kind === 'ACTUAL' && (
                    <p className="rounded-md bg-muted/40 px-2 py-1.5 text-[11px] leading-snug text-muted-foreground">
                      <span className="font-medium text-foreground">{calendarEventTypeLabel(selected.eventType)}: </span>
                      {usualMaterialHint(selected.eventType)}
                    </p>
                  )}
                  {selected.workMaterials.length === 0 ? (
                    <p className="text-muted-foreground">No work material has been added to this date yet.</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {selected.workMaterials.map((material) => (
                        <li key={material.id} className="flex flex-wrap items-center gap-2 rounded bg-muted/40 px-2 py-1.5">
                          {material.folder ? (
                            <button
                              type="button"
                              className="flex min-w-0 items-center gap-1 font-medium text-primary hover:underline"
                              onClick={() => {
                                const folder = material.folder!;
                                const client = folder.matter?.client;
                                if (!client) {
                                  toast.error('Open the matter from the drive to find this folder.');
                                  return;
                                }
                                setSelected(null);
                                onOpenFolder(client.id, folder.matter!.id, folder.id);
                              }}
                            >
                              <Folder className="h-3.5 w-3.5 shrink-0" />
                              <span className="truncate">{material.folder.name} folder</span>
                              <span className="font-normal text-muted-foreground">
                                ({material.folder.documents?.length ?? 0} document
                                {(material.folder.documents?.length ?? 0) === 1 ? '' : 's'}, live link)
                              </span>
                            </button>
                          ) : material.document ? (
                            <button
                              type="button"
                              className="min-w-0 truncate font-medium text-primary hover:underline"
                              onClick={() => {
                                setSelected(null);
                                onOpenDocument(material.document!.id);
                              }}
                            >
                              {material.document.title}
                            </button>
                          ) : (
                            <span className="text-muted-foreground">An item no longer available</span>
                          )}
                          <span className="text-muted-foreground">Added by {material.addedBy}</span>
                          {material.verifiedBy ? (
                            <span className="flex items-center gap-1 text-sky-700">
                              <CheckCircle2 className="h-3 w-3" /> Checked by {material.verifiedBy}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">Not checked</span>
                          )}
                          {material.note ? <span className="text-muted-foreground">· {material.note}</span> : null}
                        </li>
                      ))}
                    </ul>
                  )}
                  {selected.workMaterialStatus === 'NOT_NEEDED' && (
                    <p className="rounded bg-slate-100 px-2 py-1.5 text-slate-700">
                      Marked not needed by {selected.notNeededBy ?? 'a user'}
                      {selected.notNeededReason ? ` — ${selected.notNeededReason}` : ' — no reason given'}
                    </p>
                  )}
                  {selected.verifiedBy && (
                    <p className="text-muted-foreground">Checked by {selected.verifiedBy} · {formatNairobiDate(selected.verifiedAt ?? selected.date)}</p>
                  )}
                </div>

                <div className="space-y-1.5 rounded-md border px-3 py-2.5 text-xs">
                  <p className="font-medium">Physical file</p>
                  <p className="text-muted-foreground">
                    Reference: {selected.physicalFileRef ?? 'Not recorded'} ·{' '}
                    {selected.reconciled === null || selected.reconciled === undefined
                      ? 'Not reconciled yet'
                      : selected.reconciled
                        ? `Reconciled by ${selected.reconciledBy ?? 'a user'}`
                        : `Does not match — reported by ${selected.reconciledBy ?? 'a user'}`}
                  </p>
                  {selected.mismatchNote && <p className="whitespace-pre-wrap text-amber-800">Mismatch: {selected.mismatchNote}</p>}
                </div>

                <p className="text-xs text-muted-foreground">Attached by {selected.createdBy}</p>

                {manager && reasonOpen && (
                  <div className="space-y-1.5 rounded-md border border-dashed px-3 py-2.5">
                    <Label htmlFor="cal-not-needed-reason">Why is no work material needed?</Label>
                    <Input
                      id="cal-not-needed-reason"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="A short reason for the record"
                      maxLength={300}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={working}
                      onClick={() => void applyPatch(
                        { workMaterialStatus: 'NOT_NEEDED', notNeededReason: reason.trim() || null },
                        'Marked as not needed.'
                      )}
                    >
                      Save the mark
                    </Button>
                  </div>
                )}

                {manager && (
                  <div className="space-y-1.5 rounded-md border border-dashed px-3 py-2.5">
                    <Label htmlFor="cal-mismatch-note">Physical file mismatch note (optional)</Label>
                    <Input
                      id="cal-mismatch-note"
                      value={mismatchNote}
                      onChange={(e) => setMismatchNote(e.target.value)}
                      placeholder="What did not match?"
                      maxLength={300}
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant="outline" disabled={working} onClick={() => void applyPatch({ reconciled: true }, 'Physical file reconciled.')}>
                        File matches
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={working}
                        onClick={() => void applyPatch({ reconciled: false, mismatchNote: mismatchNote.trim() || null }, 'Mismatch recorded.')}
                      >
                        File does not match
                      </Button>
                      <Button size="sm" variant="ghost" disabled={working} onClick={() => void applyPatch({ reconciled: null, mismatchNote: null }, 'Reconciliation cleared.')}>
                        Clear reconciliation
                      </Button>
                    </div>
                  </div>
                )}
              </div>

              <DialogFooter className="flex-wrap gap-2">
                {canAddMaterial && (
                  <Button variant="outline" size="sm" className="gap-1.5" disabled={working} onClick={openPicker}>
                    <FileText className="h-3.5 w-3.5" />
                    Add to matter file
                  </Button>
                )}
                {manager && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1.5 border-sky-600 bg-sky-50 text-sky-900 hover:bg-sky-100"
                      disabled={working || selected.workMaterials.length === 0}
                      onClick={() => void applyPatch({ verifyWorkMaterial: true }, 'Work material checked.')}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Checked
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={working}
                      onClick={() => {
                        setReason(selected.notNeededReason ?? '');
                        setReasonOpen(true);
                      }}
                    >
                      Marked not needed
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={working}
                      onClick={() => void applyPatch({ workMaterialStatus: 'NONE' }, 'Asking for work material again.')}
                    >
                      Ask again
                    </Button>
                  </>
                )}
                {selected.createdBy === user.name || canManageAccess(user.role) ? (
                  <Button variant="outline" size="sm" className="gap-2 border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive" disabled={removing || working} onClick={() => void removeEvent(selected)}>
                    {removing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    Move to Recycle Bin
                  </Button>
                ) : null}
                <Button size="sm" className="gap-2" onClick={() => openSource(selected)}>
                  {describeSource(selected).label === 'Document' ? <FileText className="h-4 w-4" /> : <FolderOpen className="h-4 w-4" />}
                  Open {describeSource(selected).label.toLowerCase()}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
