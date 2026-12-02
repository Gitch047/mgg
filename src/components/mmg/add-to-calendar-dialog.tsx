'use client';

// ADD TO CALENDAR — the diary attach dialog used from client cards, folders and
// documents. Any editor and above can hang a dated label on ONE place: a
// client folder, a folder, or a document. The dialog stays compact while
// carrying the same essential fields as the calendar's New event dialog:
// kind, Nairobi time, assignee, department, court link, meeting link and the
// work-material requirement.
// The trigger has two shapes: a full toolbar button ("variant=full") and a
// plain controlled dialog for the three-dot menus (no trigger of its own).
import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { AlertTriangle, CalendarDays, Landmark, Loader2, Video } from 'lucide-react';
import { toast } from 'sonner';
import {
  createCalendarEvent,
  fetchBootstrap,
  fetchCalendarEvents,
  fetchCourtDirectory,
  MmgApiError,
} from '@/lib/mmg-api';
import { canSeeMasterCalendar } from '@/lib/acl';
import { HearingLinkPicker } from '@/components/mmg/hearing-link-picker';
import {
  isValidNairobiTime,
  nairobiDateKey,
  nonWorkingReasonNairobiDateKey,
  previousWorkingDayNairobiDateKey,
} from '@/lib/nairobi-date';
import type { BootstrapData, CalendarEventKind, CalendarEventRow, CourtDirectoryRow } from '@/lib/mmg-types';
import { CALENDAR_EVENT_TYPE_LABELS, CALENDAR_EVENT_TYPES, usualMaterialHint, type CalendarEventType } from '@/lib/event-types';

export interface CalendarTarget {
  kind: 'client' | 'folder' | 'document';
  id: string;
  name: string;
  // Where the target lives, shown in the dialog so the user trusts the aim.
  contextLabel?: string;
}

