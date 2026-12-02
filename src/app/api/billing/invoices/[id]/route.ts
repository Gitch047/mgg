// /api/billing/invoices/[id] — Version 6.43.
//
//   GET   -> the invoice PDF (scoped manager-and-up).
//   PATCH -> { action: 'SEND' | 'CANCEL' }. SEND records that the invoice left
//            the office; CANCEL detaches the frozen rows so they can be billed
//            again. Neither action deletes the invoice or its audit history.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canSeeBilling } from '@/lib/acl';
import { billingScopeForUser, canSeeClientBilling } from '@/lib/billing-access';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { notifyManagement } from '@/lib/notify';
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

async function loadInvoice(id: string) {
  return db.invoice.findUnique({
    where: { id },
    include: {
      client: { select: { id: true, name: true, deletedAt: true, hourlyRate: true } },
      matter: { select: { id: true, reference: true, name: true } },
      expenses: { orderBy: { date: 'asc' } },
      timeEntries: { orderBy: { date: 'asc' } },
    },
  });
}

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getUserFromRequest(request);
  if (!user) return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  if (!canSeeBilling(user.role)) {
    return NextResponse.json(
      { error: `Invoices are for managers and above. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const invoice = await loadInvoice(id);
  if (!invoice || invoice.client.deletedAt) return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 });
  const scope = await billingScopeForUser(user);
  if (!canSeeClientBilling(scope, invoice.clientId)) {
    return NextResponse.json({ error: 'This invoice is outside your billing scope.' }, { status: 403 });
  }

  type Row = { date: Date; description: string; category: string; amount: number };
  const rows: Row[] = [
    ...invoice.expenses.map((expense) => ({
      date: expense.date,
      description: expense.description?.trim() || plainLabel(expense.type),
      category: plainLabel(expense.type),
      amount: expense.amount,
    })),
    ...invoice.timeEntries.map((entry) => ({
      date: entry.date,
      description: entry.description?.trim() || `${entry.hours} hour(s) logged by ${entry.loggedBy}`,
      category: 'Professional fees',
      amount: Math.round(entry.hours * (entry.rateAtEntry ?? invoice.client.hourlyRate ?? 0) * 100) / 100,
    })),
  ].sort((left, right) => left.date.getTime() - right.date.getTime());

  const lines: PdfLine[] = [
    { text: 'MGG LLP', size: 18, bold: true, gap: 2 },
    { text: 'Invoice', size: 14, bold: true, gap: 10 },
    { text: `Invoice number: ${invoice.number}`, size: 10, bold: true },
    { text: `Status: ${invoice.status}`, size: 10, bold: true },
    { text: `Client: ${invoice.client.name}`, size: 10, bold: true },
    ...(invoice.matter ? [{ text: `Matter: ${invoice.matter.reference} — ${invoice.matter.name}`, size: 10 }] : []),
    { text: `Period: ${day(invoice.from)} to ${day(invoice.to)}` },
    { text: `Issued: ${day(invoice.createdAt)} by ${invoice.createdBy}` },
    ...(invoice.sentAt ? [{ text: `Sent: ${day(invoice.sentAt)}${invoice.sentBy ? ` by ${invoice.sentBy}` : ''}` }] : []),
    { text: '', size: 6 },
    { text: 'DATE        DESCRIPTION                              CATEGORY              AMOUNT', size: 9, bold: true, gap: 2 },
    { text: '----------------------------------------------------------------------------------------', size: 9, gap: 2 },
  ];

  if (invoice.status === 'CANCELLED') {
    lines.push({ text: '*** CANCELLED — THIS INVOICE IS NOT PAYABLE ***', size: 11, bold: true, gap: 8 });
  }

  if (rows.length === 0) {
    lines.push({ text: 'This invoice has no line items.', size: 10, gap: 10 });
  } else {
    for (const row of rows) {
      lines.push({
        text: `${day(row.date).padEnd(11)} ${clip(row.description, 38).padEnd(40)} ${clip(row.category, 20).padEnd(21)} ${kes(row.amount)}`,
        size: 9,
        gap: 2,
      });
    }
  }

  lines.push(
    { text: '', size: 6 },
    { text: '----------------------------------------------------------------------------------------', size: 9, gap: 2 },
    { text: `Professional fees: ${kes(invoice.totalFees)}`, size: 10 },
    { text: `Disbursements and posted charges: ${kes(invoice.totalCosts)}`, size: 10 },
    { text: `Less deposit applied: ${kes(invoice.depositApplied)}`, size: 10 },
    { text: `Amount due: ${kes(invoice.amountDue)}`, size: 12, bold: true, gap: 14 },
    { text: 'Payment: quote the invoice number on your transfer or M-Pesa message.', size: 8, gap: 1 },
    { text: 'Deposits already applied are shown as a credit; an unapplied deposit remains on account.', size: 8, gap: 1 },
    { text: 'System-generated by MGG Drive.', size: 8 }
  );

  const pdf = buildSimplePdf(lines);
  const safeName = invoice.client.name.replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, '-');
  return new NextResponse(Buffer.from(pdf), {
    status: 200,
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="${invoice.number}-${safeName}.pdf"`,
      'cache-control': 'no-store',
    },
  });
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getUserFromRequest(request);
  if (!user) return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  if (!canSeeBilling(user.role)) {
    return NextResponse.json(
      { error: `Changing an invoice requires manager access. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const invoice = await loadInvoice(id);
  if (!invoice || invoice.client.deletedAt) return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 });
  const scope = await billingScopeForUser(user);
  if (!canSeeClientBilling(scope, invoice.clientId)) {
    return NextResponse.json({ error: 'This invoice is outside your billing scope.' }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const action = body?.action;
  if (action === 'SEND') {
    if (invoice.status === 'CANCELLED') {
      return NextResponse.json({ error: 'A cancelled invoice cannot be sent.' }, { status: 409 });
    }
    const updated = await db.invoice.update({
      where: { id },
      data: { status: 'SENT', sentAt: new Date(), sentBy: user.name },
    });
    await writeAudit(user.name, user.role, 'INVOICE_SENT', invoice.client.name, `${invoice.number} marked sent to the client`);
    await notifyManagement(
      `${user.name} sent invoice ${invoice.number} to ${invoice.client.name}.`,
      'INVOICE_SENT',
      user.id,
      { targetType: 'INVOICE', targetId: id, actionUrl: `/billing?client=${invoice.clientId}&invoice=${id}` }
    );
    return NextResponse.json({ invoice: updated });
  }

  if (action === 'CANCEL') {
    if (invoice.status === 'CANCELLED') {
      return NextResponse.json({ error: 'This invoice is already cancelled.' }, { status: 409 });
    }
    const updated = await db.$transaction(async (tx) => {
      await tx.clientExpense.updateMany({ where: { invoiceId: id }, data: { invoiceId: null } });
      await tx.timeEntry.updateMany({ where: { invoiceId: id }, data: { invoiceId: null } });
      return tx.invoice.update({ where: { id }, data: { status: 'CANCELLED' } });
    });
    await writeAudit(
      user.name,
      user.role,
      'INVOICE_CANCELLED',
      invoice.client.name,
      `${invoice.number} cancelled; ${invoice.expenses.length} charge(s) and ${invoice.timeEntries.length} hour row(s) returned to the unbilled queue`
    );
    return NextResponse.json({ invoice: updated });
  }

  return NextResponse.json({ error: 'Choose SEND or CANCEL.' }, { status: 400 });
}
