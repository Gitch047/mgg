// GET /api/billing/statement?clientId=...&from=YYYY-MM-DD&to=YYYY-MM-DD
//
// Version 6.43 — posted-ledger statement. It lists charges and hours that have
// actually been posted to the client ledger in the period, plus deposits
// received and credits applied. Pending drafts and forecasts are excluded on
// purpose: a statement is an account record, not a proposal.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canSeeBilling } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { billingMatterWhere, billingScopeForUser, canSeeClientBilling } from '@/lib/billing-access';
import { nairobiDateKey, parseNairobiDateKey } from '@/lib/nairobi-date';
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
  if (!clientId) return NextResponse.json({ error: 'Choose the client for this statement.' }, { status: 400 });

  const client = await db.client.findUnique({
    where: { id: clientId },
    select: { id: true, name: true, hourlyRate: true, deletedAt: true },
  });
  if (!client || client.deletedAt) return NextResponse.json({ error: 'Client not found.' }, { status: 404 });
  const scope = await billingScopeForUser(user);
  if (!canSeeClientBilling(scope, clientId)) {
    return NextResponse.json({ error: 'This client is outside your billing scope.' }, { status: 403 });
  }

  const todayKey = nairobiDateKey();
  const rawFrom = url.searchParams.get('from');
  const rawTo = url.searchParams.get('to');
  const fromKey = rawFrom ? parseNairobiDateKey(rawFrom) : `${todayKey.slice(0, 4)}-01-01`;
  const toKey = rawTo ? parseNairobiDateKey(rawTo) : todayKey;
  if (!fromKey || !toKey) {
    return NextResponse.json({ error: 'Use dates like 2026-01-31.' }, { status: 400 });
  }
  if (fromKey > toKey) return NextResponse.json({ error: 'The statement period is backwards.' }, { status: 400 });

  const from = new Date(`${fromKey}T00:00:00.000Z`);
  const to = new Date(`${toKey}T23:59:59.999Z`);
  const recordWhere = billingMatterWhere(scope);
  const [expenses, entries, deposits, allExpenses, allDeposits] = await Promise.all([
    db.clientExpense.findMany({
      where: { clientId, date: { gte: from, lte: to }, ...recordWhere },
      orderBy: { date: 'asc' },
      include: {
        depositApplications: { where: { reversedAt: null }, select: { amount: true } },
        invoice: { select: { number: true } },
      },
    }),
    db.timeEntry.findMany({
      where: { clientId, date: { gte: from, lte: to } },
      orderBy: { date: 'asc' },
    }),
    db.clientDeposit.findMany({
      where: { clientId, receivedAt: { gte: from, lte: to }, ...recordWhere },
      orderBy: { receivedAt: 'asc' },
    }),
    // Whole-ledger balances are shown so the statement is a true account view,
    // not just a period slice with no context.
    db.clientExpense.findMany({
      where: { clientId, ...recordWhere },
      select: {
        amount: true,
        depositApplications: { where: { reversedAt: null }, select: { amount: true } },
      },
    }),
    db.clientDeposit.findMany({
      where: { clientId, ...recordWhere },
      select: {
        amount: true,
        applications: { where: { reversedAt: null }, select: { amount: true } },
      },
    }),
  ]);

  type Row = { date: Date; description: string; category: string; debit: number; credit: number };
  const rows: Row[] = [
    ...entries.map((entry) => ({
      date: entry.date,
      description: entry.description?.trim() || `${entry.hours} hour(s) logged by ${entry.loggedBy}`,
      category: 'Professional fees',
      debit: Math.round(entry.hours * (entry.rateAtEntry ?? client.hourlyRate ?? 0) * 100) / 100,
      credit: 0,
    })),
    ...expenses.map((expense) => {
      const applied = expense.depositApplications.reduce((sum, application) => sum + application.amount, 0);
      return {
        date: expense.date,
        description: `${expense.description?.trim() || plainLabel(expense.type)}${expense.invoice ? ` [${expense.invoice.number}]` : ''}${applied > 0 ? ` (deposit applied ${kes(applied)})` : ''}`,
        category: plainLabel(expense.type),
        debit: expense.amount,
        credit: 0,
      };
    }),
    ...deposits.map((deposit) => ({
      date: deposit.receivedAt,
      description:
        deposit.amount < 0
          ? `Refund${deposit.reference ? ` ref ${deposit.reference}` : ''}${deposit.notes ? ` — ${deposit.notes}` : ''}`
          : `Payment/Deposit received${deposit.method ? ` (${deposit.method})` : ''}${deposit.reference ? ` ref ${deposit.reference}` : ''}`,
      category: deposit.amount < 0 ? 'Refund' : 'Deposit received',
      debit: 0,
      credit: Math.abs(deposit.amount),
    })),
  ].sort((left, right) => left.date.getTime() - right.date.getTime());

  const hours = entries.reduce((sum, entry) => sum + entry.hours, 0);
  const fees = entries.reduce((sum, entry) => sum + entry.hours * (entry.rateAtEntry ?? client.hourlyRate ?? 0), 0);
  const costs = expenses.reduce((sum, expense) => sum + expense.amount, 0);
  const periodDeposits = Math.round(deposits.reduce((sum, deposit) => sum + deposit.amount, 0) * 100) / 100;

  const allEntries = await db.timeEntry.findMany({ where: { clientId }, select: { hours: true, rateAtEntry: true } });
  const ledgerFees = allEntries.reduce((sum, entry) => sum + entry.hours * (entry.rateAtEntry ?? client.hourlyRate ?? 0), 0);
  const ledgerCosts = allExpenses.reduce((sum, expense) => sum + expense.amount, 0);
  // Applied money that reduces THIS manager's visible charges is the money
  // applied to those charges. Deposit balance stays true across every live
  // application, because a client-level deposit is client money.
  const ledgerApplied = allExpenses.reduce(
    (sum, expense) =>
      sum + expense.depositApplications.reduce((inner, application) => inner + application.amount, 0),
    0
  );
  const ledgerApplications = allDeposits.reduce(
    (sum, deposit) => sum + deposit.applications.reduce((inner, application) => inner + application.amount, 0),
    0
  );
  const ledgerDepositReceived = allDeposits.reduce((sum, deposit) => sum + deposit.amount, 0);
  const ledgerDepositAvailable = ledgerDepositReceived - ledgerApplications;
  const amountDue = Math.round((ledgerFees + ledgerCosts - ledgerApplied) * 100) / 100;

  const statementRef = `MGG-${toKey.replace(/-/g, '')}-${client.id.slice(-6).toUpperCase()}`;

  const lines: PdfLine[] = [
    { text: 'MGG LLP', size: 18, bold: true, gap: 2 },
    { text: 'Client Statement Of Account', size: 13, bold: true, gap: 10 },
    { text: `Statement ref: ${statementRef}`, size: 10, bold: true },
    { text: `Client: ${client.name}`, size: 10, bold: true },
    { text: `Period: ${day(from)} to ${day(to)}` },
    { text: `Generated: ${day(new Date())} by ${user.name}` },
    { text: `Hourly rate on file: ${client.hourlyRate === null ? 'not set' : `${kes(client.hourlyRate)} per hour`}`, gap: 12 },
    { text: 'DATE        DESCRIPTION                              CATEGORY            DEBIT      CREDIT', size: 9, bold: true, gap: 2 },
    { text: '----------------------------------------------------------------------------------------', size: 9, gap: 2 },
  ];

  if (rows.length === 0) {
    lines.push({ text: 'No posted charges or deposits fall inside this period.', size: 10, gap: 10 });
  } else {
    for (const row of rows) {
      lines.push({
        text: `${day(row.date).padEnd(11)} ${clip(row.description, 38).padEnd(40)} ${clip(row.category, 18).padEnd(19)} ${row.debit > 0 ? kes(row.debit).padStart(9) : ''.padStart(9)} ${row.credit > 0 ? kes(row.credit).padStart(9) : ''}`,
        size: 9,
        gap: 2,
      });
    }
  }

  lines.push(
    { text: '', size: 6 },
    { text: '----------------------------------------------------------------------------------------', size: 9, gap: 2 },
    { text: 'Period summary', size: 10, bold: true, gap: 2 },
    { text: `Hours logged: ${hours.toLocaleString('en-KE')}`, size: 10 },
    { text: `Professional fees: ${kes(fees)}`, size: 10 },
    { text: `Disbursements and posted charges: ${kes(costs)}`, size: 10 },
    { text: `Deposits/refunds received: ${kes(periodDeposits)}`, size: 10, gap: 8 },
    { text: 'Account balance (whole ledger)', size: 10, bold: true, gap: 2 },
    { text: `Posted charges (fees + costs): ${kes(ledgerFees + ledgerCosts)}`, size: 10 },
    { text: `Deposits received: ${kes(ledgerDepositReceived)}`, size: 10 },
    { text: `Deposits applied to charges: ${kes(ledgerApplied)}`, size: 10 },
    { text: `Deposit balance available: ${kes(ledgerDepositAvailable)}`, size: 10 },
    { text: `Amount due: ${kes(amountDue)}`, size: 12, bold: true, gap: 12 },
    { text: 'This statement lists posted ledger activity only. Draft proposals and forecasts are not included.', size: 8, gap: 1 },
    { text: 'A deposit reduces amount due only when it is explicitly applied to a posted charge.', size: 8, gap: 1 },
    { text: 'System-generated by MGG Drive. Keep the statement reference with any payment.', size: 8 }
  );

  const pdf = buildSimplePdf(lines);
  const safeName = client.name.replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, '-');
  return new NextResponse(Buffer.from(pdf), {
    status: 200,
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="MGG-statement-${safeName}-${fromKey}-to-${toKey}.pdf"`,
      'cache-control': 'no-store',
    },
  });
}