function formatNairobiClock(time: string): string {
  if (!isValidNairobiTime(time)) return `${time} Nairobi`;
  const [rawHour, minute] = time.split(':');
  const hour = Number(rawHour ?? 0);
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}:${minute} ${suffix} Nairobi`;
}

export function AddToCalendarDialog({
  userId,
  target,
  onAdded,
  variant = 'full',
  className,
  open: controlledOpen,
  onOpenChange: controlledChange,
}: {
  userId: string;
  target: CalendarTarget;
  onAdded?: () => void;
  variant?: 'full' | 'controlled';
  className?: string;
  // Controlled mode (three-dot menus): no trigger, open state managed outside.
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
}) {
  const [innerOpen, setInnerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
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
  const [metadata, setMetadata] = useState<{ boot: BootstrapData; events: CalendarEventRow[] } | null>(null);

  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? (controlledOpen as boolean) : innerOpen;
  // Controlled mode always wins: if the parent owns `open`, this component is
  // a plain dialog and the menu item is the trigger.
  const showTrigger = variant === 'full' && !isControlled;

  // Optional metadata for the compact fields. A failure here leaves plain
  // selects in place; the date itself can still be attached.
  useEffect(() => {
    if (!open) return;
    let live = true;
    void (async () => {
      try {
        const [boot, directory] = await Promise.all([fetchBootstrap(userId), fetchCourtDirectory(userId)]);
        const { events } = await fetchCalendarEvents(userId, canSeeMasterCalendar(boot.currentUser?.role ?? 0) ? 'all' : 'mine');
        if (!live) return;
        setMetadata({ boot, events });
        setCourts(directory.courts);
        setAssignedToId((current) => current !== 'none' ? current : (boot.currentUser?.id ?? 'none'));
      } catch {
        // No toast here: the core attach action must keep working.
      }
    })();
    return () => {
      live = false;
    };
  }, [open, userId]);

  const setOpen = (o: boolean) => {
    setInnerOpen(o);
    controlledChange?.(o);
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
    }
  };

  const staff = (metadata?.boot.users ?? []).filter((u) => !u.isClient);
  // Version 6.43 - prefer the maintained department directory. Old bootstrap
  // payloads (or an empty directory) fall back to the labels already on dates.
  const departments = (() => {
    const managed = (metadata?.boot.departments ?? [])
      .filter((department) => department.active)
      .map((department) => ({ id: department.id, name: department.name }));
    if (managed.length > 0) return managed;
    return Array.from(
      new Map(
        (metadata?.events ?? [])
          .filter((event) => event.department)
          .map((event) => [event.department!.id, event.department!.name] as const)
      ).entries()
    ).map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  })();
  const prepDateReason = kind === 'PREP' && date ? nonWorkingReasonNairobiDateKey(date) : null;

  const chooseCourt = (value: string) => {
    setCourtId(value);
    setHearingLinkId('none');
    setMeetingUrl('');
    setMeetingUrlEdited(false);
  };

  const handleSubmit = async () => {
    if (!title.trim()) {
      toast.error('Give the date a label, e.g. "Court hearing".');
      return;
    }
    if (!date) {
      toast.error('Pick a date.');
      return;
    }
    if (!allDay && !isValidNairobiTime(startTime)) {
      toast.error('Use a Nairobi start time like 09:00 (24-hour clock).');
      return;
    }
    setBusy(true);
    try {
      const source = target.kind === 'client' ? { clientId: target.id } : target.kind === 'folder' ? { folderId: target.id } : { documentId: target.id };
      await createCalendarEvent(userId, {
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
        ...source,
      });
      toast.success('Date added to the calendar', { description: `"${title.trim()}" on ${date} — attached to ${target.name}.` });
      setOpen(false);
      onAdded?.();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not add the date. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {showTrigger && (
        <Button variant="outline" className={`gap-2 ${className ?? ''}`} onClick={() => setOpen(true)}>
          <CalendarDays className="h-4 w-4" />
          Add to calendar
        </Button>
      )}
      <DialogContent className="sm:max-w-2xl" onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>Add a date to the calendar</DialogTitle>
          <DialogDescription>
            The date is attached to <span className="font-medium text-foreground">{target.name}</span>
            {target.contextLabel ? <> — {target.contextLabel}</> : null}. It appears on the firm calendar; the file itself never changes.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[62vh] space-y-3 overflow-y-auto pr-1 mmg-scroll">
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cal-title">Label</Label>
              <Input
                id="cal-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder='e.g. "Court hearing" or "Filing deadline"'
                maxLength={120}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cal-kind">Type of date</Label>
              <Select
                value={kind}
                onValueChange={(v) => {
                  const next = v as CalendarEventKind;
                  setKind(next);
                  setRequiresWorkMaterial(next === 'ACTUAL');
                }}
              >
                <SelectTrigger id="cal-kind" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ACTUAL">Actual event</SelectItem>
                  <SelectItem value="PREP">Internal prep date</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cal-event-type">Event type</Label>
              <Select value={eventType} onValueChange={(v) => setEventType(v as CalendarEventType)} disabled={kind === 'PREP'}>
                <SelectTrigger id="cal-event-type" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {CALENDAR_EVENT_TYPES.map((type) => (
                    <SelectItem key={type} value={type}>{CALENDAR_EVENT_TYPE_LABELS[type]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-end">
              <p className="text-[11px] leading-snug text-muted-foreground">
                {kind === 'PREP' ? 'Prep dates stay internal and need no work material.' : usualMaterialHint(eventType)}
              </p>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cal-date">Date</Label>
              <Input id="cal-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="flex items-end gap-2">
              <div className="flex items-center gap-2 pb-2">
                <Switch id="cal-all-day" checked={allDay} onCheckedChange={setAllDay} />
                <Label htmlFor="cal-all-day" className="cursor-pointer text-xs">All day</Label>
              </div>
              {!allDay && (
                <div className="ml-auto space-y-1">
                  <Label htmlFor="cal-time" className="text-[10px] text-muted-foreground">Start (Nairobi)</Label>
                  <Input id="cal-time" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className="h-8 w-28" />
                  <span className="block text-[10px] text-muted-foreground">{formatNairobiClock(startTime)}</span>
                </div>
              )}
            </div>
          </div>

          {kind === 'PREP' && (
            <p className="text-[11px] text-muted-foreground">Weekends and public holidays move back to the last working day.</p>
          )}

          {prepDateReason && (
            <div className="flex flex-wrap items-center gap-2 rounded-md bg-amber-50 px-2.5 py-2 text-xs text-amber-900">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span className="flex-1">This prep date falls on {prepDateReason}. Courts and registries are usually closed.</span>
              <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={() => setDate(previousWorkingDayNairobiDateKey(date))}>
                Move to previous working day
              </Button>
            </div>
          )}

          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cal-assigned">Assigned to</Label>
              <Select value={assignedToId} onValueChange={setAssignedToId}>
                <SelectTrigger id="cal-assigned" className="w-full"><SelectValue placeholder="Not assigned" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Not assigned</SelectItem>
                  {staff.map((u) => <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cal-department">Department</Label>
              <Select value={departmentId} onValueChange={setDepartmentId}>
                <SelectTrigger id="cal-department" className="w-full"><SelectValue placeholder="Not set" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Not set</SelectItem>
                  {departments.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cal-court" className="flex items-center gap-1.5"><Landmark className="h-3.5 w-3.5 text-primary" /> Court</Label>
              <Select value={courtId} onValueChange={chooseCourt}>
                <SelectTrigger id="cal-court" className="w-full"><SelectValue placeholder="No court" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No court</SelectItem>
                  {courts.map((court) => <SelectItem key={court.id} value={court.id}>{court.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cal-official">Magistrate or judge</Label>
              <HearingLinkPicker
                id="cal-official"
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
            <Label htmlFor="cal-meeting" className="flex items-center gap-1.5"><Video className="h-3.5 w-3.5 text-primary" /> Meeting link (optional)</Label>
            <Input
              id="cal-meeting"
              value={meetingUrl}
              onChange={(e) => {
                setMeetingUrl(e.target.value);
                setMeetingUrlEdited(true);
              }}
              placeholder="Filled from the court link, or paste a link here"
            />
          </div>

          <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-2">
            <div className="flex items-center gap-2">
              <Switch id="cal-material" checked={kind === 'ACTUAL' && requiresWorkMaterial} disabled={kind === 'PREP'} onCheckedChange={setRequiresWorkMaterial} />
              <Label htmlFor="cal-material" className="cursor-pointer text-xs">Work material required</Label>
            </div>
            <span className="text-[11px] text-muted-foreground">Material is added from the date&apos;s detail view.</span>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cal-notes">Notes (optional)</Label>
            <Textarea
              id="cal-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Anything the firm should remember about this date"
              rows={2}
              maxLength={500}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
          <Button disabled={busy} onClick={() => void handleSubmit()} className="gap-2">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarDays className="h-4 w-4" />}
            Add date
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
