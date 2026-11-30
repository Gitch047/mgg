'use client';

// RECYCLE BIN (Version 6.16) — the safety net under every delete.
// Ordinary deletes rest here for 30 days; final deletes rest in the Secure Bin
// for 60 days. Managers, owners and admins can restore either bin. Only the
// Owner and Admin can move a record to the Secure Bin or purge it, and a legal
// hold blocks final deletion. One bin row = one delete action (a RecycleBatch):
// a folder tree deleted together comes back together.
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CalendarDays, FileText, Folder, FolderOpen, Loader2, RotateCcw, ShieldAlert, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  applyLegalHold,
  fetchLegalHolds,
  fetchRecycleBin,
  liftLegalHold,
  purgeFromRecycleBin,
  restoreFromRecycleBin,
  secureFromRecycleBin,
  MmgApiError,
  type RecycleBinBatch,
} from '@/lib/mmg-api';
import type { LegalHoldRow, LexUser } from '@/lib/mmg-types';
import { canComment, canManageLegalHold, OWNER, ADMIN } from '@/lib/acl';

type BinBatch = RecycleBinBatch & {
  secure: boolean;
  secureReason: string | null;
  legalHold: boolean;
  scheduledPurgeAt: string | null;
};

const KIND_META: Record<RecycleBinBatch['kind'], { icon: React.ReactNode; noun: string }> = {
  DOCUMENT: { icon: <FileText className="h-4 w-4 text-primary/70" />, noun: 'Document' },
  FOLDER: { icon: <Folder className="h-4 w-4 fill-amber-200/70 text-amber-600" />, noun: 'Folder' },
  CLIENT: { icon: <FolderOpen className="h-4 w-4 fill-amber-200/70 text-amber-600" />, noun: 'Client folder' },
  CALENDAR_EVENT: { icon: <CalendarDays className="h-4 w-4 text-red-700" />, noun: 'Calendar date' },
};

function daysLeftTone(daysLeft: number): string {
  if (daysLeft <= 3) return 'border-red-300 bg-red-50 text-red-800';
  if (daysLeft <= 7) return 'border-amber-300 bg-amber-50 text-amber-800';
  return 'text-muted-foreground';
}

