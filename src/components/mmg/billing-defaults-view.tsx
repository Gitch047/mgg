'use client';

// Version 6.41 — controlled billing defaults (kept for history).
// Version 6.42 — these rows no longer price calendar drafts. The diary and the
// matter calculator now price from the matter's ARO rule set, so this screen is
// a historical record of the old department + event-type table. It is NOT a
// billing ledger and it never posts a charge.
import { useCallback, useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { AlertTriangle, Coins, Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import {
  createBillingRule,
  createBillingRuleSet,
  fetchBillingRules,
  MmgApiError,
  patchBillingRule,
  patchBillingRuleSet,
} from '@/lib/mmg-api';
import type { BillingRuleSetRow, LexUser } from '@/lib/mmg-types';

const DEFAULT_EVENT_TYPES = ['COURT_HEARING', 'MENTION', 'FILING', 'REGISTRY_VISIT', 'CLIENT_MEETING', 'IDD_EID', 'OTHER'];
const DEFAULT_EXPENSE_TYPES = ['COURT_FILING', 'LAND_REGISTRY', 'ADMINISTRATIVE', 'TRAVEL', 'OTHER'];

function errText(err: unknown, fallback: string): string {
  return err instanceof MmgApiError ? err.errorText : err instanceof Error ? err.message : fallback;
}

function amountText(value: number): string {
  return value.toLocaleString('en-KE');
}

export function BillingDefaultsView({ user }: { user: LexUser }) {
  const [sets, setSets] = useState<BillingRuleSetRow[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [eventTypes, setEventTypes] = useState<string[]>(DEFAULT_EVENT_TYPES);
  const [expenseTypes, setExpenseTypes] = useState<string[]>(DEFAULT_EXPENSE_TYPES);
  const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [setName, setSetName] = useState('');
  const [setVersion, setSetVersion] = useState('');
  const [setSource, setSetSource] = useState('');
  const [setActive, setSetActive] = useState(true);
  const [ruleSetId, setRuleSetId] = useState('');
  const [departmentId, setDepartmentId] = useState('none');
  const [eventType, setEventType] = useState('COURT_HEARING');
  const [expenseType, setExpenseType] = useState('COURT_FILING');
  const [defaultAmount, setDefaultAmount] = useState('0');
  const [citation, setCitation] = useState('');

  const load = useCallback(async () => {
    try {
      const rules = await fetchBillingRules(user.id);
      setSets(rules.ruleSets);
      setCanManage(rules.canManage);
      setEventTypes(rules.eventTypes?.length ? rules.eventTypes : DEFAULT_EVENT_TYPES);
      setExpenseTypes(rules.expenseTypes?.length ? rules.expenseTypes : DEFAULT_EXPENSE_TYPES);
      setDepartments(rules.departments ?? []);
      setRuleSetId((current) => current || rules.ruleSets.find((set) => set.active)?.id || rules.ruleSets[0]?.id || '');
    } catch (err) {
      toast.error(errText(err, 'Could not load billing defaults.'));
    } finally {
      setLoading(false);
    }
  }, [user.id]);

  useEffect(() => {
    // Intentional mount-fetch: this screen is small and reads once on open.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const addSet = async () => {
    setBusy(true);
    try {
      const res = await createBillingRuleSet(user.id, {
        name: setName.trim(),
        version: setVersion.trim(),
        source: setSource.trim() || undefined,
        active: setActive,
      });
      toast.success('Billing default set added.', { description: `${res.ruleSet.name} v${res.ruleSet.version}` });
      setSetName('');
      setSetVersion('');
      setSetSource('');
      setRuleSetId(res.ruleSet.id);
      await load();
    } catch (err) {
      toast.error(errText(err, 'Could not add the rule set.'));
    } finally {
      setBusy(false);
    }
  };

  const addRule = async () => {
    setBusy(true);
    try {
      await createBillingRule(user.id, {
        ruleSetId,
        departmentId: departmentId === 'none' ? null : departmentId,
        eventType,
        expenseType,
        defaultAmount: Number(defaultAmount) || 0,
        citation: citation.trim() || undefined,
      });
      toast.success('Billing default added.');
      setCitation('');
      await load();
    } catch (err) {
      toast.error(errText(err, 'Could not add the billing default.'));
    } finally {
      setBusy(false);
    }
  };

  const toggleSet = async (set: BillingRuleSetRow) => {
    setBusy(true);
    try {
      await patchBillingRuleSet(user.id, set.id, { active: !set.active });
      toast.success(set.active ? 'Rule set retired.' : 'Rule set is now the active default.');
      await load();
    } catch (err) {
      toast.error(errText(err, 'Could not change the rule set.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div>
        <h2 className="text-lg font-semibold tracking-tight">Billing defaults (retired)</h2>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Historical department + event-type figures. Since v6.42, new calendar drafts and calculator lines are priced
          from each matter&apos;s ARO rule set in Fee rules, not from this table.
        </p>
      </div>

      <p className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          These rows are kept so past citations are not lost. They do not price anything new. Change ARO figures in Fee
          rules instead.
        </span>
      </p>

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading billing defaults…</p>
      ) : (
        <>
          {canManage && (
            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardContent className="space-y-3 p-4">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold"><Plus className="h-3.5 w-3.5 text-primary" /> New rule set</h3>
                  <div className="space-y-1.5">
                    <Label htmlFor="bd-set-name">Name</Label>
                    <Input id="bd-set-name" value={setName} onChange={(e) => setSetName(e.target.value)} placeholder="e.g. MGG 2026 fee defaults" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="bd-set-version">Version</Label>
                    <Input id="bd-set-version" value={setVersion} onChange={(e) => setSetVersion(e.target.value)} placeholder="2026-12-01" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="bd-set-source">Source</Label>
                    <Input id="bd-set-source" value={setSource} onChange={(e) => setSetSource(e.target.value)} placeholder="Primary instrument and citation" />
                  </div>
                  <label className="flex items-center gap-2 text-xs">
                    <input type="checkbox" checked={setActive} onChange={(e) => setSetActive(e.target.checked)} />
                    Make this the active default set
                  </label>
                  <Button size="sm" disabled={busy || !setName.trim() || !setVersion.trim()} onClick={() => void addSet()}>Add rule set</Button>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="space-y-3 p-4">
                  <h3 className="flex items-center gap-1.5 text-sm font-semibold"><Coins className="h-3.5 w-3.5 text-primary" /> New default</h3>
                  <div className="space-y-1.5">
                    <Label htmlFor="bd-rule-set">Rule set</Label>
                    <Select value={ruleSetId} onValueChange={setRuleSetId}>
                      <SelectTrigger id="bd-rule-set"><SelectValue placeholder="Pick a rule set" /></SelectTrigger>
                      <SelectContent>
                        {sets.map((set) => <SelectItem key={set.id} value={set.id}>{set.name} v{set.version}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="bd-department">Department</Label>
                      <Select value={departmentId} onValueChange={setDepartmentId}>
                        <SelectTrigger id="bd-department"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">All departments</SelectItem>
                          {departments.map((department) => <SelectItem key={department.id} value={department.id}>{department.name}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="bd-event-type">Event type</Label>
                      <Select value={eventType} onValueChange={setEventType}>
                        <SelectTrigger id="bd-event-type"><SelectValue /></SelectTrigger>
                        <SelectContent>{eventTypes.map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="bd-expense-type">Expense type</Label>
                      <Select value={expenseType} onValueChange={setExpenseType}>
                        <SelectTrigger id="bd-expense-type"><SelectValue /></SelectTrigger>
                        <SelectContent>{expenseTypes.map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="bd-amount">Default amount (KES)</Label>
                      <Input id="bd-amount" inputMode="decimal" value={defaultAmount} onChange={(e) => setDefaultAmount(e.target.value)} />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="bd-citation">Citation</Label>
                    <Textarea id="bd-citation" rows={2} value={citation} onChange={(e) => setCitation(e.target.value)} placeholder="Schedule and paragraph, or leave blank until verified" />
                  </div>
                  <Button size="sm" disabled={busy || !ruleSetId} onClick={() => void addRule()}>Add default</Button>
                </CardContent>
              </Card>
            </div>
          )}

          <div className="space-y-4">
            {sets.length === 0 && <p className="rounded-md border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">No billing default sets yet.</p>}
            {sets.map((set) => (
              <Card key={set.id}>
                <CardContent className="space-y-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                        {set.name} <span className="font-mono text-xs text-muted-foreground">v{set.version}</span>
                        {set.active ? <Badge className="border-emerald-600 bg-emerald-50 text-emerald-800">Active</Badge> : <Badge variant="outline">Retired</Badge>}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        Source: {set.source || 'not recorded'} · Approved by {set.approvedBy} · Last checked {set.lastCheckedAt ? new Date(set.lastCheckedAt).toLocaleDateString() : 'never'}
                      </p>
                      {set.notes && <p className="mt-1 text-xs text-muted-foreground">{set.notes}</p>}
                    </div>
                    {canManage && <Button size="sm" variant="outline" disabled={busy} onClick={() => void toggleSet(set)}>{set.active ? 'Retire set' : 'Make active'}</Button>}
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[680px] text-left text-xs">
                      <thead className="text-muted-foreground">
                        <tr><th className="py-1 pr-3">Department</th><th className="py-1 pr-3">Event type</th><th className="py-1 pr-3">Expense</th><th className="py-1 pr-3">Amount</th><th className="py-1 pr-3">Citation</th><th className="py-1">State</th></tr>
                      </thead>
                      <tbody>
                        {set.rules.map((rule) => (
                          <tr key={rule.id} className="border-t">
                            <td className="py-1.5 pr-3">{rule.department?.name ?? 'All departments'}</td>
                            <td className="py-1.5 pr-3">{rule.eventType}</td>
                            <td className="py-1.5 pr-3">{rule.expenseType}</td>
                            <td className="py-1.5 pr-3 font-medium">KES {amountText(rule.defaultAmount)}</td>
                            <td className="py-1.5 pr-3 text-muted-foreground">{rule.citation ?? '—'}</td>
                            <td className="py-1.5">
                              {canManage ? (
                                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void (async () => {
                                  setBusy(true);
                                  try {
                                    await patchBillingRule(user.id, rule.id, { active: !rule.active });
                                    await load();
                                  } catch (err) {
                                    toast.error(errText(err, 'Could not change the default.'));
                                  } finally {
                                    setBusy(false);
                                  }
                                })()}>
                                  {rule.active ? 'Active — retire' : 'Retired — activate'}
                                </Button>
                              ) : rule.active ? 'Active' : 'Retired'}
                            </td>
                          </tr>
                        ))}
                        {set.rules.length === 0 && <tr><td colSpan={6} className="py-3 text-muted-foreground">No defaults in this set yet.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
