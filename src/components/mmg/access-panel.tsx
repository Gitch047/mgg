'use client';

// Access panel — the firm directory with access level selects.
// Version 4 GOVERNANCE rules, mirrored from acl.ts (the server re-checks):
//   - a manager may only touch levels 1-3; touching a manager or owner is an
//     OWNER decision (canManageUserRole);
//   - a manager may only ASSIGN levels 1-3; appointing a manager or owner is
//     an OWNER decision (canAssignRole);
//   - self-change is closed;
//   - the last manager/owner cannot be demoted (server 409s).
// Version 4 DELETION: each row carries a delete action — an owner deletes
// outright; a manager's ask becomes a 202 request in the owner's inbox.
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Loader2, MoreHorizontal, ShieldCheck, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ROLE_NAMES, canManageAccess, canManageUserRole, canAssignRole } from '@/lib/acl';
import { RoleBadge } from '@/components/mmg/role-badge';
import { MmgApiError, patchUserRole, requestDeleteUser } from '@/lib/mmg-api';
import type { LexUser } from '@/lib/mmg-types';

const titleCase = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();

// Which rungs may THIS requester assign to THIS target? The two Version 4
// exact-key rules, applied per row so the select only offers honest choices.
function assignableRoles(requesterRole: number, target: LexUser): number[] {
  return [1, 2, 3, 4, 5, 6].filter(
    (r) => r !== target.role && canManageUserRole(requesterRole, target.role) && canAssignRole(requesterRole, r)
  );
}

export function AccessPanel({
  currentUser,
  users,
  onRoleChanged,
  onUsersChanged,
}: {
  currentUser: LexUser;
  users: LexUser[];
  onRoleChanged: (updated: LexUser) => void;
  onUsersChanged?: () => void;
}) {
  const canManage = canManageAccess(currentUser.role);
  // Version 6.17 — the admin (level 6) acts with owner powers here.
  const isOwner = currentUser.role >= 5;
  const [busyId, setBusyId] = useState<string | null>(null);
  // Version 6.13 (production review) — the most consequential destructive
  // action in the panel now asks first, like every other destructive flow.
  const [pendingDelete, setPendingDelete] = useState<LexUser | null>(null);

  const changeRole = async (target: LexUser, role: number) => {
    if (role === target.role) return;
    setBusyId(target.id);
    try {
      const res = await patchUserRole(currentUser.id, target.id, role);
      toast.success('Access level updated', {
        description: `${res.user.name} is now ${titleCase(ROLE_NAMES[res.user.role] ?? 'Guest')}.`,
      });
      onRoleChanged(res.user);
    } catch (err) {
      if (err instanceof MmgApiError) {
        toast.error(err.errorText);
      } else {
        toast.error('Could not update the access level. Please try again.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const removeUser = async (target: LexUser) => {
    setBusyId(target.id);
    try {
      const res = await requestDeleteUser(currentUser.id, target.id);
      if (res.ok) {
        toast.success('Account deleted', {
          description: `${target.name}'s account was removed and recorded in the audit log.`,
        });
      } else {
        toast.info('Deletion request sent', {
          description: `An owner must approve the deletion of ${target.name}'s account. It now sits in their Approvals inbox.`,
        });
      }
      onUsersChanged?.();
    } catch (err) {
      if (err instanceof MmgApiError) toast.error(err.errorText);
      else toast.error('Could not delete the account.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Access</h3>
          {!canManage && <ShieldCheck className="h-4 w-4 text-muted-foreground/60" aria-hidden />}
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {canManage
            ? isOwner
              ? "Change a person's access level. Owners may appoint managers and owners; the administrator appoints administrators."
              : 'Change access levels 1-3. Only an owner can touch manager or owner accounts.'
            : 'Only managers and owners can change access levels.'}
        </p>
        <ul className="mt-3 space-y-1.5">
          {users.map((u) => {
            const choices = canManage ? assignableRoles(currentUser.role, u) : [];
            const self = u.id === currentUser.id;
            return (
              <li key={u.id} className="flex items-center gap-2 rounded-md border bg-card px-2.5 py-1.5">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 truncate text-sm font-medium leading-tight">
                    <span className="truncate">
                      {u.name}
                      {self && <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">(you)</span>}
                    </span>
                    {u.isClient && (
                      <Badge variant="outline" className="shrink-0 border-amber-300 bg-amber-100 text-[10px] text-amber-800">
                        Client
                      </Badge>
                    )}
                  </p>
                  <p className="truncate text-[11px] text-muted-foreground">{u.email}</p>
                </div>
                <RoleBadge role={u.role} />
                {busyId === u.id ? (
                  <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                ) : canManage && !self && choices.length > 0 ? (
                  <Select value={String(u.role)} onValueChange={(v) => void changeRole(u, Number(v))}>
                    <SelectTrigger className="h-7 w-[96px] text-xs" aria-label={`Change access level for ${u.name}`}>
                      {ROLE_NAMES[u.role] ?? 'Guest'}
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={String(u.role)}>{ROLE_NAMES[u.role] ?? 'Guest'}</SelectItem>
                      {choices.map((r) => (
                        <SelectItem key={r} value={String(r)}>
                          {ROLE_NAMES[r]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <span className="w-[96px] shrink-0 text-right text-[11px] text-muted-foreground">
                    {self ? 'self-change closed' : canManage ? 'owner only' : ''}
                  </span>
                )}
                {canManage && !self && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        aria-label={`Actions for ${u.name}`}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        variant="destructive"
                        onSelect={(e) => {
                          e.preventDefault();
                          setPendingDelete(u);
                        }}
                      >
                        <Trash2 className="h-4 w-4" />
                        {isOwner ? 'Delete account' : 'Request deletion'}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </li>
            );
          })}
        </ul>

        {/* Delete-account confirmation (Version 6.13): the dropdown item only
            arms the dialog; the call happens here, after a real click on a
            button that says what it is about to do. */}
        <AlertDialog open={pendingDelete !== null} onOpenChange={(o) => !o && setPendingDelete(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{isOwner ? 'Delete this account?' : 'Request deletion of this account?'}</AlertDialogTitle>
              <AlertDialogDescription>
                {pendingDelete &&
                  (isOwner
                    ? `${pendingDelete.name} (${pendingDelete.email}) will be removed immediately, along with their shares. This is recorded in the audit log and cannot be undone.`
                    : `An owner will be asked to approve deleting ${pendingDelete.name} (${pendingDelete.email}). Until they decide, nothing changes.`)}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                className="bg-destructive text-white hover:bg-destructive/90"
                onClick={() => {
                  if (pendingDelete) void removeUser(pendingDelete);
                  setPendingDelete(null);
                }}
              >
                {isOwner ? 'Delete account' : 'Send request'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardContent>
    </Card>
  );
}
