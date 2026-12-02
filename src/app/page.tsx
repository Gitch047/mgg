'use client';

// MGG Drive — single-page application shell, Version 6.4.
// Layout: a vertical sidebar rail (desktop) / drawer (mobile) carrying the
// Drive, Access, Approvals and Audit tabs plus the FOLDER MAP; the main area
// shows the card wall (drive), the TipTap editor, or the admin views.
// Identity comes from the NextAuth session cookie — no headers, no
// localStorage; the server re-reads the account fresh on every API call.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { FileText, Menu, Scale } from 'lucide-react';
import { toast } from 'sonner';
import { fetchMe, signOut, type SessionUser } from '@/lib/auth';
import { fetchBootstrap, fetchDocument, MmgApiError } from '@/lib/mmg-api';
import { isGuest } from '@/lib/acl';
import { formatNairobiDate } from '@/lib/nairobi-date';
import { LoginView } from '@/components/mmg/login-view';
import { DriveView, type MatterFilter } from '@/components/mmg/drive-view';
import { EditorView } from '@/components/mmg/editor-view';
import { AuditView } from '@/components/mmg/audit-view';
import { AccessPanel } from '@/components/mmg/access-panel';
import { AccessSummary } from '@/components/mmg/access-summary';
import { ApprovalsInbox } from '@/components/mmg/approvals-inbox';
import { FeeRulesView } from '@/components/mmg/fee-rules-view';
import { BillingDefaultsView } from '@/components/mmg/billing-defaults-view';
import { HolidayConfirmationView } from '@/components/mmg/holiday-confirmation-view';
import { CalendarView } from '@/components/mmg/calendar-view';
import { DepartmentsView } from '@/components/mmg/departments-view';
import { OwnerDashboardView } from '@/components/mmg/owner-dashboard-view';
import { RecycleBinView } from '@/components/mmg/recycle-bin-view';
import { AppSidebar, type View } from '@/components/mmg/app-sidebar';
import type { BootstrapData, FullDocument, InviteDetails, LexUser, NotificationRow } from '@/lib/mmg-types';
import type { EditorHandoff } from '@/lib/ai-result';
import { APP_VERSION } from '@/lib/version';

type Phase = 'loading' | 'login' | 'ready';

const GUEST_PERMISSION_LABELS: Record<string, string> = {
  VIEW: 'View only',
  COMMENT: 'Comment',
  ADD_MATERIAL: 'Add brief material',
  EDIT_FEES: 'Edit fee figures',
};

function invitationExpiryLabel(value: string | null): string {
  if (!value) return 'no expiry date';
  try {
    return formatNairobiDate(value);
  } catch {
    return value;
  }
}

// Version 6.18 — FIRST-RUN GUARD (ported from the boss's laptop build): if
// the server has no ADMIN account yet, the setup wizard must run before
// anyone can sign in. The check only happens on the login screen; if it
// fails, the visitor falls through to the normal login as before.
function FirstRunGate({
  onSignedIn,
  invite,
}: {
  onSignedIn: (user: SessionUser) => void;
  invite?: InviteDetails | null;
}) {
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch('/api/setup');
        const data = (await res.json()) as { needed?: boolean };
        if (alive && data.needed) {
          window.location.replace('/setup');
          return;
        }
      } catch {
        // If the check fails, fall through to the normal login screen.
      }
      if (alive) setChecked(true);
    })();
    return () => {
      alive = false;
    };
  }, []);
  if (!checked) return <AuthSplash />;
  return <LoginView onSignedIn={onSignedIn} invite={invite} />;
}

function BootSkeleton() {
  return (
    <div className="flex gap-6">
      <Skeleton className="hidden h-96 w-72 md:block" />
      <div className="flex-1 space-y-4">
        <div className="flex gap-3">
          <Skeleton className="h-9 w-48" />
          <Skeleton className="ml-auto h-9 w-40" />
          <Skeleton className="h-9 w-32" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
      </div>
    </div>
  );
}

