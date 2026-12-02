'use client';

// NEW CALENDAR EVENT — a "New event" dialog on the calendar itself. The rule
// that keeps the diary honest survives: an event MUST hang on exactly one
// place. The picker walks client -> (the client folder | any folder | any
// document), listing only what the signed-in account can already see.
// This round adds the actual/prep choice, Nairobi times, assignment, the
// curated court hearing link, and either an automatic or a manual prep date.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { AlertTriangle, CalendarPlus, FileText, Folder, FolderOpen, Loader2, Video } from 'lucide-react';
import { toast } from 'sonner';
import {
  createCalendarEvent,
  fetchBootstrap,
  fetchCalendarEvents,
  fetchCourtDirectory,
  MmgApiError,
  type CreateCalendarEventInput,
} from '@/lib/mmg-api';
import { canSeeMasterCalendar } from '@/lib/acl';
import { HearingLinkPicker } from '@/components/mmg/hearing-link-picker';
import {
  addDaysToNairobiDateKey,
  isValidNairobiTime,
  nairobiDateKey,
  nonWorkingReasonNairobiDateKey,
  previousWorkingDayNairobiDateKey,
} from '@/lib/nairobi-date';
import type { BootstrapData, CalendarEventKind, CalendarEventRow, CourtDirectoryRow, LexUser } from '@/lib/mmg-types';
import { CALENDAR_EVENT_TYPE_LABELS, CALENDAR_EVENT_TYPES, usualMaterialHint, type CalendarEventType } from '@/lib/event-types';

// One option in the "link to" picker: exactly one of the three source kinds.
interface TargetOption {
  key: string; // "client:<id>" | "folder:<id>" | "document:<id>"
  kind: 'client' | 'folder' | 'document';
  id: string;
  label: string;
}

