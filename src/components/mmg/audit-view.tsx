'use client';

// AUDIT view — every action, recorded. Fetches /api/audit?limit=100 (newest first).
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { History, Loader2, RefreshCw } from 'lucide-react';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { fetchAudit, MmgApiError } from '@/lib/mmg-api';
import { ActionBadge } from '@/components/mmg/action-badge';
import { RoleBadge } from '@/components/mmg/role-badge';
import type { AuditRow, LexUser } from '@/lib/mmg-types';

export function AuditView({ user }: { user: LexUser }) {
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetchAudit(user.id, 100);
      setRows(res.audit);
    } catch (err) {
      if (err instanceof MmgApiError) {
        toast.error(err.errorText);
      } else {
        toast.error('Failed to load the audit log.');
      }
    } finally {
      setRefreshing(false);
    }
  }, [user.id]);

  useEffect(() => {
    // Intentional mount-fetch — same post-hydration convention as
    // editor-view's pageSetup load.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
            <History className="h-5 w-5 text-primary" />
            Audit Log
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">Every action in MGG Drive is recorded here.</p>
        </div>
        <Button variant="outline" size="sm" className="gap-2" onClick={() => void load()} disabled={refreshing}>
          {refreshing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          Refresh
        </Button>
      </div>

      <Card className="p-0 overflow-hidden">
        <CardContent className="p-0">
          {rows === null ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center gap-2 p-12 text-center">
              <History className="h-10 w-10 text-muted-foreground/50" />
              <p className="text-sm font-medium">Nothing recorded yet</p>
              <p className="text-xs text-muted-foreground">Open, edit or create a document and it will appear here.</p>
            </div>
          ) : (
            <ScrollArea className="h-[62vh] mmg-scroll">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-card/95 backdrop-blur text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr className="border-b">
                    <th scope="col" className="px-4 py-2.5 font-medium">When</th>
                    <th scope="col" className="px-4 py-2.5 font-medium">Actor</th>
                    <th scope="col" className="px-4 py-2.5 font-medium">Action</th>
                    <th scope="col" className="px-4 py-2.5 font-medium">Target</th>
                    <th scope="col" className="px-4 py-2.5 font-medium">Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} className="border-b last:border-0 align-top transition-colors hover:bg-accent/40">
                      <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted-foreground">
                        {format(new Date(row.createdAt), 'd MMM, HH:mm')}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex flex-col gap-0.5">
                          <span className="font-medium leading-tight">{row.actorName}</span>
                          <RoleBadge role={row.actorRole} className="w-fit" />
                        </div>
                      </td>
                      <td className="px-4 py-2.5">
                        <ActionBadge action={row.action} />
                      </td>
                      <td className="max-w-[220px] px-4 py-2.5">
                        <span className="line-clamp-2 font-medium">{row.targetTitle}</span>
                      </td>
                      <td className="max-w-[260px] px-4 py-2.5 text-xs text-muted-foreground">
                        <span className="line-clamp-2">{row.detail ?? '—'}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollArea>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
