'use client';

// OWNER DASHBOARD — the matter-file check and master-calendar review desk.
// Owner and Admin only; the API re-checks that gate. Count cards answer the
// daily questions, the table lists every date with plain status labels, and
// a row opens the full event with its linked work material and the decisions
// this seat can make: Checked, Ask again, Challenge not needed.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileText,
  FolderOpen,
  Landmark,
  Loader2,
  RotateCcw,
  ShieldAlert,
  Video,
} from 'lucide-react';
import { toast } from 'sonner';
import { fetchOwnerDashboard, MmgApiError, patchCalendarEvent } from '@/lib/mmg-api';
import { canSeeMasterCalendar } from '@/lib/acl';
import { prepModeLabel } from '@/lib/prep-mode';
import { formatNairobiDate, isValidNairobiTime, nairobiDateKey } from '@/lib/nairobi-date';
import type { CalendarEventKind, CalendarEventRow, CalendarEventStatus, LexUser, OwnerDashboardData, OwnerDashboardEventRow } from '@/lib/mmg-types';
import { cn } from '@/lib/utils';

function formatNairobiClock(time: string): string {
  if (!isValidNairobiTime(time)) return `${time} Nairobi`;
  const [rawHour, minute] = time.split(':');
  const hour = Number(rawHour ?? 0);
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}:${minute} ${suffix} Nairobi`;
}

function workMaterialLabel(status: CalendarEventRow['workMaterialStatus']): string {
  if (status === 'CHECKED') return 'Checked';
  if (status === 'NOT_NEEDED') return 'Marked not needed';
  if (status === 'ADDED') return 'Added';
  return 'Nothing added yet';
}

function statusLabel(status: CalendarEventStatus): string {
  if (status === 'COMPLETED') return 'Completed';
  if (status === 'MISSED') return 'Missed';
  return 'Scheduled';
}

// The real/prep colour belongs to the event kind. Work material has its own
// column, so a checked prep date never looks like the real court date. Solid
// fills with white text give the two date kinds the strongest contrast.
function tone(event: CalendarEventRow): string {
  if (event.kind === 'PREP') return 'border-teal-700 bg-teal-700 text-white';
  return 'border-red-700 bg-red-700 text-white';
}

// Checked stays blue; slate is for waivers. Amber is reserved for warnings:
// an overdue date with material linked gets the highlight, nothing else does.
function workMaterialTone(status: CalendarEventRow['workMaterialStatus'], overdue = false): string {
  if (status === 'CHECKED') return 'border-sky-600 bg-sky-50 text-sky-900';
  if (status === 'NOT_NEEDED') return 'border-slate-400 bg-slate-100 text-slate-700';
  if (status === 'ADDED' && overdue) return 'border-amber-500 bg-amber-50 text-amber-900 ring-1 ring-amber-400';
  return '';
}

function isOverdue(event: CalendarEventRow): boolean {
  return nairobiDateKey(event.date) < nairobiDateKey() && event.status !== 'COMPLETED';
}

function kindLabel(kind: CalendarEventKind): string {
  return kind === 'PREP' ? 'Prep Event' : 'Actual event';
}

export function OwnerDashboardView({
  user,
  users,
  onOpenMatter,
  onOpenDocument,
}: {
  user: LexUser;
  users: LexUser[];
  onOpenMatter: (clientId: string, matterId: string | null, folderId?: string | null) => void;
  onOpenDocument: (id: string) => void;
}) {
  const [data, setData] = useState<OwnerDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('all');
  const [userId, setUserId] = useState('all');
  const [selected, setSelected] = useState<OwnerDashboardEventRow | null>(null);
  const [working, setWorking] = useState(false);
  const allowed = canSeeMasterCalendar(user.role);

  const load = useCallback(async (): Promise<OwnerDashboardData | null> => {
    try {
      const res = await fetchOwnerDashboard(user.id, {
        ...(status !== 'all' ? { status } : {}),
        ...(userId !== 'all' ? { userId } : {}),
      });
      setData(res);
      return res;
    } catch (err) {
      if (!(err instanceof MmgApiError) || err.status !== 403) {
        toast.error('Could not load the owner dashboard.');
      }
      return null;
    } finally {
      setLoading(false);
    }
  }, [user.id, status, userId]);

  useEffect(() => {
    if (!allowed) return;
    // Intentional mount-fetch — same post-hydration convention as the calendar.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [allowed, load]);

  const staff = useMemo(() => users.filter((candidate) => !candidate.isClient), [users]);
  const counts = data?.counts;
  const cards = [
    { label: 'Needs attention', value: counts?.needsAttention ?? 0, icon: ClipboardCheck },
    { label: 'Added', value: counts?.added ?? 0, icon: FileText },
    { label: 'Marked not needed', value: counts?.notNeeded ?? 0, icon: ShieldAlert },
    { label: 'Verified', value: counts?.verified ?? 0, icon: CheckCircle2 },
    { label: 'Overdue', value: counts?.overdue ?? 0, icon: AlertTriangle },
    { label: 'Pending draft charges', value: data?.draftCharges.pending ?? 0, icon: Clock },
  ];

  const act = async (body: Parameters<typeof patchCalendarEvent>[2], message: string) => {
    if (!selected) return;
    setWorking(true);
    try {
      const res = await patchCalendarEvent(user.id, selected.id, body);
      toast.success(message);
      // Refresh first, then re-select from the fresh rows: the owner-only
      // labels (client/matter and the challenge marker) are computed by the
      // dashboard route, not by the generic patch response.
      const fresh = await load();
      const refreshed = fresh?.events.find((candidate) => candidate.id === selected.id);
      setSelected(
        refreshed ?? {
          ...res.event,
          clientName: selected.clientName,
          matterLabel: selected.matterLabel,
          challengedNotNeeded: body.challengeNotNeeded === true ? true : selected.challengedNotNeeded,
        }
      );
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not save the decision.');
    } finally {
      setWorking(false);
    }
  };

  if (!allowed) {
    return (
      <div className="space-y-5">
        <h2 className="text-lg font-semibold tracking-tight">Owner dashboard</h2>
        <p className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
          The owner dashboard is for the owner and admin.
        </p>
      </div>
    );
  }

  const matter = selected?.folder?.matter ?? selected?.document?.matter ?? null;
  const selectedOverdue = selected ? isOverdue(selected) : false;
  const clientId = selected?.client?.id ?? matter?.client.id ?? null;
  const firstDocumentId = selected?.document?.id ?? selected?.workMaterials.find((material) => material.document)?.document?.id ?? null;
  const firstFolder = selected?.folder ?? selected?.workMaterials.find((material) => material.folder)?.folder ?? null;
  const folderClientId = firstFolder?.matter?.client?.id ?? clientId;

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">Owner dashboard</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          The firm&apos;s dates and the matter-file check, in plain view. Every decision is recorded.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map((card) => (
          <Card key={card.label}>
            <CardContent className="flex items-center gap-3 p-4">
              <span className="flex h-9 w-9 items-center justify-center rounded-md bg-accent text-primary">
                <card.icon className="h-4 w-4" />
              </span>
              <div>
                <p className="text-2xl font-semibold tabular-nums">{loading ? '—' : card.value}</p>
                <p className="text-xs text-muted-foreground">{card.label}</p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold">Calendar dates ({data?.events.length ?? 0})</h3>
            <div className="ml-auto flex flex-wrap gap-2">
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger className="h-8 w-36 text-xs" aria-label="Filter by status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  <SelectItem value="SCHEDULED">Scheduled</SelectItem>
                  <SelectItem value="COMPLETED">Completed</SelectItem>
                  <SelectItem value="MISSED">Missed</SelectItem>
                </SelectContent>
              </Select>
              <Select value={userId} onValueChange={setUserId}>
                <SelectTrigger className="h-8 w-40 text-xs" aria-label="Filter by assigned user">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All users</SelectItem>
                  {staff.map((candidate) => (
                    <SelectItem key={candidate.id} value={candidate.id}>{candidate.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Deep red dates are the real event. Deep teal dates are Prep Events for the firm.
          </p>

          {loading ? (
            <p className="flex items-center gap-2 rounded-md border border-dashed px-4 py-8 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading the dashboard…
            </p>
          ) : !data || data.events.length === 0 ? (
            <p className="rounded-md border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
              No dates match these filters.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b bg-muted/40 text-[11px] uppercase tracking-wide text-muted-foreground">
                    <th className="px-2 py-2 font-medium">Date</th>
                    <th className="px-2 py-2 font-medium">Event</th>
                    <th className="px-2 py-2 font-medium">Client / matter</th>
                    <th className="px-2 py-2 font-medium">Assigned to</th>
                    <th className="px-2 py-2 font-medium">Status</th>
                    <th className="px-2 py-2 font-medium">Work material</th>
                  </tr>
                </thead>
                <tbody>
                  {data.events.map((event) => {
                    const overdue = isOverdue(event);
                    return (
                      <tr
                        key={event.id}
                        tabIndex={0}
                        role="button"
                        aria-label={`Open details for ${event.title}`}
                        className="cursor-pointer border-b transition-colors last:border-0 hover:bg-accent/50 focus-visible:bg-accent focus-visible:outline-none"
                        onClick={() => setSelected(event)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') setSelected(event);
                        }}
                      >
                        <td className="whitespace-nowrap px-2 py-2 tabular-nums">{event.date.slice(0, 10)}</td>
                        <td className="px-2 py-2">
                          <span className="flex flex-wrap items-center gap-1.5 font-medium">
                            {overdue && <AlertTriangle className="h-3 w-3 text-amber-600" />}
                            {event.title}
                            <Badge variant="outline" className={cn('gap-1 text-[10px] font-normal', tone(event))}>
                              {event.kind === 'PREP' ? <Clock className="h-3 w-3" /> : <CalendarDays className="h-3 w-3" />}
                              {kindLabel(event.kind)}
                            </Badge>
                          </span>
                          {event.startTime && !event.allDay && (
                            <span className="block text-[11px] text-muted-foreground">{formatNairobiClock(event.startTime)}</span>
                          )}
                        </td>
                        <td className="px-2 py-2 text-muted-foreground">
                          {[event.clientName, event.matterLabel].filter(Boolean).join(' · ') || '—'}
                        </td>
                        <td className="px-2 py-2 text-muted-foreground">{event.assignedTo?.name ?? 'Not assigned'}</td>
                        <td className="px-2 py-2 text-muted-foreground">{statusLabel(event.status)}</td>
                        <td className="px-2 py-2">
                          <Badge variant="outline" className={cn('text-[10px] font-normal', workMaterialTone(event.workMaterialStatus, overdue))}>{workMaterialLabel(event.workMaterialStatus)}</Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={selected !== null} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="sm:max-w-2xl">
          {selected && (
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
              <div className="max-h-[58vh] space-y-3 overflow-y-auto pr-1 mmg-scroll">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className={cn('gap-1 text-[10px] font-normal', tone(selected))}>
                    {selected.kind === 'PREP' ? <Clock className="h-3 w-3" /> : <CalendarDays className="h-3 w-3" />}
                    {kindLabel(selected.kind)}
                  </Badge>
                  {selected.kind === 'PREP' && (
                    <Badge variant="outline" className="text-[10px] font-normal">{prepModeLabel(selected.prepLeadDays)}</Badge>
                  )}
                  <Badge variant="outline" className="text-[10px] font-normal">{statusLabel(selected.status)}</Badge>
                  <Badge variant="outline" className={cn('text-[10px] font-normal', workMaterialTone(selected.workMaterialStatus, selectedOverdue))}>{workMaterialLabel(selected.workMaterialStatus)}</Badge>
                  {selected.challengedNotNeeded && (
                    <Badge variant="outline" className="border-slate-400 bg-slate-100 text-[10px] font-normal text-slate-700">Challenge sent</Badge>
                  )}
                </div>

                {selected.notes && <p className="whitespace-pre-wrap rounded-md bg-muted p-3 text-xs">{selected.notes}</p>}

                <div className="grid gap-2 text-xs sm:grid-cols-2">
                  <p className="rounded-md border px-3 py-2"><span className="text-muted-foreground">Client / matter: </span>{[selected.clientName, selected.matterLabel].filter(Boolean).join(' · ') || '—'}</p>
                  <p className="rounded-md border px-3 py-2"><span className="text-muted-foreground">Assigned to: </span>{selected.assignedTo?.name ?? 'Not assigned'}</p>
                  <p className="rounded-md border px-3 py-2"><span className="text-muted-foreground">Department: </span>{selected.department?.name ?? 'Not set'}</p>
                  <p className="rounded-md border px-3 py-2"><span className="text-muted-foreground">Added by: </span>{selected.createdBy}</p>
                  {selected.parentEvent && <p className="rounded-md border px-3 py-2 sm:col-span-2"><span className="text-muted-foreground">Prep for: </span>{selected.parentEvent.title}</p>}
                  {selected.prepEvents.length > 0 && (
                    <p className="rounded-md border px-3 py-2 sm:col-span-2">
                      <span className="text-muted-foreground">Prep Events</span>
                      {selected.prepEvents.map((prep) => (
                        <span key={prep.id} className="mt-1 flex flex-wrap items-center gap-2 font-medium">
                          {prep.title} ({prep.date.slice(0, 10)})
                          <Badge variant="outline" className="text-[10px] font-normal">{prepModeLabel(prep.prepLeadDays)}</Badge>
                        </span>
                      ))}
                    </p>
                  )}
                </div>

                {(selected.court || selected.hearingLink || selected.meetingUrl) && (
                  <div className="space-y-1 rounded-md border px-3 py-2 text-xs">
                    <p className="flex items-center gap-1.5 font-medium">
                      <Landmark className="h-3.5 w-3.5 text-primary" />
                      {selected.court?.name ?? 'Court not set'}
                      {selected.court?.location ? ` — ${selected.court.location}` : ''}
                    </p>
                    {selected.hearingLink && <p className="text-muted-foreground">Magistrate / judge: {selected.hearingLink.officialName}</p>}
                    {selected.meetingUrl && (
                      <a href={selected.meetingUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-primary hover:underline">
                        <Video className="h-3.5 w-3.5" />
                        {selected.meetingUrlEdited ? 'Meeting link (changed)' : 'Meeting link'}
                      </a>
                    )}
                  </div>
                )}

                <div className="space-y-2 rounded-md border px-3 py-2.5 text-xs">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    <FileText className="h-3.5 w-3.5 text-primary" /> Work material
                    <Badge variant="outline" className={cn('text-[10px] font-normal', workMaterialTone(selected.workMaterialStatus, selectedOverdue))}>{workMaterialLabel(selected.workMaterialStatus)}</Badge>
                  </p>
                  {selected.workMaterials.length === 0 ? (
                    <p className="text-muted-foreground">No work material is linked to this date.</p>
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
                                if (!client) return;
                                setSelected(null);
                                onOpenMatter(client.id, folder.matter!.id, folder.id);
                              }}
                            >
                              <FolderOpen className="h-3.5 w-3.5 shrink-0" />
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
                              onClick={() => onOpenDocument(material.document!.id)}
                            >
                              {material.document.title}
                            </button>
                          ) : (
                            <span className="text-muted-foreground">An item no longer available</span>
                          )}
                          <span className="text-muted-foreground">Added by {material.addedBy}</span>
                          {material.verifiedBy ? (
                            <span className="flex items-center gap-1 text-sky-700"><CheckCircle2 className="h-3 w-3" /> Checked by {material.verifiedBy}</span>
                          ) : (
                            <span className="text-muted-foreground">Not checked</span>
                          )}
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
                  {selected.verifiedBy && <p className="text-muted-foreground">Checked by {selected.verifiedBy}</p>}
                </div>

                <div className="space-y-1 rounded-md border px-3 py-2.5 text-xs">
                  <p className="font-medium">Physical file</p>
                  <p className="text-muted-foreground">
                    Reference: {selected.physicalFileRef ?? 'Not recorded'} ·{' '}
                    {selected.reconciled === true
                      ? `Reconciled by ${selected.reconciledBy ?? 'a user'}`
                      : selected.reconciled === false
                        ? `Does not match — reported by ${selected.reconciledBy ?? 'a user'}`
                        : 'Not reconciled yet'}
                  </p>
                  {selected.mismatchNote && <p className="text-amber-800">Mismatch: {selected.mismatchNote}</p>}
                </div>
              </div>

              <DialogFooter className="flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5"
                  disabled={!clientId}
                  onClick={() => {
                    if (!clientId) return;
                    setSelected(null);
                    onOpenMatter(clientId, matter?.id ?? null, selected.folder?.id ?? null);
                  }}
                >
                  <FolderOpen className="h-3.5 w-3.5" /> Open matter
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5"
                  disabled={!folderClientId || !firstFolder?.matter?.id}
                  onClick={() => {
                    if (!folderClientId || !firstFolder?.matter?.id || !firstFolder?.id) return;
                    setSelected(null);
                    onOpenMatter(folderClientId, firstFolder.matter.id, firstFolder.id);
                  }}
                >
                  <FolderOpen className="h-3.5 w-3.5" /> Open folder
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5"
                  disabled={!firstDocumentId}
                  onClick={() => {
                    if (!firstDocumentId) return;
                    setSelected(null);
                    onOpenDocument(firstDocumentId);
                  }}
                >
                  <FileText className="h-3.5 w-3.5" /> Open document
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5 border-sky-600 bg-sky-50 text-sky-900 hover:bg-sky-100"
                  disabled={working || selected.workMaterials.length === 0 || selected.workMaterialStatus === 'CHECKED'}
                  onClick={() => void act({ verifyWorkMaterial: true }, 'Work material checked.')}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Checked
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5"
                  disabled={working || (selected.workMaterialStatus !== 'NOT_NEEDED' && selected.workMaterialStatus !== 'CHECKED')}
                  onClick={() => void act({ workMaterialStatus: 'NONE' }, 'Asking for work material again.')}
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Ask again
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-1.5 border-slate-400 bg-slate-100 text-slate-700 hover:bg-slate-200"
                  disabled={working || selected.workMaterialStatus !== 'NOT_NEEDED' || selected.challengedNotNeeded}
                  onClick={() => void act({ challengeNotNeeded: true }, 'Challenge sent to the assigned user.')}
                >
                  <ShieldAlert className="h-3.5 w-3.5" /> Challenge not needed
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
