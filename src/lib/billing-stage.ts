// Version 6.43 — ONE derived lifecycle for every charge. A stage is never
// stored: it is read from the calendar event, the completion confirmation and
// the draft decision, so Billing, the calendar and the PDF documents can never
// disagree about whether money is forecast, incurred or posted.
import { nairobiDateKey } from '@/lib/nairobi-date';

export type ChargeStage =
  | 'FORECAST'
  | 'OVERDUE_FORECAST'
  | 'AWAITING_CONFIRMATION'
  | 'READY_TO_APPROVE'
  | 'POSTED'
  | 'NOT_BILLABLE'
  | 'MANUAL_PROPOSAL';

export interface StageDraft {
  status: string | null;
  source: string;
  createdAt?: string | Date | null;
  calendarEvent?: {
    date: string | Date;
    status?: string | null;
    completionProposedAt?: string | Date | null;
    completionConfirmedAt?: string | Date | null;
  } | null;
}

export function chargeStage(draft: StageDraft, todayKey = nairobiDateKey()): ChargeStage {
  if (draft.status === 'APPROVED') return 'POSTED';
  if (draft.status === 'REJECTED') return 'NOT_BILLABLE';
  if (!draft.calendarEvent) return 'MANUAL_PROPOSAL';

  const event = draft.calendarEvent;
  if (event.status === 'MISSED') return 'NOT_BILLABLE';
  if (event.status === 'COMPLETED') {
    return event.completionConfirmedAt ? 'READY_TO_APPROVE' : 'AWAITING_CONFIRMATION';
  }
  const eventKey = nairobiDateKey(new Date(event.date));
  return eventKey < todayKey ? 'OVERDUE_FORECAST' : 'FORECAST';
}

export function stageLabel(stage: ChargeStage): string {
  switch (stage) {
    case 'FORECAST':
      return 'Forecast — Scheduled';
    case 'OVERDUE_FORECAST':
      return 'Overdue Forecast';
    case 'AWAITING_CONFIRMATION':
      return 'Incurred — Awaiting Confirmation';
    case 'READY_TO_APPROVE':
      return 'Incurred — Ready to Approve';
    case 'POSTED':
      return 'Posted';
    case 'NOT_BILLABLE':
      return 'Not Billable';
    case 'MANUAL_PROPOSAL':
      return 'Manual Proposal';
  }
}

export function stageTone(stage: ChargeStage): string {
  switch (stage) {
    case 'FORECAST':
      return 'border-sky-300 bg-sky-50 text-sky-900';
    case 'OVERDUE_FORECAST':
      return 'border-amber-400 bg-amber-50 text-amber-900';
    case 'AWAITING_CONFIRMATION':
      return 'border-amber-400 bg-amber-50 text-amber-900';
    case 'READY_TO_APPROVE':
      return 'border-emerald-400 bg-emerald-50 text-emerald-900';
    case 'POSTED':
      return 'border-slate-400 bg-slate-100 text-slate-800';
    case 'NOT_BILLABLE':
      return 'border-rose-300 bg-rose-50 text-rose-900';
    case 'MANUAL_PROPOSAL':
      return 'border-violet-300 bg-violet-50 text-violet-900';
  }
}

export function isApprovableStage(stage: ChargeStage): boolean {
  return stage === 'READY_TO_APPROVE' || stage === 'MANUAL_PROPOSAL';
}
