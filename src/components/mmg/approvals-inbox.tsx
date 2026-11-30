'use client';

// APPROVALS INBOX — the owners' and administrator's decision desk. Version 4 gave ACCOUNT
// deletions the ask-first loop; Version 6.5 extends it to FILES and FOLDERS:
// a manager's delete now records a request instead of deleting, and the
// owner approves (the deletion then happens here) or rejects. Both answers
// are audited and both notify the manager who asked — the loop closes where
// it started. Files and folders first (daily work), accounts second (rare).
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { CalendarDays, CheckCircle2, FileText, Folder, Loader2, RotateCcw, ShieldQuestion, UserX, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import {
  fetchContentDeletionRequests,
  fetchDeletionRequests,
  resolveContentDeletionRequest,
  resolveDeletionRequest,
  MmgApiError,
} from '@/lib/mmg-api';
import type { ContentDeletionRequestRow, DeletionRequestRow, LexUser } from '@/lib/mmg-types';
import { format } from 'date-fns';

export function ApprovalsInbox({ user, onChanged }: { user: LexUser; onChanged?: () => void }) {
  const [filesPending, setFilesPending] = useState<ContentDeletionRequestRow[]>([]);
  const [filesResolved, setFilesResolved] = useState<ContentDeletionRequestRow[]>([]);
  const [datesPending, setDatesPending] = useState<ContentDeletionRequestRow[]>([]);
  const [datesResolved, setDatesResolved] = useState<ContentDeletionRequestRow[]>([]);
  const [accountsPending, setAccountsPending] = useState<DeletionRequestRow[]>([]);
  const [accountsResolved, setAccountsResolved] = useState<DeletionRequestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [filesRes, accountsRes] = await Promise.all([
        fetchContentDeletionRequests(user.id),
        fetchDeletionRequests(user.id),
      ]);
      setFilesPending(filesRes.pending.filter((r) => r.targetType !== 'CALENDAR_EVENT'));
      setFilesResolved(filesRes.resolved.filter((r) => r.targetType !== 'CALENDAR_EVENT'));
      setDatesPending(filesRes.pending.filter((r) => r.targetType === 'CALENDAR_EVENT'));
      setDatesResolved(filesRes.resolved.filter((r) => r.targetType === 'CALENDAR_EVENT'));
      setAccountsPending(accountsRes.pending);
      setAccountsResolved(accountsRes.resolved);
    } catch (err) {
      if (!(err instanceof MmgApiError) || err.status !== 403) {
        toast.error('Could not load the approval inbox.');
      }
    } finally {
      setLoading(false);
    }
  }, [user.id]);

  useEffect(() => {
    // Intentional mount-fetch — same post-hydration convention as
    // editor-view's pageSetup load.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const resolveFile = async (id: string, action: 'approve' | 'reject') => {
    setBusyId(id);
    try {
      await resolveContentDeletionRequest(user.id, id, action);
      toast.success(action === 'approve' ? 'Deletion approved — the file or folder has been removed.' : 'Deletion rejected — the file or folder stays.');
      await load();
      onChanged?.();
    } catch (err) {
      if (err instanceof MmgApiError) toast.error(err.errorText);
      else toast.error('Could not record the decision.');
    } finally {
      setBusyId(null);
    }
  };

  const resolveDate = async (id: string, action: 'approve' | 'reject') => {
    setBusyId(id);
    try {
      await resolveContentDeletionRequest(user.id, id, action);
      toast.success(
        action === 'approve'
          ? 'Permanent deletion approved — the date is in the Secure Bin for 60 days.'
          : 'Date restored to the calendar.'
      );
      await load();
      onChanged?.();
    } catch (err) {
      if (err instanceof MmgApiError) toast.error(err.errorText);
      else toast.error('Could not record the decision.');
    } finally {
      setBusyId(null);
    }
  };

  const resolveAccount = async (id: string, action: 'approve' | 'reject') => {
    setBusyId(id);
    try {
      await resolveDeletionRequest(user.id, id, action);
      toast.success(action === 'approve' ? 'Deletion approved.' : 'Deletion rejected.');
      await load();
      onChanged?.();
    } catch (err) {
      if (err instanceof MmgApiError) toast.error(err.errorText);
      else toast.error('Could not record the decision.');
    } finally {
      setBusyId(null);
    }
  };

  const totalPending = datesPending.length + filesPending.length + accountsPending.length;

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">Approvals</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Deleted diary dates wait here for an Owner or Admin to look at. You can restore the date or allow permanent
          deletion, which first rests in the Secure Bin for 60 days. Files, folders and accounts keep their older inbox.
          Every decision is audited.
        </p>
      </div>

      {/* Deleted diary dates: the user can restore, only Owner/Admin finally deletes. */}
      <Card>
        <CardContent className="p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <CalendarDays className="h-4 w-4 text-primary" />
            Deleted dates ({datesPending.length})
          </h3>
          {loading ? (
            <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </p>
          ) : datesPending.length === 0 ? (
            <p className="mt-3 rounded-md border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
              No deleted date is waiting. When someone removes a calendar date, it lands in their Recycle Bin and here for review.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {datesPending.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-md border bg-card px-3 py-2.5">
                  <CalendarDays className="h-4 w-4 shrink-0 text-red-700" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      Review the deleted date <span className="font-semibold">{r.targetTitle}</span>?
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {r.context ? `${r.context} · ` : ''}Deleted by {r.requestedBy} · {format(new Date(r.createdAt), 'd MMM yyyy, HH:mm')}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Restore gives it back. Permanent delete moves it to the Secure Bin for 60 days.
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1.5"
                      disabled={busyId === r.id}
                      onClick={() => void resolveDate(r.id, 'reject')}
                    >
                      {busyId === r.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                      Restore date
                    </Button>
                    <Button
                      size="sm"
                      className="gap-1.5 bg-destructive text-white hover:bg-destructive/90"
                      disabled={busyId === r.id}
                      onClick={() => void resolveDate(r.id, 'approve')}
                    >
                      {busyId === r.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <XCircle className="h-3.5 w-3.5" />}
                      Delete permanently
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Files & folders (Version 6.5) */}
      <Card>
        <CardContent className="p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <FileText className="h-4 w-4 text-primary" />
            Files &amp; folders ({filesPending.length})
          </h3>
          {loading ? (
            <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </p>
          ) : filesPending.length === 0 ? (
            <p className="mt-3 rounded-md border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
              No file or folder is waiting. When a manager asks to delete one, the request lands here.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {filesPending.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-md border bg-card px-3 py-2.5">
                  {r.targetType === 'FOLDER' ? (
                    <Folder className="h-4 w-4 shrink-0 text-amber-600" />
                  ) : (
                    <FileText className="h-4 w-4 shrink-0 text-primary/70" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      Delete the {r.targetType === 'FOLDER' ? 'folder' : 'document'}{' '}
                      <span className="font-semibold">{r.targetTitle}</span>?
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {r.context ? `${r.context} · ` : ''}Requested by {r.requestedBy} · {format(new Date(r.createdAt), 'd MMM yyyy, HH:mm')}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button
                      size="sm"
                      className="gap-1.5 bg-green-700 hover:bg-green-800 text-white"
                      disabled={busyId === r.id}
                      onClick={() => void resolveFile(r.id, 'approve')}
                    >
                      {busyId === r.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1.5 border-red-300 text-red-700 hover:bg-red-50 hover:text-red-800"
                      disabled={busyId === r.id}
                      onClick={() => void resolveFile(r.id, 'reject')}
                    >
                      {busyId === r.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <XCircle className="h-3.5 w-3.5" />}
                      Reject
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Accounts (Version 4, unchanged) */}
      <Card>
        <CardContent className="p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <UserX className="h-4 w-4 text-primary" />
            Accounts ({accountsPending.length})
          </h3>
          {loading ? (
            <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </p>
          ) : accountsPending.length === 0 ? (
            <p className="mt-3 rounded-md border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
              The account inbox is empty. When a manager asks to delete an account, the request lands here.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {accountsPending.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-md border bg-card px-3 py-2.5">
                  <ShieldQuestion className="h-4 w-4 shrink-0 text-primary" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      Delete the account of <span className="font-semibold">{r.targetName}</span>?
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      Requested by {r.requestedBy} · {format(new Date(r.createdAt), 'd MMM yyyy, HH:mm')}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button
                      size="sm"
                      className="gap-1.5 bg-green-700 hover:bg-green-800 text-white"
                      disabled={busyId === r.id}
                      onClick={() => void resolveAccount(r.id, 'approve')}
                    >
                      {busyId === r.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="gap-1.5 border-red-300 text-red-700 hover:bg-red-50 hover:text-red-800"
                      disabled={busyId === r.id}
                      onClick={() => void resolveAccount(r.id, 'reject')}
                    >
                      {busyId === r.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <XCircle className="h-3.5 w-3.5" />}
                      Reject
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {totalPending === 0 && !loading && (
        <p className="text-center text-xs text-muted-foreground">Everything is settled — all inboxes are empty.</p>
      )}

      {(datesResolved.length > 0 || filesResolved.length > 0 || accountsResolved.length > 0) && (
        <Card>
          <CardContent className="p-4">
            <h3 className="text-sm font-semibold">Recently resolved</h3>
            <ul className="mt-3 space-y-1.5">
              {datesResolved.map((r) => (
                <li key={r.id} className="flex items-center gap-2 rounded-md border bg-card px-3 py-2 text-sm">
                  <Badge variant={r.status === 'APPROVED' ? 'default' : 'secondary'} className="shrink-0 text-[10px]">
                    Deleted date
                  </Badge>
                  <span className="min-w-0 flex-1 truncate">
                    {r.targetTitle} — deleted by {r.requestedBy}
                    {r.resolvedBy ? `, resolved by ${r.resolvedBy}` : ''}
                  </span>
                </li>
              ))}
              {filesResolved.map((r) => (
                <li key={r.id} className="flex items-center gap-2 rounded-md border bg-card px-3 py-2 text-sm">
                  <Badge variant={r.status === 'APPROVED' ? 'default' : 'secondary'} className="shrink-0 text-[10px]">
                    {r.targetType === 'FOLDER' ? 'Folder' : 'Document'}
                  </Badge>
                  <span className="min-w-0 flex-1 truncate">
                    {r.targetTitle} — requested by {r.requestedBy}
                    {r.resolvedBy ? `, resolved by ${r.resolvedBy}` : ''}
                  </span>
                </li>
              ))}
              {accountsResolved.map((r) => (
                <li key={r.id} className="flex items-center gap-2 rounded-md border bg-card px-3 py-2 text-sm">
                  <Badge variant={r.status === 'APPROVED' ? 'default' : 'secondary'} className="shrink-0 text-[10px]">
                    Account
                  </Badge>
                  <span className="min-w-0 flex-1 truncate">
                    {r.targetName} — requested by {r.requestedBy}
                    {r.resolvedBy ? `, resolved by ${r.resolvedBy}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
