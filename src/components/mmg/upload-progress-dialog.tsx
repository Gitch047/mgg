'use client';

// Upload progress dialog — Version 6.15.
// One row per dropped file, one honest status each: pending → uploading →
// done, or skipped (type/size — decided locally before the request) or error
// (the server's answer, quoted verbatim). The dialog cannot be dismissed
// while the batch is running — a half-uploaded drop must never look finished.
// Files are uploaded one at a time on purpose: the progress list stays true,
// and a big drop never hammers the server with parallel base64 payloads.
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { AlertTriangle, CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { humanBytes } from '@/lib/drive-upload';

export interface UploadRow {
  name: string;
  size: number;
  relativePath: string;
  status: 'pending' | 'uploading' | 'done' | 'skipped' | 'error';
  message?: string;
}

const STATUS_META: Record<UploadRow['status'], { icon: React.ReactNode; label: string; tone: string }> = {
  pending: { icon: <span className="block h-1.5 w-1.5 rounded-full bg-muted-foreground/40" />, label: 'Waiting', tone: 'text-muted-foreground' },
  uploading: { icon: <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />, label: 'Uploading', tone: 'text-foreground' },
  done: { icon: <CheckCircle2 className="h-3.5 w-3.5 text-green-600" />, label: 'Uploaded', tone: 'text-foreground' },
  skipped: { icon: <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />, label: 'Skipped', tone: 'text-amber-700' },
  error: { icon: <XCircle className="h-3.5 w-3.5 text-red-500" />, label: 'Failed', tone: 'text-red-700' },
};

export function UploadProgressDialog({ rows, done, onClose }: { rows: UploadRow[]; done: boolean; onClose: () => void }) {
  const uploaded = rows.filter((r) => r.status === 'done').length;
  const skipped = rows.filter((r) => r.status === 'skipped').length;
  const failed = rows.filter((r) => r.status === 'error').length;
  const foldersNote = rows.length === 0;

  return (
    <Dialog open onOpenChange={(o) => { if (!o && done) onClose(); }}>
      <DialogContent className="sm:max-w-md" onInteractOutside={(e) => { if (!done) e.preventDefault(); }} onEscapeKeyDown={(e) => { if (!done) e.preventDefault(); }}>
        <DialogHeader>
          <DialogTitle>{done ? 'Upload finished' : 'Uploading documents…'}</DialogTitle>
          <DialogDescription>
            {foldersNote
              ? 'The folder structure was recreated.'
              : `${uploaded} of ${rows.length} uploaded${skipped ? ` · ${skipped} skipped` : ''}${failed ? ` · ${failed} failed` : ''}`}
            {done && skipped === 0 && failed === 0 && rows.length > 0 && ' — everything is filed.'}
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-72 overflow-y-auto rounded-md border bg-accent/20 p-2 mmg-scroll">
          {foldersNote ? (
            <p className="px-2 py-4 text-center text-xs text-muted-foreground">Folders created — refresh to see them on the wall.</p>
          ) : (
            <ul className="space-y-1">
              {rows.map((row, i) => {
                const meta = STATUS_META[row.status];
                return (
                  <li key={`${row.relativePath}-${i}`} className="flex items-start gap-2 rounded px-1.5 py-1 text-xs">
                    <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">{meta.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className={cn('block truncate', meta.tone)}>{row.relativePath}</span>
                      {row.message && <span className="block truncate text-[11px] text-muted-foreground">{row.message}</span>}
                    </span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">{humanBytes(row.size)}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <Button onClick={onClose} disabled={!done} className="w-full">
          {done ? 'Done' : 'Uploading…'}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
