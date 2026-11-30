'use client';

// Version 6.41 — yearly Idd/Eid confirmation.
// Dates are entered by hand from a Gazette notice or moon-sighting report.
// No calculation, no scraping, and no silent trust in last year's date.
import { useCallback, useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { AlertTriangle, CalendarCheck, Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { createHolidayConfirmation, fetchHolidayConfirmations, MmgApiError, patchHolidayConfirmation } from '@/lib/mmg-api';
import type { HolidayConfirmationRow, LexUser } from '@/lib/mmg-types';

function errText(err: unknown, fallback: string): string {
  return err instanceof MmgApiError ? err.errorText : err instanceof Error ? err.message : fallback;
}

function isoDate(value: string): string {
  return value.slice(0, 10);
}

export function HolidayConfirmationView({ user }: { user: LexUser }) {
  const [rows, setRows] = useState<HolidayConfirmationRow[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [currentYear, setCurrentYear] = useState(new Date().getFullYear());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [confirmedAt, setConfirmedAt] = useState('');
  const [source, setSource] = useState('GAZETTE');
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetchHolidayConfirmations(user.id);
      setRows(res.confirmations);
      setCanManage(res.canManage);
      setCurrentYear(res.currentYear);
    } catch (err) {
      toast.error(errText(err, 'Could not load the yearly date confirmations.'));
    } finally {
      setLoading(false);
    }
  }, [user.id]);

  useEffect(() => {
    // Intentional mount-fetch: small reference screen, read once on open.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const save = async () => {
    setBusy(true);
    try {
      const existing = rows.find((row) => row.year === Number(year));
      if (existing) {
        await patchHolidayConfirmation(user.id, existing.year, {
          confirmedAt,
          source,
          note: note.trim() || undefined,
        });
        toast.success(`${existing.year} date updated.`);
      } else {
        await createHolidayConfirmation(user.id, {
          year: Number(year),
          confirmedAt,
          source,
          note: note.trim() || undefined,
        });
        toast.success(`${year} date confirmed.`);
      }
      setNote('');
      await load();
    } catch (err) {
      toast.error(errText(err, 'Could not save the confirmation.'));
    } finally {
      setBusy(false);
    }
  };

  const currentRow = rows.find((row) => row.year === currentYear);
  const sorted = [...rows].sort((a, b) => b.year - a.year);

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">Idd / Eid yearly check</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          One date each year, confirmed by hand from the Gazette or a moon-sighting report. Prep dates warn until the year is checked.
        </p>
      </div>

      {!currentRow && (
        <p className="flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>Needs yearly check — {currentYear} has no confirmed Idd / Eid date yet.</span>
        </p>
      )}

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading confirmations…</p>
      ) : (
        <>
          {canManage && (
            <Card>
              <CardContent className="space-y-3 p-4">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold"><Plus className="h-3.5 w-3.5 text-primary" /> Confirm a year</h3>
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="hc-year">Year</Label>
                    <Input id="hc-year" inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value)} placeholder="2027" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="hc-date">Confirmed date</Label>
                    <Input id="hc-date" type="date" value={confirmedAt} onChange={(e) => setConfirmedAt(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="hc-source">Source</Label>
                    <Select value={source} onValueChange={setSource}>
                      <SelectTrigger id="hc-source"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="GAZETTE">Gazette</SelectItem>
                        <SelectItem value="MOON_SIGHTING">Moon sighting</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="hc-note">Note (optional)</Label>
                  <Textarea id="hc-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Which notice or report was used" />
                </div>
                <Button size="sm" disabled={busy || !year.trim() || !confirmedAt} onClick={() => void save()}>
                  {rows.some((row) => row.year === Number(year)) ? 'Update confirmation' : 'Confirm this year'}
                </Button>
              </CardContent>
            </Card>
          )}

          <div className="space-y-3">
            {sorted.length === 0 && <p className="rounded-md border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">No year has been confirmed yet.</p>}
            {sorted.map((row) => (
              <Card key={row.id}>
                <CardContent className="flex flex-wrap items-start justify-between gap-3 p-4">
                  <div>
                    <p className="flex items-center gap-2 text-sm font-semibold">
                      <CalendarCheck className="h-4 w-4 text-primary" /> {row.year}
                      {row.year === currentYear ? <Badge className="border-emerald-600 bg-emerald-50 text-emerald-800">Confirmed</Badge> : null}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {isoDate(row.confirmedAt)} · {row.source === 'GAZETTE' ? 'Gazette' : 'Moon sighting'} · Checked by {row.checkedBy} on {new Date(row.checkedAt).toLocaleDateString()}
                    </p>
                    {row.note && <p className="mt-1 text-xs text-muted-foreground">{row.note}</p>}
                  </div>
                  {canManage && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setYear(String(row.year));
                        setConfirmedAt(isoDate(row.confirmedAt));
                        setSource(row.source);
                        setNote(row.note ?? '');
                      }}
                    >
                      Edit
                    </Button>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
