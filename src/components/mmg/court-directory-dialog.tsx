'use client';

// COURT DIRECTORY — the controlled list of virtual-hearing courts and the
// magistrate/judge URLs curated by management. Staff read it so the calendar
// can autofill a hearing link; only managers, owners and admins see this
// dialog's write controls. The wrappers re-check that gate on the server.
import { useCallback, useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { CheckCircle2, Landmark, Link2, Loader2, Plus, Search } from 'lucide-react';
import { toast } from 'sonner';
import {
  bulkSaveCourtLinks,
  checkCourtLink,
  createCourt,
  fetchCourtDirectory,
  MmgApiError,
  patchCourtLink,
  saveCourtLink,
} from '@/lib/mmg-api';
import type { BulkCourtLinkRow } from '@/lib/mmg-api';
import type { CourtDirectoryRow, LexUser } from '@/lib/mmg-types';
import { formatNairobiDate, nairobiDateKey } from '@/lib/nairobi-date';
import { canManageCourtDirectory } from '@/lib/acl';
import { HearingLinkPicker } from '@/components/mmg/hearing-link-picker';

function asCheckedAt(dateKey: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  return new Date(`${dateKey}T12:00:00.000Z`).toISOString();
}

export function CourtDirectoryDialog({
  user,
  open,
  onOpenChange,
}: {
  user: LexUser;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const [courts, setCourts] = useState<CourtDirectoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [courtName, setCourtName] = useState('');
  const [location, setLocation] = useState('');
  const [linkCourtId, setLinkCourtId] = useState('');
  const [officialName, setOfficialName] = useState('');
  const [platform, setPlatform] = useState('');
  const [url, setUrl] = useState('');
  const [checkedDate, setCheckedDate] = useState('');
  const [editingLinkId, setEditingLinkId] = useState<string | null>(null);
  const [bulkText, setBulkText] = useState('');
  const allowed = canManageCourtDirectory(user.role);

  const load = useCallback(async () => {
    try {
      const res = await fetchCourtDirectory(user.id);
      setCourts(res.courts);
      setLinkCourtId((current) => current || res.courts[0]?.id || '');
    } catch (err) {
      if (err instanceof MmgApiError) toast.error(err.errorText);
      else toast.error('Could not load the court directory.');
    } finally {
      setLoading(false);
    }
  }, [user.id]);

  useEffect(() => {
    if (!open || !allowed) return;
    // Intentional mount-fetch on open; the directory is small and read once.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [open, allowed, load]);

  const resetLinkForm = () => {
    setEditingLinkId(null);
    setOfficialName('');
    setPlatform('');
    setUrl('');
    setCheckedDate('');
  };

  const addCourt = async () => {
    if (!courtName.trim()) {
      toast.error('Give the court a name.');
      return;
    }
    setBusy(true);
    try {
      const res = await createCourt(user.id, { name: courtName.trim(), location: location.trim() || null });
      toast.success('Court added', { description: res.court.name });
      setCourtName('');
      setLocation('');
      setLinkCourtId(res.court.id);
      await load();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not add the court.');
    } finally {
      setBusy(false);
    }
  };

  const saveLink = async () => {
    if (!linkCourtId) {
      toast.error('Pick the court.');
      return;
    }
    if (!officialName.trim()) {
      toast.error('Give the magistrate or judge’s name.');
      return;
    }
    if (!url.trim()) {
      toast.error('Enter the hearing link.');
      return;
    }
    setBusy(true);
    try {
      if (editingLinkId) {
        await patchCourtLink(user.id, {
          id: editingLinkId,
          url: url.trim(),
          ...(checkedDate ? { lastCheckedAt: asCheckedAt(checkedDate) } : {}),
        });
        toast.success('Hearing link updated.');
      } else {
        await saveCourtLink(user.id, {
          courtId: linkCourtId,
          officialName: officialName.trim(),
          platform: platform.trim() || null,
          url: url.trim(),
          ...(checkedDate ? { lastCheckedAt: asCheckedAt(checkedDate) } : {}),
        });
        toast.success('Hearing link saved.');
      }
      resetLinkForm();
      await load();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not save the hearing link.');
    } finally {
      setBusy(false);
    }
  };

  const bulkAddLinks = async () => {
    const lines = bulkText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (lines.length === 0) {
      toast.error('Paste at least one hearing link.');
      return;
    }
    const rows: BulkCourtLinkRow[] = lines.map((line) => {
      const parts = (line.includes('\t') ? line.split('\t') : line.split('|')).map((part) => part.trim());
      const checked = parts[4] ? asCheckedAt(parts[4]) || parts[4] : null;
      return {
        courtName: parts[0] ?? '',
        officialName: parts[1] ?? '',
        ...(parts[2] ? { platform: parts[2] } : {}),
        url: parts[3] ?? '',
        ...(checked ? { lastCheckedAt: checked } : {}),
      };
    });
    setBusy(true);
    try {
      const res = await bulkSaveCourtLinks(user.id, rows);
      toast.success(`Added ${res.saved} hearing link${res.saved === 1 ? '' : 's'}.`);
      setBulkText('');
      await load();
    } catch (err) {
      // The server names the line and the problem, so the user can fix that
      // line and try again — the text stays put and the dialog stays open.
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not add the hearing links.');
    } finally {
      setBusy(false);
    }
  };

  const markChecked = async (linkId: string) => {
    setBusy(true);
    try {
      await checkCourtLink(user.id, linkId);
      toast.success('Link checked today.');
      await load();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not record the check.');
    } finally {
      setBusy(false);
    }
  };

  const editLink = (courtId: string, link: CourtDirectoryRow['links'][number]) => {
    setEditingLinkId(link.id);
    setLinkCourtId(courtId);
    setOfficialName(link.officialName);
    setPlatform(link.platform ?? '');
    setUrl(link.url);
    setCheckedDate(link.lastCheckedAt ? nairobiDateKey(link.lastCheckedAt) : '');
  };

  if (!allowed) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Court links</DialogTitle>
            <DialogDescription>Only a manager, owner or admin can curate hearing links.</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] sm:max-w-3xl" onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Landmark className="h-4 w-4 text-primary" />
            Court links
          </DialogTitle>
          <DialogDescription>
            Keep one hearing link for each magistrate or judge. Search by name or court to find one. The calendar fills the meeting link from here unless someone changes it on a date.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <p className="flex items-center justify-center gap-2 rounded-md border border-dashed px-4 py-10 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading courts…
          </p>
        ) : (
          <div className="max-h-[62vh] space-y-4 overflow-y-auto pr-1 mmg-scroll">
            <Card>
              <CardContent className="space-y-3 p-4">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                  <Plus className="h-3.5 w-3.5 text-primary" /> Add a court
                </h3>
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="court-name">Court name</Label>
                    <Input id="court-name" value={courtName} onChange={(e) => setCourtName(e.target.value)} placeholder="e.g. Milimani Law Courts" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="court-location">Location (optional)</Label>
                    <Input id="court-location" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Nairobi" />
                  </div>
                </div>
                <Button size="sm" disabled={busy} onClick={() => void addCourt()} className="gap-1.5">
                  <Plus className="h-3.5 w-3.5" /> Add court
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="space-y-2 p-4">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                  <Search className="h-3.5 w-3.5 text-primary" /> Find a saved link
                </h3>
                <p className="text-xs text-muted-foreground">
                  Type a magistrate or judge, or a court such as Milimani. Picking a row opens it for editing below.
                </p>
                <HearingLinkPicker
                  id="dir-find-link"
                  courts={courts}
                  selectedLinkId={editingLinkId}
                  emptyHint="No saved link? Add one below."
                  footerHint="Add or edit the saved link below."
                  onSelect={(selection) => {
                    if (!selection) {
                      resetLinkForm();
                      return;
                    }
                    editLink(selection.courtId, selection.link);
                  }}
                />
              </CardContent>
            </Card>

            <Card>
              <CardContent className="space-y-3 p-4">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                  <Link2 className="h-3.5 w-3.5 text-primary" />
                  {editingLinkId ? 'Update a hearing link' : 'Add a magistrate or judge hearing link'}
                </h3>
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="link-court">Court</Label>
                    <Select
                      value={linkCourtId}
                      onValueChange={(v) => {
                        setLinkCourtId(v);
                        setEditingLinkId(null);
                        setOfficialName('');
                        setUrl('');
                      }}
                    >
                      <SelectTrigger id="link-court" className="w-full">
                        <SelectValue placeholder={courts.length ? 'Pick a court' : 'Add a court first'} />
                      </SelectTrigger>
                      <SelectContent>
                        {courts.map((court) => (
                          <SelectItem key={court.id} value={court.id}>{court.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="link-official">Magistrate or judge</Label>
                    <Input
                      id="link-official"
                      value={officialName}
                      onChange={(e) => setOfficialName(e.target.value)}
                      placeholder="Full name"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="link-platform">Platform (optional)</Label>
                    <Input
                      id="link-platform"
                      value={platform}
                      onChange={(e) => setPlatform(e.target.value)}
                      placeholder="e.g. Teams, Zoom"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="link-url">Hearing link</Label>
                    <Input
                      id="link-url"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://…"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="link-checked">Last checked (optional)</Label>
                    <Input id="link-checked" type="date" value={checkedDate} onChange={(e) => setCheckedDate(e.target.value)} />
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={busy || courts.length === 0} onClick={() => void saveLink()} className="gap-1.5">
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
                    {editingLinkId ? 'Save changes' : 'Save hearing link'}
                  </Button>
                  {editingLinkId && (
                    <Button size="sm" variant="ghost" onClick={resetLinkForm}>Cancel edit</Button>
                  )}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="space-y-3 p-4">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold">
                  <Link2 className="h-3.5 w-3.5 text-primary" /> Bulk add links
                </h3>
                <p className="text-xs text-muted-foreground">
                  Paste one line per link. Use: court | magistrate or judge | platform | link | date checked. The date checked is optional.
                </p>
                <Textarea
                  id="bulk-links"
                  aria-label="Bulk add links"
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  rows={5}
                  placeholder="Milimani Law Courts | Hon. A. Mwangi | Zoom | https://zoom.us/j/123 | 2026-11-25"
                />
                <Button size="sm" disabled={busy || !bulkText.trim()} onClick={() => void bulkAddLinks()} className="gap-1.5">
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}
                  Add links
                </Button>
              </CardContent>
            </Card>

            <div className="space-y-2">
              {courts.length === 0 && (
                <p className="rounded-md border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">
                  No courts yet. Add one above, then save the hearing links for its officials.
                </p>
              )}
              {courts.map((court) => (
                <div key={court.id} className="rounded-lg border bg-card">
                  <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
                    <Landmark className="h-3.5 w-3.5 text-primary" />
                    <span className="text-sm font-medium">{court.name}</span>
                    {court.location && <span className="text-xs text-muted-foreground">— {court.location}</span>}
                    <Badge variant="outline" className="ml-auto text-[10px] font-normal">
                      {court.links.length} link{court.links.length === 1 ? '' : 's'}
                    </Badge>
                  </div>
                  {court.links.length === 0 ? (
                    <p className="px-3 py-2.5 text-xs text-muted-foreground">No hearing link saved for this court yet.</p>
                  ) : (
                    <ul className="divide-y">
                      {court.links.map((link) => (
                        <li key={link.id} className="flex flex-wrap items-start gap-2 px-3 py-2.5 text-xs">
                          <div className="min-w-0 flex-1">
                            <p className="font-medium">
                              {link.officialName}
                              {link.platform ? <span className="font-normal text-muted-foreground"> · {link.platform}</span> : null}
                            </p>
                            <a href={link.url} target="_blank" rel="noreferrer" className="block truncate text-primary hover:underline">
                              {link.url}
                            </a>
                            <p className="mt-0.5 text-muted-foreground">
                              Last checked: {link.lastCheckedAt ? formatNairobiDate(link.lastCheckedAt) : 'Never'}
                              {link.lastCheckedBy ? ` by ${link.lastCheckedBy}` : ''} · Updated by {link.updatedBy}
                            </p>
                          </div>
                          <div className="flex shrink-0 gap-1.5">
                            <Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" disabled={busy} onClick={() => editLink(court.id, link)}>
                              Edit link
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 gap-1 px-2 text-[11px]"
                              disabled={busy}
                              onClick={() => void markChecked(link.id)}
                            >
                              <CheckCircle2 className="h-3 w-3" /> Link checked today
                            </Button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
