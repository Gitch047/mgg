'use client';

// Share dialog — how a manager or owner grants access to one resource.
// Version 6.2: the picker offers EVERY account, not only guests — for a Guest
// the share OPENS THE DRIVE (they see only what is shared); for a staff member
// below manager its one power is opening a single confidential document. The
// outside-brief round adds calendar dates, clients and matters to the older
// folder/document targets and an "Invite outside user" form that POSTs to
// /api/invites.
//
// Gate: canManageAccess (managers and owners) — the same floor the access
// panel uses. The component renders nothing for everyone else, and the
// server re-checks the identical gate on both create and revoke.
//
// The confidential rules live in the dialog copy so nobody is surprised
// (rewritten in 6.17 for marker-only confidentiality):
//   - sharing never removes a document's confidential mark;
//   - while the mark is ON the document is visible to its marker and the
//     administrator only — every share waits (it reactivates on unmark);
//   - a FOLDER share never carries a confidential document.
//
// Controlled mode: pass open + onOpenChange to render WITHOUT a trigger
// (used by the three-dot menus); leave them out for the classic icon button.
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Copy, Loader2, Search, UserRoundPlus, Users } from 'lucide-react';
import { toast } from 'sonner';
import { canManageAccess } from '@/lib/acl';
import { createGrant, revokeGrant, MmgApiError } from '@/lib/mmg-api';
import type { GrantRow, LexUser } from '@/lib/mmg-types';
import type { GrantPermission, InviteResourceType } from '@/lib/guest-access';
import { cn } from '@/lib/utils';
import { format } from 'date-fns';
import { RoleBadge } from '@/components/mmg/role-badge';

export type ShareTarget = {
  kind: 'calendar-event' | 'client' | 'matter' | 'folder' | 'document';
  id: string;
  name: string;
  // Where the target lives, shown by callers that know the context.
  contextLabel?: string;
};

// Bootstrap's GrantRow predates the new resource fields; managers receive
// them now, so read them through a local widening instead of editing the
// shared type from another agent's file.
type ShareGrantRow = GrantRow & {
  calendarEventId?: string | null;
  clientId?: string | null;
  matterId?: string | null;
  permission?: GrantPermission | string | null;
  expiresAt?: string | null;
  invitedBy?: string | null;
};

const RESOURCE_BY_KIND: Record<ShareTarget['kind'], InviteResourceType> = {
  'calendar-event': 'CALENDAR_EVENT',
  client: 'CLIENT',
  matter: 'MATTER',
  folder: 'FOLDER',
  document: 'DOCUMENT',
};

const FIELD_BY_KIND: Record<ShareTarget['kind'], string> = {
  'calendar-event': 'calendarEventId',
  client: 'clientId',
  matter: 'matterId',
  folder: 'folderId',
  document: 'documentId',
};

const KIND_LABELS: Record<ShareTarget['kind'], string> = {
  'calendar-event': 'calendar date',
  client: 'client folder',
  matter: 'matter',
  folder: 'folder',
  document: 'document',
};

const PERMISSION_LABELS: Record<GrantPermission, string> = {
  VIEW: 'View only',
  COMMENT: 'Comment',
  ADD_MATERIAL: 'Add brief material',
  EDIT_FEES: 'Edit fee figures',
};

// Outside brief users get the three brief permissions only. Fee edits go to
// internal accounts; the server rejects EDIT_FEES on the invite route too.
const INVITE_PERMISSIONS: GrantPermission[] = ['VIEW', 'COMMENT', 'ADD_MATERIAL'];

function grantMatchesTarget(grant: ShareGrantRow, target: ShareTarget): boolean {
  switch (target.kind) {
    case 'calendar-event': return grant.calendarEventId === target.id;
    case 'client': return grant.clientId === target.id;
    case 'matter': return grant.matterId === target.id;
    case 'folder': return grant.folderId === target.id;
    case 'document': return grant.documentId === target.id;
  }
}

function permissionLabel(value: ShareGrantRow['permission']): string | null {
  if (!value) return null;
  return PERMISSION_LABELS[value as GrantPermission] ?? value;
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new Error(typeof data?.error === 'string' ? data.error : 'Request failed. Please try again.');
  }
  return (await res.json()) as T;
}

