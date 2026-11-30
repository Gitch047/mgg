'use client';

// LOG HOURS (staff door) — Version 6.19. Editors and commenters log the
// hours THEY worked for a client without ever seeing money: no rate, no
// fees, no totals — the server snapshots the client's current rate onto the
// entry and the answer is a bare receipt. Managers and owners don't need
// this dialog (their client menu opens the full billing sheet, which logs
// hours with the ledger in view).
import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Clock, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { logHours, MmgApiError } from '@/lib/mmg-api';

const todayIso = () => new Date().toISOString().slice(0, 10);

export function LogHoursDialog({
  userId,
  clientId,
  clientName,
  open,
  onOpenChange,
}: {
  userId: string;
  clientId: string;
  clientName: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [date, setDate] = useState(todayIso);
  const [hours, setHours] = useState('');
  const [description, setDescription] = useState('');

  const setOpen = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      setHours('');
      setDescription('');
      setDate(todayIso());
    }
  };

  const handleSubmit = async () => {
    // Stay-enabled button + in-handler guard: a disabled focused button
    // drops focus to <body> and the Radix layer dismisses the dialog
    // mid-request (worse on an error — the typed data would be lost).
    if (busy) return;
    const n = Number(hours);
    if (!date) {
      toast.error('Pick the day you worked.');
      return;
    }
    if (!Number.isFinite(n) || n <= 0) {
      toast.error('Hours must be a number, e.g. 1.5.');
      return;
    }
    setBusy(true);
    try {
      const res = await logHours(userId, clientId, { date, hours: n, description: description.trim() || undefined });
      const day = new Date(res.entry.date).toLocaleDateString('en-GB', { timeZone: 'Africa/Nairobi', day: 'numeric', month: 'short', year: 'numeric' });
      toast.success(`Logged ${res.entry.hours}h for ${clientName} on ${day}. The firm's managers see it on the client's billing ledger.`);
      setOpen(false);
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not log the hours.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        onClick={(e) => e.stopPropagation()}
        // A disabled button mid-request drops focus to <body>; without this
        // guard Radix reads that as focus leaving the dialog and closes it
        // while the request is still in flight. Escape/overlay closes still
        // work — they are pointer/escape driven.
        onFocusOutside={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-primary" />
            Log hours — {clientName}
          </DialogTitle>
          <DialogDescription>Record the time you worked for this client on one day.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3.5">
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5">
              <Label htmlFor="staff-hours-date">Day worked</Label>
              <Input id="staff-hours-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="staff-hours-value">Hours (e.g. 1.5)</Label>
              <Input id="staff-hours-value" type="number" min="0.25" step="0.25" inputMode="decimal" placeholder="1.5" value={hours} onChange={(e) => setHours(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="staff-hours-desc">What was done (optional)</Label>
            <Input
              id="staff-hours-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Reviewed the lease agreement"
              maxLength={300}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={() => void handleSubmit()} className="gap-2">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Clock className="h-4 w-4" />}
            Log hours
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
