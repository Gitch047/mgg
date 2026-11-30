'use client';

// DocumentPeoplePanel — Version 6.10. The editor's People tab.
//
// It used to render the firm directory (every user account) inside a single
// document. At a hundred users and up that is neither useful nor prudent, so
// the tab now answers one document-scoped question: WHO can open THIS
// document, and HOW did each person get in? The list comes from
// GET /api/documents/[id]/people (the server decides; the UI only offers):
//
//   role           — their access level alone covers this document
//                    (badge = their role, no revoke: access is system-wide,
//                    managed on the admin People page);
//   document-share — someone shared this exact document with them
//                    (amber badge, revoke removes just this share);
//   folder-share   — a shared folder carries this document
//                    (amber badge, revoke removes the WHOLE folder share —
//                    the confirm says so loudly).
//
// Inviting: managers and owners get an "Add people" search box — type a name
// or email, pick a person, and the existing audited share API grants them
// this document. Editors, commenters and guests see the same list read-only,
// with an honest note about who may share. Nobody sees the directory here.
import { useCallback, useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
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
import { Loader2, Search, Trash2, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { canManageAccess, ROLE_NAMES } from '@/lib/acl';
import { RoleBadge } from '@/components/mmg/role-badge';
import { MmgApiError, createGrant, fetchDocumentPeople, revokeGrant } from '@/lib/mmg-api';
import type { DocumentPersonRow, LexUser } from '@/lib/mmg-types';

// The badge a share-based row wears — same amber family as the Client badge.
function ShareBadge({ row }: { row: DocumentPersonRow }) {
  const label = row.how === 'document-share' ? 'Shared this document' : 'Shared via folder';
  return (
    <Badge variant="outline" className="shrink-0 border-amber-300 bg-amber-100 text-[10px] text-amber-800">
      {label}
    </Badge>
  );
}

export function DocumentPeoplePanel({
  currentUser,
  docId,
  users,
}: {
  currentUser: LexUser;
  docId: string;
  users: LexUser[];
}) {
  const canManage = canManageAccess(currentUser.role);
  const [people, setPeople] = useState<DocumentPersonRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [inviteBusyId, setInviteBusyId] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<DocumentPersonRow | null>(null);
  const [revokeBusy, setRevokeBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetchDocumentPeople(currentUser.id, docId);
      setPeople(res.people);
      setLoadError(null);
    } catch (err) {
      setLoadError(
        err instanceof MmgApiError
          ? err.errorText
          : 'Could not load the people with access. Please try again.'
      );
    }
  }, [currentUser.id, docId]);

  useEffect(() => {
    // Intentional mount-fetch — same post-hydration convention as
    // editor-view's pageSetup load.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const invite = async (person: LexUser) => {
    setInviteBusyId(person.id);
    try {
      await createGrant(currentUser.id, { userId: person.id, documentId: docId });
      toast.success('Access granted', {
        description: `${person.name} can now open this document.`,
      });
      setQuery('');
      await load();
    } catch (err) {
      if (err instanceof MmgApiError) toast.error(err.errorText);
      else toast.error('Could not share the document. Please try again.');
    } finally {
      setInviteBusyId(null);
    }
  };

  const revoke = async () => {
    if (!revokeTarget?.grantId) return;
    setRevokeBusy(true);
    try {
      await revokeGrant(currentUser.id, revokeTarget.grantId);
      toast.success('Access revoked', {
        description: `${revokeTarget.name} can no longer open this document. The change is recorded in the audit log.`,
      });
      setRevokeTarget(null);
      await load();
    } catch (err) {
      if (err instanceof MmgApiError) toast.error(err.errorText);
      else toast.error('Could not revoke access. Please try again.');
    } finally {
      setRevokeBusy(false);
    }
  };

  // Invite candidates: the directory the page already holds, minus everyone
  // already on the list, matching what the manager typed. The candidate box
  // only ever shows the handful that match — the full list is never rendered.
  const withAccess = new Set((people ?? []).map((p) => p.id));
  const q = query.trim().toLowerCase();
  const candidates = q
    ? users
        .filter((u) => !withAccess.has(u.id))
        .filter((u) => u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q))
        .slice(0, 5)
    : [];

  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">People with access</h3>
          {people && (
            <span className="text-[11px] text-muted-foreground">
              {people.length} {people.length === 1 ? 'person' : 'people'}
            </span>
          )}
        </div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Everyone who can open this document, and how they got in.
        </p>

        {loadError && <p className="mt-3 text-xs text-destructive">{loadError}</p>}
        {!loadError && people === null && (
          <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading the audience…
          </div>
        )}

        {people !== null && (
          <ul className="mt-3 space-y-1.5">
            {people.map((p) => {
              const self = p.id === currentUser.id;
              return (
                <li key={p.id} className="rounded-md border bg-card px-2.5 py-1.5">
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5 truncate text-sm font-medium leading-tight">
                        <span className="truncate">
                          {p.name}
                          {self && <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">(you)</span>}
                        </span>
                        {p.isClient && (
                          <Badge variant="outline" className="shrink-0 border-amber-300 bg-amber-100 text-[10px] text-amber-800">
                            Client
                          </Badge>
                        )}
                      </p>
                      <p className="truncate text-[11px] text-muted-foreground">{p.email}</p>
                    </div>
                    {p.how === 'role' ? (
                      <RoleBadge role={p.role} />
                    ) : (
                      <ShareBadge row={p} />
                    )}
                    {canManage && p.grantId && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive"
                        onClick={() => setRevokeTarget(p)}
                        aria-label={`Revoke access for ${p.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                  {p.grantedByName && (
                    <p className="mt-0.5 text-[10px] text-muted-foreground/80">Shared by {p.grantedByName}</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {canManage ? (
          <div className="mt-3 border-t pt-3">
            <label htmlFor="mmg-invite-search" className="flex items-center gap-1.5 text-xs font-medium">
              <UserPlus className="h-3.5 w-3.5" /> Add people
            </label>
            <div className="relative mt-1.5">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="mmg-invite-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by name or email…"
                className="h-8 pl-8 text-xs"
                autoComplete="off"
              />
            </div>
            {candidates.length > 0 && (
              <ul className="mt-1.5 space-y-1">
                {candidates.map((u) => (
                  <li key={u.id}>
                    <button
                      type="button"
                      onClick={() => void invite(u)}
                      disabled={inviteBusyId !== null}
                      className="flex w-full items-center gap-2 rounded-md border bg-card px-2.5 py-1.5 text-left transition-colors hover:bg-accent disabled:opacity-60"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium leading-tight">{u.name}</p>
                        <p className="truncate text-[11px] text-muted-foreground">{u.email}</p>
                      </div>
                      <span className="shrink-0 text-[10px] text-muted-foreground">
                        {ROLE_NAMES[u.role] ?? 'Guest'}
                      </span>
                      {inviteBusyId === u.id ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
                      ) : (
                        <UserPlus className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {q && candidates.length === 0 && (
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                No account matches “{query.trim()}” that doesn&apos;t already have access.
              </p>
            )}
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              Sharing grants this exact document. To share a whole folder, use the folder&apos;s Share action in the drive.
            </p>
          </div>
        ) : (
          <p className="mt-3 border-t pt-3 text-[11px] text-muted-foreground">
            Only managers and owners can share this document or revoke access.
          </p>
        )}
      </CardContent>

      {/* Revoke confirm — a folder share is the louder of the two: removing it
          can cut other documents off too, so the description says so. */}
      <AlertDialog open={revokeTarget !== null} onOpenChange={(open) => !open && setRevokeTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {revokeTarget?.how === 'folder-share'
                ? `Remove the folder share for ${revokeTarget?.name ?? ''}?`
                : `Revoke access for ${revokeTarget?.name ?? ''}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {revokeTarget?.how === 'folder-share'
                ? `Their access rides on a shared folder. Revoking it removes the whole folder share — ${revokeTarget?.name ?? 'this person'} may lose access to other documents in that folder as well.`
                : `${revokeTarget?.name ?? 'This person'} will no longer be able to open this document.`}
              {' '}The change is recorded in the audit log.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={revokeBusy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void revoke();
              }}
              disabled={revokeBusy}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {revokeBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              Revoke
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