export function ShareDialog({
  user,
  grants,
  people,
  guestUsers,
  target,
  onChanged,
  className,
  open: controlledOpen,
  onOpenChange: controlledChange,
}: {
  user: LexUser;
  grants: GrantRow[];
  // Version 6.2: EVERY account (the prop was guestUsers before).
  people: LexUser[];
  // Old prop name accepted for compatibility; ignored when people is given.
  guestUsers?: LexUser[];
  target: ShareTarget;
  onChanged: () => void;
  className?: string;
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
}) {
  const [innerOpen, setInnerOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [candidateId, setCandidateId] = useState<string>('');
  const [sharePermission, setSharePermission] = useState<GrantPermission>('VIEW');
  const [query, setQuery] = useState('');
  const [email, setEmail] = useState('');
  const [permission, setPermission] = useState<GrantPermission>('VIEW');
  const [expiry, setExpiry] = useState('');
  const [inviteMessage, setInviteMessage] = useState('');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteLink, setInviteLink] = useState<string | null>(null);

  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? (controlledOpen as boolean) : innerOpen;
  const setOpen = (o: boolean) => {
    setInnerOpen(o);
    controlledChange?.(o);
    if (o) {
      setCandidateId('');
      setSharePermission('VIEW');
      setQuery('');
      setEmail('');
      setPermission('VIEW');
      setExpiry('');
      setInviteMessage('');
      setInviteLink(null);
    }
  };

  if (!canManageAccess(user.role)) return null;

  const roster = people ?? guestUsers ?? [];
  // Shares of THIS resource only — the id lives in exactly one foreign key.
  const targetGrants = (grants as ShareGrantRow[]).filter((g) => grantMatchesTarget(g, target));
  const granteeIds = new Set(targetGrants.map((g) => g.userId));
  const candidates = roster.filter((u) => !granteeIds.has(u.id));
  const needle = query.trim().toLowerCase();
  const visibleCandidates = needle
    ? candidates.filter((u) => u.name.toLowerCase().includes(needle) || u.email.toLowerCase().includes(needle))
    : candidates;
  const selectedCandidate = roster.find((u) => u.id === candidateId) ?? null;
  const sharePermissions = selectedCandidate?.isClient
    ? INVITE_PERMISSIONS
    : (['VIEW', 'COMMENT', 'ADD_MATERIAL', 'EDIT_FEES'] as GrantPermission[]);

  const handleShare = async () => {
    if (!candidateId) return;
    const permissionToShare = selectedCandidate?.isClient ? 'VIEW' : sharePermission;
    setBusy(true);
    try {
      if (target.kind === 'folder' || target.kind === 'document') {
        // Keep the well-trodden mmg-api path for the original two targets.
        const body = target.kind === 'folder'
          ? { userId: candidateId, folderId: target.id, permission: permissionToShare }
          : { userId: candidateId, documentId: target.id, permission: permissionToShare };
        await createGrant(user.id, body);
      } else {
        await postJson('/api/grants', {
          userId: candidateId,
          resourceType: RESOURCE_BY_KIND[target.kind],
          [FIELD_BY_KIND[target.kind]]: target.id,
          permission: permissionToShare,
        });
      }
      const grantee = roster.find((u) => u.id === candidateId);
      toast.success('Access granted', {
        description: `${grantee?.name ?? 'The account'} can now ${permissionToShare === 'EDIT_FEES' ? 'edit the fee figures for' : 'see'} "${target.name}".`,
      });
      setOpen(false);
      onChanged();
    } catch (err) {
      if (err instanceof MmgApiError) toast.error(err.errorText);
      else toast.error(err instanceof Error ? err.message : 'Failed to share. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleInvite = async () => {
    const address = email.trim().toLowerCase();
    if (!address) {
      toast.error('Enter the outside user’s email address.');
      return;
    }
    setInviteBusy(true);
    try {
      const result = await postJson<{ guestCreated?: boolean; user?: { name?: string }; invitePath?: string }>('/api/invites', {
        email: address,
        resourceType: RESOURCE_BY_KIND[target.kind],
        resourceId: target.id,
        permission,
        expiresAt: expiry || undefined,
        message: inviteMessage.trim() || undefined,
      });
      // The route hands back a path, not a full address: the browser that
      // made the invitation supplies its own origin. A missing path is not an
      // error — the invitation still exists, there is just no link to copy.
      const invitePath = result.invitePath?.trim();
      setInviteLink(
        invitePath ? `${window.location.origin}${invitePath.startsWith('/') ? invitePath : `/${invitePath}`}` : null
      );
      toast.success('Outside user invited', {
        description: `${result.user?.name ?? address} can ${KIND_LABELS[target.kind]} "${target.name}"${expiry ? ` until ${expiry}` : ''}. They do not get a personal calendar.`,
      });
      setEmail('');
      setExpiry('');
      setInviteMessage('');
      setPermission('VIEW');
      // Stay open: the link below is the part the manager needs next.
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not send the invite. Please try again.');
    } finally {
      setInviteBusy(false);
    }
  };

  const copyInviteLink = async () => {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      toast.success('Invite link copied.');
    } catch {
      toast.error('Could not copy the link. Select the text and copy it by hand.');
    }
  };

  const handleRevoke = async (grant: GrantRow) => {
    setBusy(true);
    try {
      await revokeGrant(user.id, grant.id);
      toast.success('Access revoked', { description: `${grant.userName} can no longer see "${target.name}".` });
      onChanged();
    } catch (err) {
      if (err instanceof MmgApiError) toast.error(err.errorText);
      else toast.error('Failed to revoke. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => setOpen(o)}
    >
      {!isControlled && (
        <DialogTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Manage access to ${target.name}`}
            title="Manage access"
            className={cn('h-8 w-8 text-muted-foreground hover:text-foreground', className)}
            onClick={(e) => e.stopPropagation()}
          >
            <Users className="h-4 w-4" />
          </Button>
        </DialogTrigger>
      )}
      <DialogContent
        className="sm:max-w-lg max-h-[85vh] overflow-y-auto"
        // Portals bubble SYNTHETIC events through the React tree: when this
        // dialog sits inside a document Card, clicks must not reach the
        // Card's onClick (same guard as the move dialog).
        onClick={(e) => e.stopPropagation()}
      >
        <DialogHeader>
          <DialogTitle>Access — &quot;{target.name}&quot;</DialogTitle>
          <DialogDescription>
            Guests see only what is shared with them. A folder share includes everything filed inside it. A confidential
            document is visible to the person who marked it and the administrator only — its shares wait and reactivate
            when the mark is removed. Every grant and revoke is recorded in the audit log.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1.5 py-1">
          <Label htmlFor={`share-user-${target.id}`}>Share with an account</Label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              id={`share-search-${target.id}`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Type a name or email to search…"
              className="pl-8"
            />
          </div>
          <div className="max-h-44 space-y-1 overflow-y-auto rounded-md border p-1 mmg-scroll">
            {visibleCandidates.length === 0 ? (
              <p className="px-2.5 py-2 text-xs text-muted-foreground">
                {candidates.length === 0 ? 'Every account already has access.' : 'No account matches that search.'}
              </p>
            ) : (
              visibleCandidates.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => { setCandidateId(u.id); setSharePermission('VIEW'); }}
                  aria-pressed={candidateId === u.id}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors',
                    candidateId === u.id ? 'bg-accent ring-1 ring-primary' : 'hover:bg-accent/60'
                  )}
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">
                    {u.name
                      .split(/\s+/)
                      .map((p) => p[0])
                      .join('')
                      .toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium leading-tight">{u.name}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">{u.email}</span>
                  </span>
                  <RoleBadge role={u.role} className="shrink-0" />
                </button>
              ))
            )}
          </div>
          {candidateId && (
            <div className="space-y-1.5">
              <Label htmlFor={`share-permission-${target.id}`}>Permission for this account</Label>
              <select
                id={`share-permission-${target.id}`}
                value={sharePermissions.includes(sharePermission) ? sharePermission : 'VIEW'}
                onChange={(e) => setSharePermission(e.target.value as GrantPermission)}
                disabled={busy || inviteBusy}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
              >
                {sharePermissions.map((value) => (
                  <option key={value} value={value}>{PERMISSION_LABELS[value]}</option>
                ))}
              </select>
              <p className="text-[11px] text-muted-foreground">
                Edit fee figures is for internal matter-team members. Managers, owners and admin can edit every matter.
              </p>
            </div>
          )}
          <Button onClick={() => void handleShare()} disabled={busy || inviteBusy || !candidateId} className="w-full gap-2">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserRoundPlus className="h-4 w-4" />}
            Share with {candidateId ? roster.find((u) => u.id === candidateId)?.name ?? 'selection' : 'selection'}
          </Button>
        </div>

        <div className="space-y-3 border-t pt-4">
          <div className="flex items-center gap-2">
            <UserRoundPlus className="h-4 w-4 text-primary" />
            <h3 className="text-sm font-semibold">Invite outside user</h3>
          </div>
          <p className="text-xs text-muted-foreground">
            Give someone access to this {KIND_LABELS[target.kind]} only. Invited brief users do not get a personal
            calendar. Access expires automatically on the expiry date and can be revoked earlier, and every invitation is
            recorded in the audit log.
          </p>
          <div className="space-y-1.5">
            <Label htmlFor={`invite-email-${target.id}`}>Email address</Label>
            <Input
              id={`invite-email-${target.id}`}
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              disabled={inviteBusy}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`invite-resource-${target.id}`}>Resource</Label>
            <Input id={`invite-resource-${target.id}`} value={target.name} readOnly disabled className="bg-muted" />
            <p className="text-[11px] text-muted-foreground">
              {KIND_LABELS[target.kind]}
              {target.contextLabel ? ` · ${target.contextLabel}` : ''} — chosen from where you opened this dialog.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`invite-permission-${target.id}`}>Permission</Label>
              <select
                id={`invite-permission-${target.id}`}
                value={permission}
                onChange={(e) => setPermission(e.target.value as GrantPermission)}
                disabled={inviteBusy}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
              >
                {INVITE_PERMISSIONS.map((value) => (
                  <option key={value} value={value}>{PERMISSION_LABELS[value]}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`invite-expiry-${target.id}`}>Expiry date</Label>
              <Input
                id={`invite-expiry-${target.id}`}
                type="date"
                value={expiry}
                onChange={(e) => setExpiry(e.target.value)}
                disabled={inviteBusy}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`invite-message-${target.id}`}>Message (optional)</Label>
            <Textarea
              id={`invite-message-${target.id}`}
              value={inviteMessage}
              onChange={(e) => setInviteMessage(e.target.value)}
              placeholder="Anything the invited person should know…"
              rows={2}
              disabled={inviteBusy}
              maxLength={1000}
            />
          </div>
          <Button onClick={() => void handleInvite()} disabled={inviteBusy || busy || !email.trim()} className="w-full gap-2">
            {inviteBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserRoundPlus className="h-4 w-4" />}
            Invite outside user
          </Button>

          {inviteLink && (
            <div className="space-y-1.5 rounded-md border bg-accent/40 p-3">
              <Label htmlFor={`invite-link-${target.id}`}>Invite link</Label>
              <div className="flex gap-2">
                <Input
                  id={`invite-link-${target.id}`}
                  value={inviteLink}
                  readOnly
                  className="bg-background font-mono text-xs"
                  onClick={(e) => e.currentTarget.select()}
                />
                <Button
                  type="button"
                  variant="outline"
                  className="shrink-0 gap-1.5"
                  onClick={() => void copyInviteLink()}
                >
                  <Copy className="h-4 w-4" aria-hidden />
                  Copy invite link
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Send this link to the guest. It opens the Create account screen. The invitation record stays in the app.
              </p>
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <Label>Current access ({targetGrants.length})</Label>
          {targetGrants.length === 0 ? (
            <p className="rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground">
              Not shared with anyone yet.
            </p>
          ) : (
            <ul className="max-h-32 space-y-1.5 overflow-y-auto mmg-scroll">
              {targetGrants.map((g) => (
                <li key={g.id} className="flex items-center gap-2 rounded-md border bg-card px-2.5 py-1.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium leading-tight">{g.userName}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      shared by {g.invitedBy ?? g.grantedBy} · {format(new Date(g.createdAt), 'd MMM yyyy')}
                      {permissionLabel(g.permission) ? ` · ${permissionLabel(g.permission)}` : ''}
                      {g.expiresAt ? ` · expires ${format(new Date(g.expiresAt), 'd MMM yyyy')}` : ''}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 shrink-0 text-xs text-red-700 hover:bg-red-50 hover:text-red-800"
                    disabled={busy || inviteBusy}
                    onClick={() => void handleRevoke(g)}
                  >
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={busy || inviteBusy}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
