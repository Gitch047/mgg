'use client';

// Notifications bell — Version 5. Polls /api/notifications every 60 seconds,
// shows the unread count as a badge, and lists the latest messages. Opening
// the popover also refreshes the app data (a ROLE_CHANGED message means the
// signed-in account's permissions just moved — the shell must re-read it).
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Bell,
  CalendarClock,
  CalendarDays,
  CheckCheck,
  CheckCircle2,
  CircleAlert,
  CircleDollarSign,
  FileText,
  Receipt,
  ShieldQuestion,
  Sun,
  Trash2,
  UserRoundCog,
  UserRoundPlus,
} from 'lucide-react';
import { toast } from 'sonner';
import { fetchNotifications, markNotificationsRead } from '@/lib/mmg-api';
import type { LexUser, NotificationRow } from '@/lib/mmg-types';
import { cn } from '@/lib/utils';
import { formatDistanceToNow } from 'date-fns';

const TYPE_ICONS: Record<string, typeof Bell> = {
  ROLE_CHANGED: UserRoundCog,
  DELETION_REQUESTED: ShieldQuestion,
  DELETION_RESOLVED: CircleAlert,
  // Calendar, work material and the draft-charge proposal flow.
  CALENDAR_CREATED: CalendarDays,
  CALENDAR_REMINDER: CalendarClock,
  CALENDAR_DELETE_REVIEW_REQUESTED: Trash2,
  CALENDAR_DELETED: Trash2,
  CALENDAR_DELETE_RESOLVED: CalendarDays,
  WORK_MATERIAL_ADDED: FileText,
  WORK_MATERIAL_VERIFIED: CheckCircle2,
  OWNER_DAILY_SUMMARY: Sun,
  DRAFT_CHARGE_CREATED: Receipt,
  DRAFT_CHARGE_RESOLVED: CircleDollarSign,
  // The decision route currently emits the two concrete endings; they show
  // the same label family as the generic RESOLVED type above.
  DRAFT_CHARGE_APPROVED: CircleDollarSign,
  DRAFT_CHARGE_REJECTED: CircleDollarSign,
  OUTSIDE_USER_INVITED: UserRoundPlus,
};

// Plain-language labels for the new bells. Unknown types keep the old
// fallback: a Bell icon, the message and the relative time — no invented tag.
const TYPE_LABELS: Record<string, string> = {
  CALENDAR_CREATED: 'Calendar date added',
  CALENDAR_REMINDER: 'Calendar reminder',
  CALENDAR_DELETE_REVIEW_REQUESTED: 'Deleted date needs review',
  CALENDAR_DELETED: 'Calendar date deleted',
  CALENDAR_DELETE_RESOLVED: 'Deleted date decided',
  WORK_MATERIAL_ADDED: 'Work material added',
  WORK_MATERIAL_VERIFIED: 'Work material checked',
  OWNER_DAILY_SUMMARY: 'Owner daily summary',
  DRAFT_CHARGE_CREATED: 'Draft charge proposed',
  DRAFT_CHARGE_RESOLVED: 'Draft charge decided',
  DRAFT_CHARGE_APPROVED: 'Draft charge approved',
  DRAFT_CHARGE_REJECTED: 'Draft charge rejected',
  OUTSIDE_USER_INVITED: 'Outside user invited',
};

export function NotificationsBell({
  user,
  onOpenAppData,
}: {
  user: LexUser;
  // Called when the popover opens so the shell can re-sync (role changes).
  onOpenAppData?: () => void;
}) {
  const [rows, setRows] = useState<NotificationRow[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetchNotifications(user.id);
      setRows(res.notifications);
      setUnread(res.unread);
    } catch {
      // the bell never shouts: a failed poll just waits for the next one
    }
  }, [user.id]);

  useEffect(() => {
    // Intentional mount-fetch + 60s poll — same post-hydration convention
    // as editor-view's pageSetup load.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    timer.current = setInterval(() => void load(), 60_000);
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, [load]);

  const markAll = async () => {
    setBusy(true);
    try {
      await markNotificationsRead(user.id);
      await load();
    } catch {
      // Version 6.13 — a failed mark-all told nobody anything (the void call
      // left an unhandled rejection). Now it says so, quietly.
      toast.error('Could not mark notifications read. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) onOpenAppData?.();
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Notifications${unread ? ` — ${unread} unread` : ''}`} className="relative w-9 h-9">
          <Bell className="h-4 w-4" />
          {unread > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-white">
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <p className="text-sm font-semibold">Notifications</p>
          {unread > 0 && (
            <Button variant="ghost" size="sm" className="h-7 gap-1.5 text-xs" disabled={busy} onClick={() => void markAll()}>
              <CheckCheck className="h-3.5 w-3.5" />
              Mark all read
            </Button>
          )}
        </div>
        <div className="max-h-80 overflow-y-auto mmg-scroll">
          {rows.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              Nothing yet. Role changes, deletion requests and their answers land here.
            </p>
          ) : (
            <ul className="divide-y">
              {rows.map((n) => {
                const Icon = TYPE_ICONS[n.type] ?? Bell;
                return (
                  <li key={n.id} className={cn('flex gap-2.5 px-3 py-2.5', !n.read && 'bg-accent/40')}>
                    <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', !n.read ? 'text-primary' : 'text-muted-foreground')} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm leading-snug">{n.message}</p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {TYPE_LABELS[n.type] ? <>{TYPE_LABELS[n.type]} · </> : null}
                        {formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })}
                      </p>
                    </div>
                    {!n.read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden />}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