function AuthSplash() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-accent/40">
      <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
        <Scale className="h-6 w-6" aria-hidden />
      </span>
      <p className="text-sm text-muted-foreground">Loading MGG Drive…</p>
    </div>
  );
}

export default function MmgDrivePage() {
  const [phase, setPhase] = useState<Phase>('loading');
  const [sessionUser, setSessionUser] = useState<SessionUser | null>(null);
  const [invite, setInvite] = useState<InviteDetails | null>(null);
  const [data, setData] = useState<BootstrapData | null>(null);
  const [booting, setBooting] = useState(true);
  const [view, setView] = useState<View>('drive');
  const [openDoc, setOpenDoc] = useState<FullDocument | null>(null);
  const [openPending, setOpenPending] = useState(false);
  // Version 6.28 — carries a cited review across a source-document jump.
  const [editorHandoff, setEditorHandoff] = useState<EditorHandoff | null>(null);
  const [filter, setFilter] = useState<MatterFilter | null>(null);
  // Version 6.43 — clickable notifications: the shell follows an in-app link
  // and hands the target to the view that owns it.
  const [focusCalendarEventId, setFocusCalendarEventId] = useState<string | null>(null);
  const [billingDeepLink, setBillingDeepLink] = useState<{ clientId: string; invoiceId?: string; nonce: number } | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const sessionRef = useRef<SessionUser | null>(null);
  useEffect(() => {
    sessionRef.current = sessionUser;
  }, [sessionUser]);

  const loadApp = useCallback(async (user: SessionUser): Promise<boolean> => {
    try {
      const res = await fetchBootstrap(user.id);
      setData(res);
      setPhase('ready');
      setBooting(false);
      return true;
    } catch (err) {
      if (err instanceof MmgApiError && err.status === 401) {
        // The account vanished (reseed?) — back to the login screen.
        return false;
      }
      toast.error('Could not reach MGG Drive. Check your connection.');
      return false;
    }
  }, []);

  // AuthGate: ask the server who this browser is on mount. When there is no
  // session, an ?invite= link is looked up BEFORE the login view appears — the
  // splash stays up until the invitation is known, so the invite screen never
  // flickers into the ordinary login screen. A signed-in browser ignores the
  // query and carries on as before.
  useEffect(() => {
    void (async () => {
      try {
        const user = await fetchMe();
        if (!user) {
          const token = new URLSearchParams(window.location.search).get('invite');
          if (token) {
            try {
              const res = await fetch(`/api/invites/accept?token=${encodeURIComponent(token)}`);
              const data = (await res.json().catch(() => null)) as { invite?: InviteDetails; error?: string } | null;
              if (res.ok && data?.invite) {
                setInvite(data.invite);
              } else {
                toast.error(typeof data?.error === 'string' ? data.error : 'That invitation could not be loaded. You can still sign in.');
              }
            } catch {
              toast.error('Could not load the invitation. You can still sign in.');
            }
          }
          setPhase('login');
          setBooting(false);
          return;
        }
        setSessionUser(user);
        const ok = await loadApp(user);
        if (!ok) {
          await signOut();
          setSessionUser(null);
          setPhase('login');
        }
      } catch {
        setPhase('login');
        setBooting(false);
      }
    })();
  }, [loadApp]);

  // Once the invitation has been used, the address bar goes back to plain "/".
  const clearInviteQuery = useCallback(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('invite')) return;
    url.searchParams.delete('invite');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);

  const handleSignedIn = useCallback(
    (user: SessionUser) => {
      if (invite) {
        clearInviteQuery();
        setInvite(null);
      }
      setSessionUser(user);
      setBooting(true);
      setView('drive');
      void loadApp(user);
    },
    [loadApp, invite, clearInviteQuery]
  );

  const handleSignOut = useCallback(async () => {
    await signOut();
    setSessionUser(null);
    setData(null);
    setOpenDoc(null);
    setEditorHandoff(null);
    setFilter(null);
    setView('drive');
    setPhase('login');
  }, []);

  const users = useMemo(() => data?.users ?? [], [data]);
  const currentUser: LexUser | null = useMemo(() => {
    if (!sessionUser) return null;
    const found = users.find((u) => u.id === sessionUser.id);
    if (found) return found;
    return {
      id: sessionUser.id,
      name: sessionUser.name,
      email: sessionUser.email,
      role: sessionUser.role,
      isClient: sessionUser.isClient,
      hasPassword: sessionUser.hasPassword,
      createdAt: new Date().toISOString(),
    };
  }, [users, sessionUser]);

  // Guests get a small reminder of what has been shared with them. Staff never
  // see this panel — they already have the whole drive.
  const guestInvites = !booting && data && currentUser && isGuest(currentUser.role) ? (data.guestInvitations ?? []) : [];

  const refresh = useCallback(async () => {
    const user = sessionRef.current;
    if (!user) return;
    try {
      const res = await fetchBootstrap(user.id);
      setData(res);
    } catch (err) {
      if (err instanceof MmgApiError && err.status === 401) {
        void handleSignOut();
      } else {
        toast.error('Could not reach MGG Drive. Check your connection.');
      }
    }
  }, [handleSignOut]);

  const openDocument = useCallback(
    async (id: string, handoff?: EditorHandoff | null) => {
      const user = sessionRef.current;
      if (!user) return;
      setEditorHandoff(handoff ?? null);
      setOpenPending(true);
      try {
        const res = await fetchDocument(user.id, id);
        setOpenDoc(res.document);
        setView('editor');
        void refresh();
      } catch (err) {
        if (err instanceof MmgApiError) {
          if (err.status === 401) {
            void handleSignOut();
            return;
          }
          toast.error(err.errorText);
        } else {
          toast.error('Failed to open the document.');
        }
      } finally {
        setOpenPending(false);
      }
    },
    [refresh, handleSignOut]
  );

  const handleDocumentCreated = useCallback(
    (doc: FullDocument) => {
      setEditorHandoff(null);
      setOpenDoc(doc);
      setView('editor');
      void refresh();
    },
    [refresh]
  );

  const handleFolderCreated = useCallback(() => {
    void refresh();
  }, [refresh]);

  // Renames keep the same ids — just re-read the bootstrap data.
  const handleFolderRenamed = useCallback(() => {
    void refresh();
  }, [refresh]);

  const handleMatterRenamed = useCallback(() => {
    void refresh();
  }, [refresh]);

  const handleFolderDeleted = useCallback(
    (id: string) => {
      setFilter((f) => (f && f.folderId === id ? { ...f, folderId: null } : f));
      void refresh();
    },
    [refresh]
  );

  // Version 6.16 — a main parent (client) folder left for the Recycle Bin:
  // if the browser stood inside it, step back out to the top wall first.
  const handleClientFolderDeleted = useCallback(
    (clientId: string) => {
      setFilter((f) => (f && f.clientId === clientId ? null : f));
      void refresh();
    },
    [refresh]
  );

  const handleDocumentMoved = useCallback(
    (_doc: FullDocument) => {
      void refresh();
    },
    [refresh]
  );

  const handleDocumentDeleted = useCallback(
    (id: string) => {
      setOpenDoc((doc) => {
        if (doc?.id === id) {
          setView('drive');
          return null;
        }
        return doc;
      });
      void refresh();
    },
    [refresh]
  );

  const handleDocUpdated = useCallback((doc: FullDocument) => {
    setOpenDoc(doc);
  }, []);

  const handleBackToDrive = useCallback(() => {
    setEditorHandoff(null);
    setOpenDoc(null);
    setView('drive');
    void refresh();
  }, [refresh]);

  const handleRoleChanged = useCallback(
    (_u: LexUser) => {
      void refresh();
    },
    [refresh]
  );

  if (phase === 'loading') {
    return <AuthSplash />;
  }

  if (phase === 'login' || !sessionUser || !currentUser) {
    return <FirstRunGate onSignedIn={handleSignedIn} invite={invite} />;
  }

  // Follow a notification's in-app hint. Calendar opens the exact date; billing
  // opens the client ledger (and the invoice desk) instead of dropping the
  // reader at the top of the drive.
  const openNotification = (notification: NotificationRow) => {
    const raw = notification.actionUrl
      ?? (notification.targetType === 'CALENDAR_EVENT' && notification.targetId
        ? `/calendar?event=${encodeURIComponent(notification.targetId)}`
        : null);
    if (!raw) return;
    let url: URL;
    try {
      url = new URL(raw, window.location.origin);
    } catch {
      return;
    }
    if (url.pathname === '/calendar') {
      const eventId = url.searchParams.get('event');
      if (eventId) setFocusCalendarEventId(eventId);
      setView('calendar');
      setDrawerOpen(false);
      return;
    }
    if (url.pathname === '/billing') {
      const clientId = url.searchParams.get('client');
      if (!clientId) return;
      setFilter({ clientId, matterId: null, folderId: null });
      setBillingDeepLink({
        clientId,
        invoiceId: url.searchParams.get('invoice') ?? undefined,
        nonce: Date.now(),
      });
      setView('drive');
      setDrawerOpen(false);
    }
  };

  const sidebar = (onNavigate?: () => void) => (
    <AppSidebar
      user={currentUser}
      view={view}
      onViewChange={setView}
      onNavigate={onNavigate}
      onSignOut={() => void handleSignOut()}
      onAppDataRefresh={() => void refresh()}
      onOpenNotification={openNotification}
    />
  );

  return (
    <div className="flex min-h-screen bg-background">
      {/* Desktop rail */}
      <aside className="sticky top-0 hidden h-screen w-72 shrink-0 border-r bg-background md:block">
        {sidebar()}
      </aside>

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile top bar with the drawer */}
        <header className="sticky top-0 z-40 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80 md:hidden">
          <div className="flex h-14 items-center gap-2 px-4">
            <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
              <SheetTrigger asChild>
                <Button variant="outline" size="icon" aria-label="Open navigation">
                  <Menu className="h-5 w-5" />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="w-80 p-0">
                <SheetTitle className="sr-only">Navigation</SheetTitle>
                {sidebar(() => setDrawerOpen(false))}
              </SheetContent>
            </Sheet>
            <span className="flex items-center gap-2 text-sm font-semibold">
              <Scale className="h-4 w-4" />
              MGG Drive
            </span>
            <span className="ml-auto rounded border bg-accent/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">v{APP_VERSION}</span>
          </div>
        </header>

        {/* Content */}
        <main className="mx-auto w-full max-w-[1500px] flex-1 px-4 py-6 sm:px-6">
          {guestInvites.length > 0 && (
            <section className="mb-4 rounded-lg border bg-accent/40 p-3" aria-label="Shared with you">
              <h2 className="text-sm font-semibold">Shared with you</h2>
              <ul className="mt-1.5 space-y-1">
                {guestInvites.map((row) => (
                  <li key={row.id} className="text-xs text-muted-foreground">
                    {row.resourceLabel} · {GUEST_PERMISSION_LABELS[row.permission] ?? row.permission} · expires{' '}
                    {invitationExpiryLabel(row.expiresAt)}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {booting || !data ? (
            <BootSkeleton />
          ) : view === 'audit' ? (
            <AuditView user={currentUser} />
          ) : view === 'calendar' ? (
            <CalendarView
              user={currentUser}
              focusEventId={focusCalendarEventId}
              onFocusEventHandled={() => setFocusCalendarEventId(null)}
              onOpenClient={(clientId) => {
                setFilter({ clientId, matterId: null, folderId: null });
                setView('drive');
              }}
              onOpenFolder={(clientId, matterId, folderId) => {
                setFilter({ clientId, matterId, folderId });
                setView('drive');
              }}
              onOpenDocument={(id) => void openDocument(id)}
              onChanged={() => void refresh()}
            />
          ) : view === 'owner-dashboard' ? (
            <OwnerDashboardView
              user={currentUser}
              users={users}
              onOpenMatter={(clientId, matterId, folderId) => {
                setFilter({ clientId, matterId, folderId: folderId ?? null });
                setView('drive');
              }}
              onOpenDocument={(id) => void openDocument(id)}
            />
          ) : view === 'access' ? (
            <div className="mx-auto max-w-3xl space-y-5">
              <div>
                <h2 className="text-lg font-semibold tracking-tight">Access</h2>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  Who can do what — the five rungs, governed so the firm always keeps a manager.
                </p>
              </div>
              <AccessSummary role={currentUser.role} isConfidential={false} />
              <AccessPanel currentUser={currentUser} users={users} onRoleChanged={handleRoleChanged} onUsersChanged={() => void refresh()} />
            </div>
          ) : view === 'departments' ? (
            <DepartmentsView user={currentUser} />
          ) : view === 'approvals' ? (
            <div className="mx-auto max-w-3xl">
              <ApprovalsInbox user={currentUser} onChanged={() => void refresh()} />
            </div>
          ) : view === 'fee-rules' ? (
            <FeeRulesView user={currentUser} />
          ) : view === 'billing-defaults' ? (
            <BillingDefaultsView user={currentUser} />
          ) : view === 'holiday-check' ? (
            <HolidayConfirmationView user={currentUser} />
          ) : view === 'recycle' ? (
            <RecycleBinView user={currentUser} onChanged={() => void refresh()} />
          ) : view === 'editor' && openDoc ? (
            <EditorView
              key={openDoc.id}
              user={currentUser}
              users={users}
              clients={data.clients}
              doc={openDoc}
              onBack={handleBackToDrive}
              onDocUpdated={handleDocUpdated}
              onDeleted={handleDocumentDeleted}
              onOpenDocument={(id, nextHandoff) => void openDocument(id, nextHandoff)}
              handoff={editorHandoff}
            />
          ) : (
            <DriveView
              user={currentUser}
              users={users}
              clients={data.clients}
              grants={data.grants}
              filter={filter}
              onFilterChange={setFilter}
              onOpenDocument={(id) => void openDocument(id)}
              onDocumentCreated={handleDocumentCreated}
              onDocumentDeleted={handleDocumentDeleted}
              onDocumentMoved={handleDocumentMoved}
              onFolderCreated={handleFolderCreated}
              onFolderDeleted={handleFolderDeleted}
              onFolderRenamed={handleFolderRenamed}
              onMatterRenamed={handleMatterRenamed}
              onClientFolderDeleted={handleClientFolderDeleted}
              onGrantsChanged={() => void refresh()}
              onUploadsComplete={() => void refresh()}
              openDocumentPending={openPending}
              billingDeepLink={billingDeepLink}
              onBillingDeepLinkHandled={() => setBillingDeepLink(null)}
            />
          )}
        </main>

        {/* Footer */}
        <footer className="mt-auto border-t bg-background pb-[env(safe-area-inset-bottom)]">
          <div className="mx-auto flex max-w-[1500px] flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs text-muted-foreground sm:px-6">
            <span className="flex items-center gap-1.5">
              <Scale className="h-3.5 w-3.5" />
              MGG Drive v{APP_VERSION} — document management for modern chambers
            </span>
            <span className="flex items-center gap-1.5">
              <FileText className="h-3.5 w-3.5" />
              One folder per client — dates stream from the files into the calendar
            </span>
          </div>
        </footer>
      </div>
    </div>
  );
}
