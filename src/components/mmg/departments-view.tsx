'use client';

// DEPARTMENTS — Version 6.43. One maintained directory for the whole firm.
// Dates, fee rules, users and drafts all point at these rows, so a rename
// follows history instead of leaving free-text labels behind. A department
// that is still referenced is archived (hidden from pickers) rather than
// deleted, which keeps every old record readable.
import { useCallback, useEffect, useState } from 'react';
import { Archive, Building2, Check, Loader2, Pencil, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { createDepartment, deleteDepartment, fetchDepartments, MmgApiError, patchDepartment } from '@/lib/mmg-api';
import type { DepartmentRow, LexUser } from '@/lib/mmg-types';

function countLine(row: DepartmentRow): string {
  const counts = row.counts;
  if (!counts) return 'No usage counts';
  const parts = [
    counts.users ? `${counts.users} user${counts.users === 1 ? '' : 's'}` : null,
    counts.calendarEvents ? `${counts.calendarEvents} date${counts.calendarEvents === 1 ? '' : 's'}` : null,
    counts.billingRules ? `${counts.billingRules} fee rule${counts.billingRules === 1 ? '' : 's'}` : null,
    counts.draftCharges ? `${counts.draftCharges} draft${counts.draftCharges === 1 ? '' : 's'}` : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : 'Not used yet';
}

export function DepartmentsView({ user }: { user: LexUser }) {
  const [rows, setRows] = useState<DepartmentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchDepartments(user.id);
      setRows(res.departments);
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not load the department directory.');
    } finally {
      setLoading(false);
    }
  }, [user.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const add = async () => {
    if (busy) return;
    const value = name.trim();
    if (!value) return toast.error('Type the department name.');
    setBusy(true);
    try {
      await createDepartment(user.id, value);
      toast.success('Department added');
      setName('');
      await load();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not add the department.');
    } finally {
      setBusy(false);
    }
  };

  const rename = async (row: DepartmentRow) => {
    if (busy) return;
    const value = editName.trim();
    if (!value) return toast.error('Department name cannot be empty.');
    if (value === row.name) {
      setEditingId(null);
      return;
    }
    setBusy(true);
    try {
      await patchDepartment(user.id, { id: row.id, name: value });
      toast.success('Department renamed');
      setEditingId(null);
      await load();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not rename the department.');
    } finally {
      setBusy(false);
    }
  };

  const setActive = async (row: DepartmentRow, active: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      await patchDepartment(user.id, { id: row.id, active });
      toast.success(active ? 'Department restored' : 'Department archived', {
        description: active ? 'It is available in the pickers again.' : 'Existing records keep the label; pickers hide it.',
      });
      await load();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not update the department.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (row: DepartmentRow) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await deleteDepartment(user.id, row.id);
      toast.success(res.archived ? 'Department archived' : 'Department removed', {
        description: res.message,
      });
      await load();
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'Could not remove the department.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
          <Building2 className="h-5 w-5 text-primary" />
          Departments
        </h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          The firm directory behind calendar dates, fee rules and billing drafts. Renaming follows history; archiving hides a department from new work without breaking old records.
        </p>
      </div>

      <div className="rounded-md border bg-card p-3">
        <Label htmlFor="department-name" className="text-xs">Add a department</Label>
        <div className="mt-1.5 flex gap-2">
          <Input
            id="department-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. Banking & Finance"
            maxLength={80}
            className="h-9"
            onKeyDown={(event) => {
              if (event.key === 'Enter') void add();
            }}
          />
          <Button className="h-9 gap-1.5" disabled={busy || !name.trim()} onClick={() => void add()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            Add
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-10 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      ) : rows.length === 0 ? (
        <p className="rounded-md border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
          No departments yet. Add the first one above.
        </p>
      ) : (
        <Card className="p-0">
          <CardContent className="divide-y p-0">
            {rows.map((row) => (
              <div key={row.id} className="space-y-1.5 px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  {editingId === row.id ? (
                    <div className="flex min-w-0 flex-1 gap-1.5">
                      <Input
                        value={editName}
                        onChange={(event) => setEditName(event.target.value)}
                        className="h-8 max-w-sm text-xs"
                        maxLength={80}
                        autoFocus
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') void rename(row);
                          if (event.key === 'Escape') setEditingId(null);
                        }}
                      />
                      <Button size="icon" className="h-8 w-8" disabled={busy} aria-label="Save department name" onClick={() => void rename(row)}>
                        <Check className="h-3.5 w-3.5" />
                      </Button>
                      <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Cancel rename" onClick={() => setEditingId(null)}>
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ) : (
                    <>
                      <span className="font-medium">{row.name}</span>
                      <Badge variant="outline" className={row.active ? 'border-emerald-400 bg-emerald-50 text-emerald-900' : 'text-muted-foreground'}>
                        {row.active ? 'Active' : 'Archived'}
                      </Badge>
                      <div className="ml-auto flex flex-wrap gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 gap-1 px-2 text-[11px]"
                          onClick={() => {
                            setEditingId(row.id);
                            setEditName(row.name);
                          }}
                        >
                          <Pencil className="h-3 w-3" /> Rename
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 gap-1 px-2 text-[11px]"
                          disabled={busy}
                          onClick={() => void setActive(row, !row.active)}
                        >
                          {row.active ? <Archive className="h-3 w-3" /> : <RotateCcw className="h-3 w-3" />}
                          {row.active ? 'Archive' : 'Restore'}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 gap-1 px-2 text-[11px] text-destructive"
                          disabled={busy}
                          onClick={() => void remove(row)}
                        >
                          <Trash2 className="h-3 w-3" /> Delete
                        </Button>
                      </div>
                    </>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground">{countLine(row)}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <p className="text-xs text-muted-foreground">
        A department still used by a person, date, fee rule or draft is archived instead of deleted. That is deliberate: historical records keep their label.
      </p>
    </div>
  );
}
