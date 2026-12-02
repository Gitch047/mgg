'use client';

// APP SIDEBAR — the vertical navigation rail. Version 6.5: the folder map is
// GONE (the boss's call — the card wall in the main area is the only place
// folders are browsed and searched), and the Calendar joined the tabs. What
// remains: the wordmark, the tabs (Drive / Calendar / Owner dashboard / Access /
// Approvals / Audit), the notification bell and the account menu. One rail, both shapes:
// the desktop layout renders it as a sticky column; the mobile drawer wraps
// the SAME component in a Sheet (see page.tsx) and closes the drawer when a
// pick lands.
import { Button } from '@/components/ui/button';
import { Calculator, CalendarDays, Building2, ClipboardCheck, Coins, Scale, ShieldQuestion, UserCog, LayoutDashboard, History, Trash2 } from 'lucide-react';
import { canManageAccess, canManageAroRules, canManageBillingDefaults, canManageDepartments, canSeeBilling, canApproveDeletions, canComment, canSeeMasterCalendar } from '@/lib/acl';
import { AccountMenu } from '@/components/mmg/account-menu';
import { NotificationsBell } from '@/components/mmg/notifications-bell';
import type { LexUser, NotificationRow } from '@/lib/mmg-types';
import { cn } from '@/lib/utils';
import { APP_VERSION } from '@/lib/version';

export type View = 'drive' | 'calendar' | 'owner-dashboard' | 'editor' | 'access' | 'departments' | 'fee-rules' | 'billing-defaults' | 'holiday-check' | 'approvals' | 'audit' | 'recycle';

export function AppSidebar({
  user,
  view,
  onViewChange,
  onNavigate,
  onSignOut,
  onAppDataRefresh,
  onOpenNotification,
}: {
  user: LexUser;
  view: View;
  onViewChange: (v: View) => void;
  // Mobile drawer: called after a pick so the shell can close the drawer.
  onNavigate?: () => void;
  onSignOut: () => void;
  onAppDataRefresh?: () => void;
  onOpenNotification?: (notification: NotificationRow) => void;
}) {
  // LexUser is a plain type import; keep the prop name honest for the reader.
  const navItems: { key: View; label: string; icon: typeof LayoutDashboard; show: boolean }[] = [
    { key: 'drive', label: 'Drive', icon: LayoutDashboard, show: true },
    { key: 'calendar', label: 'Calendar', icon: CalendarDays, show: canComment(user.role) },
    { key: 'owner-dashboard', label: 'Owner dashboard', icon: ClipboardCheck, show: canSeeMasterCalendar(user.role) },
    // Every internal user needs their own bin for diary dates they delete.
    // The server shows managers the whole bin and everyone else only their own
    // binned dates; final deletion still sits with Owner/Admin.
    { key: 'recycle', label: 'Recycle Bin', icon: Trash2, show: canComment(user.role) },
    { key: 'access', label: 'Access', icon: UserCog, show: canManageAccess(user.role) },
    { key: 'departments', label: 'Departments', icon: Building2, show: canManageDepartments(user.role) },
    // Version 6.40 — the controlled ARO rule tables are a management decision.
    // Managers are partners here; owners and admin keep the same oversight.
    { key: 'fee-rules', label: 'Fee rules', icon: Calculator, show: canManageAroRules(user.role) },
    { key: 'billing-defaults', label: 'Legacy billing defaults', icon: Coins, show: canManageBillingDefaults(user.role) },
    // { key: 'holiday-check', label: 'Idd / Eid check', icon: CalendarCheck, show: canManageHolidayConfirmation(user.role) },
    { key: 'approvals', label: 'Approvals', icon: ShieldQuestion, show: canApproveDeletions(user.role) },
    { key: 'audit', label: 'Audit Log', icon: History, show: canSeeBilling(user.role) },
  ];

  return (
    <div className="flex h-full flex-col">
      {/* Wordmark */}
      <div className="flex items-center gap-2 px-3 py-3">
        <span className="flex h-8 w-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <Scale className="h-[18px] w-[18px]" aria-hidden />
        </span>
        <span className="text-sm font-semibold tracking-tight">MGG Drive</span>
        <span
          className="ml-auto rounded border bg-accent/60 px-1.5 py-0.5 font-mono text-[10px] tracking-wide text-muted-foreground"
          title="Application version — every delivered folder is named MGG_Version[n]"
        >
          v{APP_VERSION}
        </span>
      </div>

      {/* Tabs */}
      <nav className="space-y-0.5 px-2" aria-label="Main">
        {navItems
          .filter((n) => n.show)
          .map((n) => {
            const active = view === n.key || (n.key === 'drive' && view === 'editor');
            return (
              <Button
                key={n.key}
                variant="ghost"
                size="sm"
                aria-pressed={active}
                className={cn('w-full justify-start gap-2', active && 'bg-accent text-accent-foreground hover:bg-accent')}
                onClick={() => {
                  onViewChange(n.key);
                  onNavigate?.();
                }}
              >
                <n.icon className="h-4 w-4" />
                {n.label}
              </Button>
            );
          })}
      </nav>

      {/* Bottom: bell + account */}
      <div className="mt-auto flex items-center gap-1 border-t px-2 py-2">
        <NotificationsBell user={user} onOpenAppData={onAppDataRefresh} onOpenNotification={onOpenNotification} />
        <div className="min-w-0 flex-1">
          <AccountMenu user={user} onSignOut={onSignOut} />
        </div>
      </div>
    </div>
  );
}
