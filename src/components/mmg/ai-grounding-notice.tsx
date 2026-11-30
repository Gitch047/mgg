'use client';

// v6.37 — the visible result of the deterministic citation post-check. It sits
// directly above a structured AI result so an advocate cannot read a proposal
// list without also seeing which rows are actually grounded in the file set.

import { CircleAlert, ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { AiGroundingReport } from '@/lib/mmg-api';

const TONE: Record<AiGroundingReport['status'], { wrap: string; icon: typeof ShieldCheck; label: string }> = {
  grounded: {
    wrap: 'border-emerald-200 bg-emerald-50 text-emerald-900',
    icon: ShieldCheck,
    label: 'Grounding check passed',
  },
  review: {
    wrap: 'border-amber-200 bg-amber-50 text-amber-900',
    icon: CircleAlert,
    label: 'Grounding check — review needed',
  },
  unsupported: {
    wrap: 'border-red-200 bg-red-50 text-red-900',
    icon: CircleAlert,
    label: 'Grounding check — unsupported rows',
  },
  'not-applicable': {
    wrap: 'border bg-muted/40 text-muted-foreground',
    icon: ShieldCheck,
    label: 'Grounding check not applicable',
  },
};

export function AiGroundingNotice({ report }: { report?: AiGroundingReport }) {
  if (!report || report.status === 'not-applicable') return null;
  const tone = TONE[report.status];
  const Icon = tone.icon;

  return (
    <div className={`rounded-lg border px-3 py-2 text-[11px] leading-snug ${tone.wrap}`} role="status">
      <div className="flex flex-wrap items-center gap-1.5">
        <Icon className="h-3.5 w-3.5 shrink-0" />
        <span className="font-semibold">{tone.label}</span>
        <Badge variant="outline" className="border-current/30 bg-transparent text-[10px]">
          {report.grounded}/{report.checked} grounded
        </Badge>
        {report.needsReview > 0 && (
          <Badge variant="secondary" className="bg-amber-100 text-amber-900 text-[10px]">
            {report.needsReview} quote check{report.needsReview === 1 ? '' : 's'} failed
          </Badge>
        )}
        {report.unsupported > 0 && (
          <Badge variant="destructive" className="text-[10px]">
            {report.unsupported} no verified passage
          </Badge>
        )}
      </div>
      <ul className="mt-1 space-y-0.5 pl-5 list-disc">
        {report.warnings.map((warning) => (
          <li key={warning}>{warning}</li>
        ))}
      </ul>
    </div>
  );
}