export function RecycleBinView({ user, onChanged }: { user: LexUser; onChanged: () => void }) {
  // Every internal user who can open the calendar can open their own bin. The
  // server shows them only the dates they deleted; managers see the whole bin.
  const allowed = canComment(user.role);
  // Exact roles, not a floor: a Manager may restore and recycle, but must not
  // see the final-delete or Secure Bin buttons.
  const canPurge = user.role === OWNER || user.role === ADMIN;
  // A legal hold is an exact Owner/Admin compliance decision, not a floor.
  const canHold = canManageLegalHold(user.role);
  // A user who cannot open the bin starts already "loaded" (with empty data);
  // the allowed case starts loading and is filled by the mount fetch below.
  const [loading, setLoading] = useState(!allowed);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [retentionDays, setRetentionDays] = useState(30);
  const [secureRetentionDays, setSecureRetentionDays] = useState(60);
  const [batches, setBatches] = useState<BinBatch[]>([]);
  const [purgeTarget, setPurgeTarget] = useState<BinBatch | null>(null);
  const [secureTarget, setSecureTarget] = useState<BinBatch | null>(null);
  const [secureReason, setSecureReason] = useState('');
  const [holds, setHolds] = useState<LegalHoldRow[]>([]);
  const [holdAction, setHoldAction] = useState<{ batch: BinBatch; mode: 'place' | 'lift'; holdId?: string } | null>(null);
  const [holdReason, setHoldReason] = useState('');

  // The fetch itself is pure with respect to React state; the mount effect
  // applies its result in an async callback, so no setState runs synchronously
  // inside the effect body. Restore/purge/secure still use `load` for a full refresh.
  const fetchBatches = useCallback(async () => {
    const [res, holdRes] = await Promise.all([
      fetchRecycleBin(user.id),
      canHold ? fetchLegalHolds(user.id) : Promise.resolve({ holds: [] as LegalHoldRow[] }),
    ]);
    return { ...res, holds: holdRes.holds };
  }, [user.id, canHold]);
  const applyResult = useCallback((res: {
    batches: RecycleBinBatch[];
    retentionDays: number;
    secureRetentionDays?: number;
    holds?: LegalHoldRow[];
  }) => {
    setBatches(res.batches as BinBatch[]);
    setRetentionDays(res.retentionDays);
    setSecureRetentionDays(res.secureRetentionDays ?? 60);
    setHolds(res.holds ?? []);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      applyResult(await fetchBatches());
    } catch (err) {
      if (err instanceof MmgApiError) toast.error(err.errorText);
      else toast.error('Could not open the Recycle Bin.');
    } finally {
      setLoading(false);
    }
  }, [fetchBatches, applyResult]);

  useEffect(() => {
    if (!allowed) return;
    let alive = true;
    void fetchBatches()
      .then((res) => {
        if (alive) applyResult(res);
      })
      .catch((err) => {
        if (!alive) return;
        if (err instanceof MmgApiError) toast.error(err.errorText);
        else toast.error('Could not open the Recycle Bin.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [allowed, fetchBatches, applyResult]);

  const restore = async (batch: BinBatch) => {
    setBusyId(batch.id);
    try {
      const res = await restoreFromRecycleBin(user.id, batch.id);
      toast.success('Restored', { description: res.message ?? `"${batch.label}" is back on the drive.` });
      await load();
      onChanged();
    } catch (err) {
      if (err instanceof MmgApiError) toast.error(err.errorText);
      else toast.error('Could not restore this item.');
    } finally {
      setBusyId(null);
    }
  };

  const purge = async (batch: BinBatch) => {
    setBusyId(batch.id);
    try {
      const res = await purgeFromRecycleBin(user.id, batch.id);
      if (batch.secure) {
        toast.success('Deleted for good', { description: res.message ?? `"${batch.label}" was permanently removed from the Secure Bin.` });
      } else {
        toast.success('Moved to the Secure Bin', {
          description: res.message ?? `"${batch.label}" will be permanently removed in ${secureRetentionDays} days unless it is restored first.`,
        });
      }
      setPurgeTarget(null);
      await load();
      onChanged();
    } catch (err) {
      if (err instanceof MmgApiError) toast.error(err.errorText);
      else toast.error('Could not empty this item.');
    } finally {
      setBusyId(null);
    }
  };

  const secure = async (batch: BinBatch) => {
    const reason = secureReason.trim();
    if (!reason) {
      toast.error('Give a short reason for the Secure Bin.');
      return;
    }
    setBusyId(batch.id);
    try {
      const res = await secureFromRecycleBin(user.id, batch.id, reason);
      toast.success('Moved to the Secure Bin', {
        description: res.message ?? `"${batch.label}" will be permanently removed in ${secureRetentionDays} days unless it is restored first.`,
      });
      setSecureTarget(null);
      setSecureReason('');
      await load();
      onChanged();
    } catch (err) {
      if (err instanceof MmgApiError) toast.error(err.errorText);
      else toast.error('Could not move this batch to the Secure Bin.');
    } finally {
      setBusyId(null);
    }
  };

  const saveHold = async () => {
    if (!holdAction) return;
    const reason = holdReason.trim();
    if (!reason) {
      toast.error('Give a reason — every legal-hold change is audited.');
      return;
    }
    setBusyId(holdAction.batch.id);
    try {
      if (holdAction.mode === 'place') {
        await applyLegalHold(user.id, {
          targetType: 'RECYCLE_BATCH',
          targetId: holdAction.batch.id,
          batchId: holdAction.batch.id,
          reason,
        });
        toast.success('Legal hold placed.', { description: 'Final deletion and purge are blocked until the hold is lifted.' });
      } else {
        await liftLegalHold(user.id, { holdId: holdAction.holdId, reason });
        toast.success('Legal hold lifted.', { description: 'The record stays in the bin under its normal retention rule.' });
      }
      setHoldAction(null);
      setHoldReason('');
      await load();
      onChanged();
    } catch (err) {
      if (err instanceof MmgApiError) toast.error(err.errorText);
      else toast.error('Could not change the legal hold.');
    } finally {
      setBusyId(null);
    }
  };

  if (!allowed) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <BinIntro retentionDays={retentionDays} secureRetentionDays={secureRetentionDays} />
        <p className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
          You will see diary dates you delete here. You can restore them while an Owner or Admin reviews the delete.
        </p>
      </div>
    );
  }

  const ordinary = batches.filter((b) => !b.secure);
  const secured = batches.filter((b) => b.secure);
  const activeBatchHold = (batch: BinBatch) =>
    holds.find((hold) => hold.active && hold.targetType === 'RECYCLE_BATCH' && hold.targetId === batch.id) ?? null;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <BinIntro retentionDays={retentionDays} secureRetentionDays={secureRetentionDays} />

      {loading ? (
        <p className="flex items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-10 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Opening the bin…
        </p>
      ) : (
        <>
          <BinSection
            title="Recycle Bin — 30 days"
            description={`Normal deletes stay here for ${retentionDays} days. You can restore a diary date you deleted; an Owner or Admin reviews it. Only the Owner and Admin can delete permanently, and a legal hold blocks final deletion.`}
            batches={ordinary}
            emptyText={`Nothing in the ${retentionDays}-day Recycle Bin.`}
            canPurge={canPurge}
            canHold={canHold}
            activeHold={activeBatchHold}
            secureRetentionDays={secureRetentionDays}
            busyId={busyId}
            onRestore={(b) => void restore(b)}
            onPurge={setPurgeTarget}
            onSecure={(b) => {
              setSecureReason('');
              setSecureTarget(b);
            }}
            onHold={(b) => {
              setHoldReason('');
              setHoldAction({ batch: b, mode: 'place' });
            }}
            onLift={(b, holdId) => {
              setHoldReason('');
              setHoldAction({ batch: b, mode: 'lift', holdId });
            }}
          />
          <BinSection
            title="Secure Bin — 60 days"
            description={`Owner/Admin-only section. Final deletes stay here for ${secureRetentionDays} days, are kept for audit, and are then removed automatically. There is no Restore here; a legal hold keeps the record longer.`}
            batches={secured}
            emptyText={`Nothing in the ${secureRetentionDays}-day Secure Bin.`}
            canPurge={canPurge}
            canHold={canHold}
            activeHold={activeBatchHold}
            secureRetentionDays={secureRetentionDays}
            busyId={busyId}
            onRestore={(b) => void restore(b)}
            onPurge={setPurgeTarget}
            onSecure={(b) => {
              setSecureReason('');
              setSecureTarget(b);
            }}
            onHold={(b) => {
              setHoldReason('');
              setHoldAction({ batch: b, mode: 'place' });
            }}
            onLift={(b, holdId) => {
              setHoldReason('');
              setHoldAction({ batch: b, mode: 'lift', holdId });
            }}
          />
        </>
      )}

      <AlertDialog open={!!purgeTarget} onOpenChange={(o) => !o && setPurgeTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete permanently "{purgeTarget?.label}"?</AlertDialogTitle>
            <AlertDialogDescription>
              {purgeTarget?.secure ? (
                <>
                  This permanently deletes the record now. It has already spent its {secureRetentionDays} days in the
                  Secure Bin — there is no undo. If it is on legal hold, deletion is blocked.
                </>
              ) : (
                <>
                  This moves the record to the Secure Bin for {secureRetentionDays} days. After that it cannot be
                  restored. Only the Owner or Admin can do this, and a legal hold blocks final deletion.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busyId !== null}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busyId !== null}
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                if (purgeTarget) void purge(purgeTarget);
              }}
            >
              {busyId ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              Delete permanently
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!secureTarget} onOpenChange={(o) => !o && setSecureTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Move "{secureTarget?.label}" to the Secure Bin?</AlertDialogTitle>
            <AlertDialogDescription>
              This moves the record to the Secure Bin for {secureRetentionDays} days. After that it is permanently
              removed and cannot be restored. Only the Owner and Admin can do this, and a legal hold blocks final
              deletion.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="secure-bin-reason">Reason</Label>
            <Input
              id="secure-bin-reason"
              value={secureReason}
              onChange={(e) => setSecureReason(e.target.value)}
              placeholder="e.g. Final deletion approved by the client"
            />
            <p className="text-xs text-muted-foreground">The reason is written to the audit trail.</p>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busyId !== null}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busyId !== null || secureReason.trim().length === 0}
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={(e) => {
                e.preventDefault();
                if (secureTarget) void secure(secureTarget);
              }}
            >
              {busyId ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldAlert className="h-4 w-4" />}
              Move to Secure Bin
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!holdAction} onOpenChange={(o) => !o && setHoldAction(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {holdAction?.mode === 'lift' ? 'Lift the legal hold' : 'Place a legal hold'} on “{holdAction?.batch.label}”?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {holdAction?.mode === 'lift'
                ? 'Lifting the hold lets the normal retention rule run again. The lifting reason is written to the audit trail.'
                : 'A legal hold blocks final deletion and purge. Normal deletion into the Recycle Bin is still allowed. The reason is written to the audit trail.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor="legal-hold-reason">
              {holdAction?.mode === 'lift' ? 'Reason for lifting the hold' : 'Reason for the legal hold'}
            </Label>
            <Input
              id="legal-hold-reason"
              value={holdReason}
              onChange={(e) => setHoldReason(e.target.value)}
              placeholder={holdAction?.mode === 'lift' ? 'e.g. Matter closed; release approved' : 'e.g. Dispute pending — do not purge'}
            />
            <p className="text-xs text-muted-foreground">The name of the person making this change and the time are saved too.</p>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busyId !== null}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={busyId !== null || holdReason.trim().length === 0}
              className={holdAction?.mode === 'place' ? 'bg-destructive text-white hover:bg-destructive/90' : undefined}
              onClick={(e) => {
                e.preventDefault();
                void saveHold();
              }}
            >
              {busyId ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldAlert className="h-4 w-4" />}
              {holdAction?.mode === 'lift' ? 'Lift hold' : 'Place hold'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function BinIntro({ retentionDays, secureRetentionDays }: { retentionDays: number; secureRetentionDays: number }) {
  return (
    <div>
      <h2 className="text-lg font-semibold tracking-tight">Recycle Bin</h2>
      <p className="mt-0.5 text-sm text-muted-foreground">
        Normal deletes wait {retentionDays} days here. The Secure Bin is an Owner/Admin section: final deletes wait{' '}
        {secureRetentionDays} days and have no Restore. You can restore a diary date you deleted while an Owner or Admin
        reviews it. A legal hold blocks final deletion and purge.
      </p>
    </div>
  );
}

function BinSection({
  title,
  description,
  batches,
  emptyText,
  canPurge,
  canHold,
  activeHold,
  secureRetentionDays,
  busyId,
  onRestore,
  onPurge,
  onSecure,
  onHold,
  onLift,
}: {
  title: string;
  description: string;
  batches: BinBatch[];
  emptyText: string;
  canPurge: boolean;
  canHold: boolean;
  activeHold: (batch: BinBatch) => LegalHoldRow | null;
  secureRetentionDays: number;
  busyId: string | null;
  onRestore: (batch: BinBatch) => void;
  onPurge: (batch: BinBatch) => void;
  onSecure: (batch: BinBatch) => void;
  onHold: (batch: BinBatch) => void;
  onLift: (batch: BinBatch, holdId: string) => void;
}) {
  return (
    <section className="space-y-2">
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
      </div>
      {batches.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <ul className="space-y-2">
          {batches.map((batch) => {
            const meta = KIND_META[batch.kind];
            const busy = busyId === batch.id;
            const batchHold = activeHold(batch);
            const stillWaiting = batch.secure && batch.daysLeft > 0;
            return (
              <li key={batch.id} className="flex items-start gap-3 rounded-lg border bg-card p-3">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent/50">{meta.icon}</span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {batch.label}
                    <span className="ml-2 text-xs font-normal text-muted-foreground">{meta.noun}</span>
                  </p>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    {batch.kind === 'CALENDAR_EVENT'
                      ? `${batch.eventCount} calendar date${batch.eventCount === 1 ? '' : 's'}`
                      : `${(batch.folderCount > 0 || batch.kind === 'CLIENT') ? `${batch.folderCount} folder${batch.folderCount === 1 ? '' : 's'} · ` : ''}${batch.docCount} document${batch.docCount === 1 ? '' : 's'}`}
                    {batch.context ? ` · ${batch.context}` : ''}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Deleted by {batch.deletedByName} · {new Date(batch.deletedAt).toLocaleDateString()}{' '}
                    {new Date(batch.deletedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </p>
                  {(batch.legalHold || batch.secure || batch.secureReason) && (
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {batch.secure && (
                        <Badge variant="outline" className="border-stone-300 bg-stone-100 text-[11px] text-stone-700">
                          Secure Bin
                        </Badge>
                      )}
                      {batch.legalHold && (
                        <Badge variant="outline" className="border-amber-300 bg-amber-50 text-[11px] text-amber-800">
                          <ShieldAlert className="mr-1 h-3 w-3" />
                          Legal hold — deletion blocked
                        </Badge>
                      )}
                      {batch.secureReason && (
                        <span className="text-xs text-muted-foreground">Reason: {batch.secureReason}</span>
                      )}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <Badge variant="outline" className={`text-[11px] ${daysLeftTone(batch.daysLeft)}`}>
                    {batch.legalHold ? 'Kept on hold' : `${batch.daysLeft} day${batch.daysLeft === 1 ? '' : 's'} left`}
                  </Badge>
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {!batch.secure && (
                      <Button variant="outline" size="sm" className="h-7 gap-1.5 px-2 text-xs" disabled={busy} onClick={() => onRestore(batch)}>
                        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                        Restore
                      </Button>
                    )}
                    {canPurge && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1.5 px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                        disabled={busy || batch.legalHold || stillWaiting}
                        title={
                          batch.legalHold
                            ? 'Legal hold blocks final deletion'
                            : stillWaiting
                              ? `The Secure Bin keeps this record for ${batch.daysLeft} more days`
                              : undefined
                        }
                        onClick={() => onPurge(batch)}
                      >
                        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                        Delete permanently
                      </Button>
                    )}
                    {canPurge && !batch.secure && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1.5 px-2 text-xs"
                        disabled={busy || batch.legalHold}
                        title={batch.legalHold ? 'Legal hold blocks final deletion' : undefined}
                        onClick={() => onSecure(batch)}
                      >
                        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldAlert className="h-3.5 w-3.5" />}
                        Move to Secure Bin ({secureRetentionDays} days)
                      </Button>
                    )}
                    {canHold && !batch.legalHold && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1.5 px-2 text-xs text-amber-800 hover:bg-amber-50"
                        disabled={busy}
                        onClick={() => onHold(batch)}
                      >
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Legal hold
                      </Button>
                    )}
                    {canHold && batchHold && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1.5 px-2 text-xs"
                        disabled={busy}
                        onClick={() => onLift(batch, batchHold.id)}
                      >
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Lift legal hold
                      </Button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
