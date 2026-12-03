// GET /api/billing/proposal?clientId=... — Version 6.43, the Proposal/Forecast
// Sheet. Every pending draft is shown with its derived stage, so a reader can
// tell a scheduled forecast from work already incurred. The document is NOT an
// invoice: nothing on it has been posted to the client ledger yet.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canSeeBilling } from '@/lib/acl';
import { billingMatterWhere, billingScopeForUser, canSeeClientBilling } from '@/lib/billing-access';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { chargeStage, stageLabel, type ChargeStage } from '@/lib/billing-stage';
import { buildSimplePdf, type PdfLine } from '@/lib/pdf';

function kes(value: number): string {
  return `KES ${Math.round(value * 100) / 100}`;
}

function day(date: Date | string): string {
  return new Date(date).toLocaleDateString('en-GB', {
    timeZone: 'Africa/Nairobi',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function plainLabel(value: string): string {
  return value.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function clip(value: string, length: number): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean.length <= length ? clean : clean.slice(0, length);
}

const STAGE_ORDER: ChargeStage[] = [
  'AWAITING_CONFIRMATION',
  'READY_TO_APPROVE',
  'OVERDUE_FORECAST',
  'FORECAST',
  'MANUAL_PROPOSAL',
];

export async function GET(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  if (!canSeeBilling(user.role)) {
    return NextResponse.json(
      { error: `Billing is for managers and above. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const url = new URL(request.url);
  const clientId = url.searchParams.get('clientId');
  if (!clientId) return NextResponse.json({ error: 'Choose the client for this proposal sheet.' }, { status: 400 });

  const client = await db.client.findFirst({
    where: { id: clientId, deletedAt: null },
    select: { id: true, name: true, hourlyRate: true },
  });
  if (!client) return NextResponse.json({ error: 'Client not found.' }, { status: 404 });
  const scope = await billingScopeForUser(user);
  if (!canSeeClientBilling(scope, clientId)) {
    return NextResponse.json({ error: 'This client is outside your billing scope.' }, { status: 403 });
  }

  const recordWhere = billingMatterWhere(scope);
  const [drafts, deposits] = await Promise.all([
    db.draftCharge.findMany({
      where: { clientId, status: 'PENDING', ...recordWhere },
      orderBy: [{ createdAt: 'asc' }],
      include: {
        matter: { select: { id: true, reference: true, name: true } },
        calendarEvent: {
          select: { id: true, title: true, date: true, status: true, completionConfirmedAt: true, completionProposedAt: true },
        },
        costLine: { select: { id: true, label: true, citation: true } },
      },
    }),
    db.clientDeposit.findMany({
      where: { clientId, ...recordWhere },
      select: { amount: true, applications: { where: { reversedAt: null }, select: { amount: true } } },
    }),
  ]);

  const depositAvailable = deposits.reduce(
    (sum, deposit) => sum + deposit.amount - deposit.applications.reduce((inner, application) => inner + application.amount, 0),
    0
  );

  const grouped = new Map<ChargeStage, typeof drafts>();
  for (const draft of drafts) {
    const stage = chargeStage(draft);
    const rows = grouped.get(stage) ?? [];
    rows.push(draft);
    grouped.set(stage, rows);
  }

  const lines: PdfLine[] = [
    { text: 'MGG LLP', size: 18, bold: true, gap: 2 },
    { text: 'Proposal / Forecast Sheet', size: 14, bold: true, gap: 3 },
    { text: 'DRAFT — NOT AN INVOICE', size: 11, bold: true, gap: 10 },
    { text: `Client: ${client.name}`, size: 10, bold: true },
    { text: `Prepared: ${day(new Date())} by ${user.name}` },
    { text: `Deposit on account (not automatically applied): ${kes(depositAvailable)}`, gap: 12 },
  ];

  if (drafts.length === 0) {
    lines.push({ text: 'No pending proposals for this client.', size: 10, gap: 10 });
  }

  for (const stage of STAGE_ORDER) {
    const rows = grouped.get(stage);
    if (!rows || rows.length === 0) continue;
    const total = rows.reduce((sum, row) => sum + row.amount, 0);
    lines.push(
      { text: stageLabel(stage), size: 11, bold: true, gap: 2 },
      { text: 'DATE        DESCRIPTION                              MATTER                 AMOUNT', size: 9, bold: true, gap: 2 },
      { text: '----------------------------------------------------------------------------------------', size: 9, gap: 2 }
    );
    for (const row of rows) {
      const title = row.costLine?.label ?? row.calendarEvent?.title ?? row.note ?? plainLabel(row.expenseType);
      const matter = row.matter?.reference ?? '—';
      const date = row.calendarEvent?.date ?? row.createdAt;
      lines.push({
        text: `${day(date).padEnd(11)} ${clip(title, 38).padEnd(40)} ${clip(matter, 20).padEnd(21)} ${kes(row.amount)}`,
        size: 9,
        gap: 2,
      });
    }
    lines.push({ text: `Subtotal — ${stageLabel(stage)}: ${kes(total)}`, size: 10, bold: true, gap: 10 });
  }

  const notBillable = drafts.filter((draft) => chargeStage(draft) === 'NOT_BILLABLE');
  if (notBillable.length > 0) {
    lines.push({ text: `${notBillable.length} draft(s) are not billable and are excluded from the forecast.`, size: 8, gap: 4 });
  }

  lines.push(
    { text: '----------------------------------------------------------------------------------------', size: 9, gap: 2 },
    { text: 'This sheet is a planning document. Figures become billable only when the work is', size: 8, gap: 1 },
    { text: 'confirmed complete, the draft is approved, and the charge is posted to the ledger.', size: 8, gap: 1 },
    { text: 'System-generated by MGG Drive.', size: 8 }
  );

  const pdf = buildSimplePdf(lines);
  const safeName = client.name.replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, '-');
  return new NextResponse(Buffer.from(pdf), {
    status: 200,
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="MGG-proposal-${safeName}.pdf"`,
      'cache-control': 'no-store',
    },
  });
}
