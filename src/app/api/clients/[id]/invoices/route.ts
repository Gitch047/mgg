// /api/clients/[id]/invoices — Version 6.43, formal invoices.
//
// An invoice freezes posted charges (approved drafts) and any uninvoiced hours
// in a period onto one number. Once frozen, the same row can never be invoiced
// twice: ClientExpense.invoiceId / TimeEntry.invoiceId are set in the same
// transaction that creates the Invoice.
//
// Deposit money is NOT consumed here. If a deposit was already applied to a
// selected charge, its credit is shown on the invoice and taken off the amount
// due; the application itself stays an explicit, reversible ledger row.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canSeeBilling } from '@/lib/acl';
import {
  billingMatterWhere,
  billingScopeForUser,
  canSeeClientBilling,
  canSeeInvoice,
  canSeeMatterBilling,
} from '@/lib/billing-access';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { notifyOwners } from '@/lib/notify';
import { nairobiDateKey, parseNairobiDateKey } from '@/lib/nairobi-date';

const money = (n: number) => Math.round(n * 100) / 100;

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function invoiceNumberPrefix(key: string): string {
  return `INV-${key.slice(0, 4)}${key.slice(5, 7)}-`;
}

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getUserFromRequest(request);
  if (!user) return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  if (!canSeeBilling(user.role)) {
    return NextResponse.json(
      { error: `Invoices are a manager-and-above view. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }
  const scope = await billingScopeForUser(user);
  if (!canSeeClientBilling(scope, id)) {
    return NextResponse.json({ error: 'This client is outside your billing scope.' }, { status: 403 });
  }

  const invoices = await db.invoice.findMany({
    where: { clientId: id, ...billingMatterWhere(scope) },
    orderBy: { createdAt: 'desc' },
    include: {
      matter: { select: { id: true, reference: true, name: true } },
      _count: { select: { expenses: true, timeEntries: true } },
      expenses: { select: { matterId: true } },
    },
  });

  // A client-wide invoice may freeze lines from several matters. Hide it from
  // a manager who cannot see every one of those lines.
  return NextResponse.json({
    invoices: invoices
      .filter((invoice) => canSeeInvoice(scope, invoice))
      .map(({ expenses: _expenses, ...invoice }) => invoice),
  });
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getUserFromRequest(request);
  if (!user) return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  if (!canSeeBilling(user.role)) {
    return NextResponse.json(
      { error: `Issuing an invoice requires manager access. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const client = await db.client.findFirst({
    where: { id, deletedAt: null },
    select: { id: true, name: true, hourlyRate: true },
  });
  if (!client) return NextResponse.json({ error: 'Client not found.' }, { status: 404 });
  const scope = await billingScopeForUser(user);
  if (!canSeeClientBilling(scope, id)) {
    return NextResponse.json({ error: 'This client is outside your billing scope.' }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const todayKey = nairobiDateKey();
  const fromKey = parseNairobiDateKey(body?.from) ?? `${todayKey.slice(0, 4)}-01-01`;
  const toKey = parseNairobiDateKey(body?.to) ?? todayKey;
  if (fromKey > toKey) return NextResponse.json({ error: 'The invoice period is backwards.' }, { status: 400 });
  const from = new Date(`${fromKey}T00:00:00.000Z`);
  const to = new Date(`${toKey}T23:59:59.999Z`);

  const matterId = textOrNull(body?.matterId);
  if (matterId) {
    const matter = await db.matter.findUnique({ where: { id: matterId }, select: { clientId: true } });
    if (!matter) return NextResponse.json({ error: 'Matter not found.' }, { status: 404 });
    if (matter.clientId !== id) return NextResponse.json({ error: 'That matter belongs to a different client.' }, { status: 400 });
    if (!canSeeMatterBilling(scope, matterId)) {
      return NextResponse.json({ error: 'This matter is outside your billing scope.' }, { status: 403 });
    }
  }

  const expenses = await db.clientExpense.findMany({
    where: {
      clientId: id,
      invoiceId: null,
      date: { gte: from, lte: to },
      ...(matterId ? { matterId } : billingMatterWhere(scope)),
    },
    orderBy: { date: 'asc' },
    include: {
      matter: { select: { id: true, reference: true, name: true } },
      depositApplications: { where: { reversedAt: null }, select: { amount: true } },
    },
  });

  // Hours are frozen by the invoice row: a matter-specific invoice freezes the
  // hours attributed to that matter, and a client-wide invoice freezes every
  // unbilled hour for the client. InvoiceId is the single guard against a row
  // being billed twice, whether the work was logged at client or matter level.
  const entries = await db.timeEntry.findMany({
    where: {
      clientId: id,
      invoiceId: null,
      date: { gte: from, lte: to },
      ...(matterId ? { matterId } : {}),
    },
    orderBy: { date: 'asc' },
  });

  if (expenses.length === 0 && entries.length === 0) {
    return NextResponse.json(
      { error: 'There are no uninvoiced posted charges or hours in that period.' },
      { status: 400 }
    );
  }

  const totalFees = money(
    entries.reduce((sum, entry) => sum + entry.hours * (entry.rateAtEntry ?? client.hourlyRate ?? 0), 0)
  );
  const totalCosts = money(expenses.reduce((sum, expense) => sum + expense.amount, 0));
  const depositApplied = money(
    expenses.reduce(
      (sum, expense) => sum + expense.depositApplications.reduce((inner, application) => inner + application.amount, 0),
      0
    )
  );
  const amountDue = money(totalFees + totalCosts - depositApplied);

  const prefix = invoiceNumberPrefix(toKey);
  const existing = await db.invoice.count({ where: { number: { startsWith: prefix } } });
  let number = `${prefix}${String(existing + 1).padStart(4, '0')}`;
  // A retry after a cancelled invoice must not collide on the unique number.
  for (let attempt = 1; attempt <= 20; attempt += 1) {
    const collision = await db.invoice.findUnique({ where: { number }, select: { id: true } });
    if (!collision) break;
    number = `${prefix}${String(existing + 1 + attempt).padStart(4, '0')}`;
  }

  const invoice = await db.$transaction(async (tx) => {
    const created = await tx.invoice.create({
      data: {
        number,
        clientId: id,
        matterId,
        from,
        to,
        totalFees,
        totalCosts,
        depositApplied,
        amountDue,
        status: 'ISSUED',
        createdBy: user.name,
        createdById: user.id,
        notes: textOrNull(body?.notes),
      },
      include: { matter: { select: { id: true, reference: true, name: true } } },
    });
    if (expenses.length > 0) {
      await tx.clientExpense.updateMany({
        where: { id: { in: expenses.map((expense) => expense.id) } },
        data: { invoiceId: created.id },
      });
    }
    if (entries.length > 0) {
      await tx.timeEntry.updateMany({
        where: { id: { in: entries.map((entry) => entry.id) } },
        data: { invoiceId: created.id },
      });
    }
    return created;
  });

  await writeAudit(
    user.name,
    user.role,
    'INVOICE_ISSUED',
    client.name,
    `${invoice.number} — ${fromKey} to ${toKey}: ${expenses.length} posted charge(s), ${entries.length} hours, fees KES ${totalFees.toLocaleString('en-KE')}, costs KES ${totalCosts.toLocaleString('en-KE')}, deposit applied KES ${depositApplied.toLocaleString('en-KE')}, due KES ${amountDue.toLocaleString('en-KE')}`
  );
  // Invoice number and amount are money. Only Owners/Admins (and the actor's
  // own confirmation toast) should learn about one outside their scope.
  await notifyOwners(
    `${user.name} issued invoice ${invoice.number} for ${client.name}: ${amountDue.toLocaleString('en-KE')} KES due.`,
    'INVOICE_ISSUED',
    user.id,
    { targetType: 'INVOICE', targetId: invoice.id, actionUrl: `/billing?client=${id}&invoice=${invoice.id}` }
  );

  return NextResponse.json({ invoice }, { status: 201 });
}