function formatNairobiClock(time: string): string {
  if (!isValidNairobiTime(time)) return `${time} Nairobi`;
  const [rawHour, minute] = time.split(':');
  const hour = Number(rawHour ?? 0);
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}:${minute} ${suffix} Nairobi`;
}

export function NewCalendarEventDialog({
  userId,
  open,
  onOpenChange,
  onCreated,
}: {
  userId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onCreated?: () => void;
}) {
  const [boot, setBoot] = useState<BootstrapData | null>(null);
  const [loadingBoot, setLoadingBoot] = useState(false);
  const [busy, setBusy] = useState(false);
  const [clientSel, setClientSel] = useState('');
  const [targetKey, setTargetKey] = useState('');
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(nairobiDateKey);
  const [notes, setNotes] = useState('');
  const [kind, setKind] = useState<CalendarEventKind>('ACTUAL');
  const [eventType, setEventType] = useState<CalendarEventType>('COURT_HEARING');
  const [allDay, setAllDay] = useState(true);
  const [startTime, setStartTime] = useState('09:00');
  const [assignedToId, setAssignedToId] = useState('none');
  const [departmentId, setDepartmentId] = useState('none');
  const [courts, setCourts] = useState<CourtDirectoryRow[]>([]);
  const [courtId, setCourtId] = useState('none');
  const [hearingLinkId, setHearingLinkId] = useState('none');
  const [meetingUrl, setMeetingUrl] = useState('');
  const [meetingUrlEdited, setMeetingUrlEdited] = useState(false);
  const [requiresWorkMaterial, setRequiresWorkMaterial] = useState(true);
  const [events, setEvents] = useState<CalendarEventRow[]>([]);
  const [parentEventId, setParentEventId] = useState('none');
  const [prepMode, setPrepMode] = useState<'manual' | 'auto'>('manual');
  const [leadDays, setLeadDays] = useState('none');

  // Mount-fetch on open: the picker shows exactly the tree this account
  // already sees on the drive — the server filters the bootstrap per role.
  const loadBoot = useCallback(async () => {
    setLoadingBoot(true);
    try {
      const res = await fetchBootstrap(userId);
      setBoot(res);
      setClientSel((prev) => prev || res.clients[0]?.id || '');
      setTargetKey('');
      setAssignedToId((prev) => prev !== 'none' ? prev : (res.currentUser?.id ?? 'none'));
    } catch {
      toast.error('Could not load your folders for the picker.');
    } finally {
      setLoadingBoot(false);
    }
  }, [userId]);

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadBoot();
  }, [open, loadBoot]);

  // Optional metadata: hearing links to autofill from, and the actual events
  // a prep date can belong to. A failure here never blocks the picker.
  useEffect(() => {
    if (!open) return;
    let live = true;
    void fetchCourtDirectory(userId)
      .then((res) => {
        if (live) setCourts(res.courts);
      })
      .catch(() => undefined);
    void fetchBootstrap(userId)
      .then((res) => {
        const role = res.currentUser?.role ?? 0;
        return fetchCalendarEvents(userId, canSeeMasterCalendar(role) ? 'all' : 'mine');
      })
      .then((res) => {
        if (live) setEvents(res.events);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [open, userId]);

  const targetOptions = useMemo<TargetOption[]>(() => {
    const client = boot?.clients.find((c) => c.id === clientSel);
    if (!client) return [];
    const options: TargetOption[] = [{ key: `client:${client.id}`, kind: 'client', id: client.id, label: `${client.name} — the client folder` }];
    for (const matter of client.matters) {
      for (const folder of matter.folders) {
        options.push({ key: `folder:${folder.id}`, kind: 'folder', id: folder.id, label: `${matter.reference} — ${folder.name}` });
      }
      for (const doc of matter.documents) {
        options.push({ key: `document:${doc.id}`, kind: 'document', id: doc.id, label: `${matter.reference} — ${doc.title}` });
      }
    }
    return options;
  }, [boot, clientSel]);

  const chosen = targetOptions.find((o) => o.key === targetKey) ?? null;
  const staff = useMemo(() => (boot?.users ?? []).filter((u) => !u.isClient), [boot]);
  const departments = useMemo(() => {
    // Version 6.43 - the maintained directory wins; event labels are only a
    // fallback for old bootstrap payloads that predate it.
    const managed = (boot?.departments ?? [])
      .filter((department) => department.active)
      .map((department) => ({ id: department.id, name: department.name }));
    if (managed.length > 0) return managed;
    const map = new Map<string, string>();
    for (const event of events) {
      if (event.department) map.set(event.department.id, event.department.name);
    }
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [boot, events]);
  const parentEvents = useMemo(() => events.filter((event) => event.kind === 'ACTUAL'), [events]);
  const previewDate = prepMode === 'auto' && kind === 'PREP' && parentEventId !== 'none' && leadDays !== 'none'
    ? previousWorkingDayNairobiDateKey(
        addDaysToNairobiDateKey(
          parentEvents.find((p) => p.id === parentEventId)?.date.slice(0, 10) ?? date,
          -Number(leadDays)
        )
      )
    : date;
  const prepDateReason = kind === 'PREP' && prepMode === 'manual' && date ? nonWorkingReasonNairobiDateKey(date) : null;

  const setOpen = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      setTitle('');
      setNotes('');
      setDate(nairobiDateKey());
      setKind('ACTUAL');
      setEventType('COURT_HEARING');
      setAllDay(true);
      setStartTime('09:00');
      setAssignedToId('none');
      setDepartmentId('none');
      setCourtId('none');
      setHearingLinkId('none');
      setMeetingUrl('');
      setMeetingUrlEdited(false);
      setRequiresWorkMaterial(true);
      setTargetKey('');
      setParentEventId('none');
      setPrepMode('manual');
      setLeadDays('none');
    }
  };

  const chooseCourt = (value: string) => {
    setCourtId(value);
    setHearingLinkId('none');
    setMeetingUrl('');
    setMeetingUrlEdited(false);
  };

  const handleSubmit = async () => {
    // Stay-enabled button + in-handler guard: a disabled focused button
    // drops focus to <body> and the Radix layer dismisses the dialog
    // mid-request (worse on an error — the typed data would be lost).
    if (busy) return;
    if (!title.trim()) {
      toast.error('Give the event a label, e.g. "Court hearing".');
      return;
    }
    if (!date) {
      toast.error('Pick a date.');
      return;
    }
    if (!chosen) {
      toast.error('Pick the file or folder this event belongs to.');
      return;
    }
    if (!allDay && !isValidNairobiTime(startTime)) {
      toast.error('Use a Nairobi start time like 09:00 (24-hour clock).');
      return;
    }
    if (kind === 'PREP' && parentEventId === 'none') {
      toast.error('Pick the actual event this prep date belongs to.');
      return;
    }
    if ((kind === 'PREP' && prepMode === 'auto') && leadDays === 'none') {
      toast.error('Choose how many days before the actual event the prep date falls.');
      return;
    }
    setBusy(true);
    try {
      const source =
        chosen.kind === 'client' ? { clientId: chosen.id } : chosen.kind === 'folder' ? { folderId: chosen.id } : { documentId: chosen.id };
      const body: CreateCalendarEventInput = {
        title: title.trim(),
        date,
        notes: notes.trim() || undefined,
        kind,
        eventType: kind === 'ACTUAL' ? eventType : 'OTHER',
        allDay,
        startTime: allDay ? null : startTime,
        assignedToId: assignedToId === 'none' ? null : assignedToId,
        departmentId: departmentId === 'none' ? null : departmentId,
        courtId: courtId === 'none' ? null : courtId,
        hearingLinkId: hearingLinkId === 'none' ? null : hearingLinkId,
        meetingUrl: meetingUrl.trim() || null,
        meetingUrlEdited,
        requiresWorkMaterial: kind === 'ACTUAL' && requiresWorkMaterial,
        parentEventId: kind === 'PREP' && parentEventId !== 'none' ? parentEventId : null,
        ...(leadDays !== 'none' ? { leadDays: Number(leadDays) } : {}),
        ...source,
      };
      await createCalendarEvent(userId, body);
      toast.success(`"${title.trim()}" added on ${kind === 'PREP' && prepMode === 'auto' ? previewDate : date} — linked to ${chosen.label}.`);
      setOpen(false);
      onCreated?.();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not add the event. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        className="sm:max-w-3xl"
        // The calendar page is a click-heavy surface (day cells, event
        // chips); without stopping propagation a click inside the dialog
        // would bubble through the React tree and trigger the page underneath.
        onClick={(e) => e.stopPropagation()}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarPlus className="h-4 w-4 text-primary" />
            New calendar event
          </DialogTitle>
          <DialogDescription>
            Every event is tied to a file or folder — pick the client first, then where it belongs. Times are Nairobi time.
          </DialogDescription>
        </DialogHeader>
        {loadingBoot ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="max-h-[60vh] space-y-3.5 overflow-y-auto pr-1 mmg-scroll">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="nev-client">Client</Label>
                <Select
                  value={clientSel}
                  onValueChange={(v) => {
                    setClientSel(v);
                    setTargetKey('');
                  }}
                >
                  <SelectTrigger id="nev-client" className="w-full">
                    <SelectValue placeholder={boot && boot.clients.length === 0 ? 'No clients visible' : 'Pick a client'} />
                  </SelectTrigger>
                  <SelectContent>
                    {(boot?.clients ?? []).map((c) => (
                      <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="nev-target">Linked to</Label>
                <Select value={targetKey} onValueChange={setTargetKey} disabled={!clientSel}>
                  <SelectTrigger id="nev-target" className="w-full">
                    <SelectValue placeholder="Pick a file or folder" />
                  </SelectTrigger>
                  <SelectContent>
                    {targetOptions.map((o) => (
                      <SelectItem key={o.key} value={o.key}>
                        <span className="flex items-center gap-1.5">
                          {o.kind === 'client' ? <FolderOpen className="h-3.5 w-3.5 text-muted-foreground" /> : o.kind === 'folder' ? <Folder className="h-3.5 w-3.5 text-muted-foreground" /> : <FileText className="h-3.5 w-3.5 text-muted-foreground" />}
                          <span className="truncate">{o.label}</span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="nev-title">Label</Label>
              <Input id="nev-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder='e.g. "Court hearing" or "Filing deadline"' maxLength={120} />
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="nev-kind">Type of date</Label>
                <Select
                  value={kind}
                  onValueChange={(v) => {
                    const next = v as CalendarEventKind;
                    setKind(next);
                    setRequiresWorkMaterial(next === 'ACTUAL');
                  }}
                >
                  <SelectTrigger id="nev-kind" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ACTUAL">Actual event</SelectItem>
                    <SelectItem value="PREP">Internal prep date</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-end gap-2">
                <div className="flex-1 space-y-1.5">
                  <Label htmlFor="nev-date">{kind === 'PREP' && prepMode === 'auto' ? 'Date (worked back automatically)' : 'Date'}</Label>
                  <Input
                    id="nev-date"
                    type="date"
                    value={date}
                    disabled={kind === 'PREP' && prepMode === 'auto'}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </div>
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="nev-event-type">Event type</Label>
                <Select value={eventType} onValueChange={(v) => setEventType(v as CalendarEventType)} disabled={kind === 'PREP'}>
                  <SelectTrigger id="nev-event-type" className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {CALENDAR_EVENT_TYPES.map((type) => (
                      <SelectItem key={type} value={type}>{CALENDAR_EVENT_TYPE_LABELS[type]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-end">
                <p className="text-[11px] leading-snug text-muted-foreground">
                  {kind === 'PREP'
                    ? 'Prep dates stay internal. They carry no business event type and need no work material.'
                    : usualMaterialHint(eventType)}
                </p>
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="nev-assigned">Assigned to</Label>
                <Select value={assignedToId} onValueChange={setAssignedToId}>
                  <SelectTrigger id="nev-assigned" className="w-full"><SelectValue placeholder="Not assigned" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Not assigned</SelectItem>
                    {staff.map((u: LexUser) => (
                      <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="nev-department">Department</Label>
                <Select value={departmentId} onValueChange={setDepartmentId}>
                  <SelectTrigger id="nev-department" className="w-full"><SelectValue placeholder="Not set" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Not set</SelectItem>
                    {departments.map((d) => (
                      <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 rounded-md border px-3 py-2">
              <div className="flex items-center gap-2">
                <Switch id="nev-all-day" checked={allDay} onCheckedChange={setAllDay} />
                <Label htmlFor="nev-all-day" className="cursor-pointer">All day</Label>
              </div>
              {!allDay && (
                <div className="flex items-center gap-2">
                  <Label htmlFor="nev-time" className="text-xs text-muted-foreground">Start time (Nairobi)</Label>
                  <Input
                    id="nev-time"
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="h-8 w-32"
                  />
                  <span className="text-xs text-muted-foreground">{formatNairobiClock(startTime)}</span>
                </div>
              )}
              <div className="ml-auto flex items-center gap-2">
                <Switch
                  id="nev-material"
                  checked={kind === 'ACTUAL' && requiresWorkMaterial}
                  disabled={kind === 'PREP'}
                  onCheckedChange={setRequiresWorkMaterial}
                />
                <Label htmlFor="nev-material" className="cursor-pointer text-xs">Work material required</Label>
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="nev-court">Court</Label>
                <Select value={courtId} onValueChange={chooseCourt}>
                  <SelectTrigger id="nev-court" className="w-full"><SelectValue placeholder="No court" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No court</SelectItem>
                    {courts.map((court) => (
                      <SelectItem key={court.id} value={court.id}>{court.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="nev-official">Magistrate or judge</Label>
                <HearingLinkPicker
                  id="nev-official"
                  courts={courts}
                  selectedLinkId={hearingLinkId === 'none' ? null : hearingLinkId}
                  onSelect={(selection) => {
                    if (!selection) {
                      setHearingLinkId('none');
                      setCourtId('none');
                      setMeetingUrl('');
                      setMeetingUrlEdited(false);
                      return;
                    }
                    setHearingLinkId(selection.link.id);
                    setCourtId(selection.courtId);
                    setMeetingUrl(selection.link.url);
                    setMeetingUrlEdited(false);
                  }}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="nev-meeting" className="flex items-center gap-1.5">
                <Video className="h-3.5 w-3.5 text-primary" /> Meeting link (optional)
              </Label>
              <Input
                id="nev-meeting"
                value={meetingUrl}
                onChange={(e) => {
                  setMeetingUrl(e.target.value);
                  setMeetingUrlEdited(true);
                }}
                placeholder="Filled from the court link, or paste a link here"
              />
              {hearingLinkId !== 'none' && meetingUrlEdited && (
                <p className="text-[11px] text-amber-800">This link was changed from the saved court link.</p>
              )}
            </div>

            {kind === 'ACTUAL' ? (
              <div className="space-y-1.5">
                <Label htmlFor="nev-lead">Automatic prep date (optional)</Label>
                <Select value={leadDays} onValueChange={setLeadDays}>
                  <SelectTrigger id="nev-lead" className="w-full"><SelectValue placeholder="No prep date" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No prep date</SelectItem>
                    <SelectItem value="1">1 working day before</SelectItem>
                    <SelectItem value="2">2 working days before</SelectItem>
                    <SelectItem value="3">3 working days before</SelectItem>
                    <SelectItem value="5">5 working days before</SelectItem>
                    <SelectItem value="7">7 working days before</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-muted-foreground">A prep date is created for the same matter and moves with this date. Weekends and public holidays move back to the last working day.</p>
              </div>
            ) : (
              <div className="space-y-2 rounded-md border border-dashed px-3 py-2.5">
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="nev-parent">Actual event</Label>
                    <Select value={parentEventId} onValueChange={setParentEventId}>
                      <SelectTrigger id="nev-parent" className="w-full"><SelectValue placeholder="Pick the actual event" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Not linked</SelectItem>
                        {parentEvents.map((event) => (
                          <SelectItem key={event.id} value={event.id}>
                            {event.title} — {event.date.slice(0, 10)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="nev-prep-mode">How to set this prep date</Label>
                    <Select value={prepMode} onValueChange={(v) => setPrepMode(v as 'manual' | 'auto')}>
                      <SelectTrigger id="nev-prep-mode" className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="manual">Choose the date myself</SelectItem>
                        <SelectItem value="auto">Work back from the actual event</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                {prepMode === 'auto' && (
                  <div className="space-y-1.5">
                    <Label htmlFor="nev-prep-lead">Days before the actual event</Label>
                    <Select value={leadDays} onValueChange={setLeadDays}>
                      <SelectTrigger id="nev-prep-lead" className="w-full"><SelectValue placeholder="Pick lead time" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Not set</SelectItem>
                        <SelectItem value="1">1 working day before</SelectItem>
                        <SelectItem value="2">2 working days before</SelectItem>
                        <SelectItem value="3">3 working days before</SelectItem>
                        <SelectItem value="5">5 working days before</SelectItem>
                        <SelectItem value="7">7 working days before</SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="text-[11px] text-muted-foreground">
                      {parentEventId !== 'none' && leadDays !== 'none' ? `This prep date will be ${previewDate}. Weekends and public holidays move back to the last working day.` : 'Weekends and public holidays move back to the last working day.'}
                    </p>
                  </div>
                )}
                {prepDateReason && (
                  <div className="flex flex-wrap items-center gap-2 rounded-md bg-amber-50 px-2.5 py-2 text-xs text-amber-900">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span className="flex-1">This prep date falls on {prepDateReason}. Courts and registries are usually closed. Weekends and public holidays move back to the last working day.</span>
                    <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={() => setDate(previousWorkingDayNairobiDateKey(date))}>
                      Move to previous working day
                    </Button>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="nev-notes">Notes (optional)</Label>
              <Textarea id="nev-notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Anything the firm should remember about this date" rows={2} maxLength={500} />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
          <Button disabled={busy || loadingBoot} onClick={() => void handleSubmit()} className="gap-2">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarPlus className="h-4 w-4" />}
            Add event
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
