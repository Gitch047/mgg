// /api/clients/[id]/billing — Version 6.19, the client's billing ledger.
//
//   GET    -> the whole ledger for one client: hourly rate, every logged
//             hours entry, every disbursement, and the totals (hours,
//             fees, costs, billable). Gate: canSeeBilling — managers,
//             owners and the admin. Money never reaches lower roles.
//   PATCH  -> set or clear the client's hourly rate. Gate: canSeeBilling.
//             Audited BILLING_RATE_SET.
//   POST   -> add a row. Two kinds:
//               { kind: 'time',    date, hours, description? }
//               { kind: 'expense', type, amount, date, description? }
//             Time logging is a canComment floor — every staff account
//             except guests records the hours THEY worked (the rate is
//             snapshotted server-side; the answer carries no money).
//             Expenses are money facts charged through to the client, so
//             they sit behind canSeeBilling like every other figure.
//   DELETE -> remove a mistaken row: ?kind=time|expense&id=...
//             Managers and up may remove any row; lower staff may remove
//             only a time entry they logged themselves. Audited.
//   PUT    -> v6.21: edit a mistaken row IN PLACE: { kind, id, ...fields }.
//             Time rows: date, hours, description. Expense rows: type,
//             amount, date, description. Same floor as DELETE (managers any
//             row; lower staff only their own time rows). Audited
//             BILLING_ENTRY_EDITED with a before -> after detail. Why edit
//             instead of delete-and-retype: re-typing an entry loses the
//             original attribution (loggedBy) and re-snapshots the rate, so
//             a "correction" could silently move a fee that was correct.
//             rateAtEntry is therefore IMMUTABLE here — a corrected fee
//             comes from corrected hours, never a new rate.
//
// Lifecycle: the ledger hangs off the Client row, so a recycled card hides
// it with the card (the wall is the only door here) and a purge hard-deletes
// every row via the schema cascade.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canComment, canSeeBilling } from '@/lib/acl';
import { canAccessClientSpace } from '@/lib/matter-access';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';

export const EXPENSE_TYPES = ['COURT_FILING', 'LAND_REGISTRY', 'ADMINISTRATIVE', 'TRAVEL', 'OTHER'] as const;

// Noon-UTC normalization — same rule as the calendar: Nairobi is UTC+3, so
// 12:00 UTC is always 15:00 the SAME Nairobi day and an all-day date can
// never leak across midnight.
function normalizeDay(raw: unknown): Date | null {
  if (typeof raw !== 'string' || Number.isNaN(new Date(raw).getTime())) return null;
  const d = new Date(raw);
  d.setUTCHours(12, 0, 0, 0);
  return d;
}

// Round money to 2dp so a Float column never carries 0.30000000000000004.
const money = (n: number) => Math.round(n * 100) / 100;

async function loadLiveClient(id: string) {
  // deletedAt = the card sits in the Recycle Bin — its billing ledger goes
  // with it, so the API answers 404 exactly like the wall does.
  return db.client.findFirst({ where: { id, deletedAt: null } });
}

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canSeeBilling(user.role)) {
    return NextResponse.json(
      { error: `Billing is a manager-and-above view. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const client = await loadLiveClient(id);
  if (!client) return NextResponse.json({ error: 'Client not found' }, { status: 404 });

  const [entries, expenses] = await Promise.all([
    db.timeEntry.findMany({ where: { clientId: id }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }),
    db.clientExpense.findMany({ where: { clientId: id }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }),
  ]);

  // Fees honor the snapshot: an entry bills at the rate of the day it was
  // logged (rateAtEntry), falling back to today's rate for rows logged
  // before any rate existed. Hours bill at 0 until a manager sets a rate —
  // the math stays honest either way.
  const fees = entries.reduce((sum, e) => sum + e.hours * (e.rateAtEntry ?? client.hourlyRate ?? 0), 0);
  const costs = expenses.reduce((sum, e) => sum + e.amount, 0);

  return NextResponse.json({
    client: { id: client.id, name: client.name, hourlyRate: client.hourlyRate },
    entries: entries.map((e) => ({
      id: e.id,
      date: e.date.toISOString(),
      hours: e.hours,
      description: e.description,
      rateAtEntry: e.rateAtEntry,
      loggedBy: e.loggedBy,
      loggedById: e.loggedById,
      createdAt: e.createdAt.toISOString(),
    })),
    expenses: expenses.map((e) => ({
      id: e.id,
      date: e.date.toISOString(),
      type: e.type,
      description: e.description,
      amount: e.amount,
      addedBy: e.addedBy,
      addedById: e.addedById,
      createdAt: e.createdAt.toISOString(),
    })),
    totals: { hours: money(entries.reduce((s, e) => s + e.hours, 0)), fees: money(fees), costs: money(costs), total: money(fees + costs) },
  });
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canSeeBilling(user.role)) {
    return NextResponse.json(
      { error: `Setting a client's hourly rate requires manager access. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const client = await loadLiveClient(id);
  if (!client) return NextResponse.json({ error: 'Client not found' }, { status: 404 });

  const body = await request.json().catch(() => null);
  // null clears the rate; a number must be a sane positive amount.
  let rate: number | null = null;
  if (body?.hourlyRate !== null && body?.hourlyRate !== undefined) {
    const n = Number(body.hourlyRate);
    if (!Number.isFinite(n) || n <= 0 || n > 100_000_000) {
      return NextResponse.json({ error: 'The hourly rate must be a positive number.' }, { status: 400 });
    }
    rate = money(n);
  }

  await db.client.update({ where: { id }, data: { hourlyRate: rate } });

  await writeAudit(
    user.name,
    user.role,
    'BILLING_RATE_SET',
    client.name,
    rate === null ? 'Hourly rate cleared' : `Hourly rate set to KES ${rate.toLocaleString('en-KE')}/hr`
  );

  return NextResponse.json({ ok: true, hourlyRate: rate });
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  const client = await loadLiveClient(id);
  if (!client) return NextResponse.json({ error: 'Client not found' }, { status: 404 });
  // Lower staff log time against a client only when they can reach a matter
  // in that client. Managers and up are drive-wide and pass this gate too.
  if (!(await canAccessClientSpace(user, id))) {
    return NextResponse.json({ error: 'You do not have access to this client’s matters.' }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const date = normalizeDay(body?.date);
  if (!date) return NextResponse.json({ error: 'Pick a valid date.' }, { status: 400 });

  if (body?.kind === 'time') {
    // Every staff account except guests records the hours they worked.
    if (!canComment(user.role)) {
      return NextResponse.json(
        { error: `Your access level (${humanRole(user.role)}) cannot log hours.` },
        { status: 403 }
      );
    }
    const hours = Number(body?.hours);
    if (!Number.isFinite(hours) || hours <= 0 || hours > 24) {
      return NextResponse.json({ error: 'Hours must be a number between 0 and 24.' }, { status: 400 });
    }
    const description =
      typeof body?.description === 'string' && body.description.trim().length > 0 ? body.description.trim().slice(0, 500) : null;

    const entry = await db.timeEntry.create({
      data: {
        clientId: id,
        date,
        hours: money(hours),
        description,
        // The price of the day: whatever the client's rate is RIGHT NOW.
        rateAtEntry: client.hourlyRate,
        loggedById: user.id,
        loggedBy: user.name,
      },
    });

    await writeAudit(
      user.name,
      user.role,
      'BILLING_HOURS_LOGGED',
      client.name,
      `${entry.hours}h on ${entry.date.toISOString().slice(0, 10)}${description ? ` — ${description}` : ''}`
    );

    // No money in the answer — lower staff get a receipt, not a ledger view.
    return NextResponse.json(
      { entry: { id: entry.id, date: entry.date.toISOString(), hours: entry.hours, description: entry.description } },
      { status: 201 }
    );
  }

  if (body?.kind === 'expense') {
    if (!canSeeBilling(user.role)) {
      return NextResponse.json(
        { error: `Charging a cost to a client requires manager access. Your access level is ${humanRole(user.role)}.` },
        { status: 403 }
      );
    }
    const type = typeof body?.type === 'string' ? body.type : null;
    if (!type || !(EXPENSE_TYPES as readonly string[]).includes(type)) {
      return NextResponse.json({ error: 'Pick a cost type: court filing, land registry, administrative, travel or other.' }, { status: 400 });
    }
    const amount = Number(body?.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000_000) {
      return NextResponse.json({ error: 'The amount must be a positive number.' }, { status: 400 });
    }
    const description =
      typeof body?.description === 'string' && body.description.trim().length > 0 ? body.description.trim().slice(0, 500) : null;

    const expense = await db.clientExpense.create({
      data: {
        clientId: id,
        type,
        description,
        amount: money(amount),
        date,
        addedById: user.id,
        addedBy: user.name,
      },
    });

    await writeAudit(
      user.name,
      user.role,
      'BILLING_COST_ADDED',
      client.name,
      `${type.replace('_', ' ').toLowerCase()} — KES ${expense.amount.toLocaleString('en-KE')}${description ? ` (${description})` : ''}`
    );

    return NextResponse.json({ expense }, { status: 201 });
  }

  return NextResponse.json({ error: 'Unknown billing row kind. Use kind: "time" or "expense".' }, { status: 400 });
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  const client = await loadLiveClient(id);
  if (!client) return NextResponse.json({ error: 'Client not found' }, { status: 404 });
  if (!(await canAccessClientSpace(user, id))) {
    return NextResponse.json({ error: 'You do not have access to this client’s matters.' }, { status: 403 });
  }

  const url = new URL(request.url);
  const kind = url.searchParams.get('kind');
  const rowId = url.searchParams.get('id');
  if ((kind !== 'time' && kind !== 'expense') || !rowId) {
    return NextResponse.json({ error: 'Pass kind=time|expense and the row id.' }, { status: 400 });
  }

  if (kind === 'time') {
    const entry = await db.timeEntry.findFirst({ where: { id: rowId, clientId: id } });
    if (!entry) return NextResponse.json({ error: 'Time entry not found' }, { status: 404 });
    // Managers and up clean any row; lower staff only their own.
    const allowed = canSeeBilling(user.role) || entry.loggedById === user.id;
    if (!allowed) {
      return NextResponse.json({ error: 'You can only remove hours you logged yourself.' }, { status: 403 });
    }
    await db.timeEntry.delete({ where: { id: rowId } });
    await writeAudit(user.name, user.role, 'BILLING_ENTRY_REMOVED', client.name, `Hours removed (${entry.hours}h on ${entry.date.toISOString().slice(0, 10)}, logged by ${entry.loggedBy})`);
    return NextResponse.json({ ok: true });
  }

  // Expenses are money facts — manager floor, same as creating one.
  if (!canSeeBilling(user.role)) {
    return NextResponse.json(
      { error: `Removing a charged cost requires manager access. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }
  const expense = await db.clientExpense.findFirst({ where: { id: rowId, clientId: id } });
  if (!expense) return NextResponse.json({ error: 'Cost entry not found' }, { status: 404 });
  await db.clientExpense.delete({ where: { id: rowId } });
  await writeAudit(user.name, user.role, 'BILLING_ENTRY_REMOVED', client.name, `Cost removed (${expense.type.replace('_', ' ').toLowerCase()} — KES ${expense.amount.toLocaleString('en-KE')})`);
  return NextResponse.json({ ok: true });
}

// v6.21 — edit a row in place. Same floor as DELETE; rateAtEntry immutable.
export async function PUT(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;

  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  const client = await loadLiveClient(id);
  if (!client) return NextResponse.json({ error: 'Client not found' }, { status: 404 });
  if (!(await canAccessClientSpace(user, id))) {
    return NextResponse.json({ error: 'You do not have access to this client’s matters.' }, { status: 403 });
  }

  const body = await request.json().catch(() => null);
  const kind = body?.kind;
  const rowId = typeof body?.id === 'string' ? body.id : null;
  if ((kind !== 'time' && kind !== 'expense') || !rowId) {
    return NextResponse.json({ error: 'Pass kind=time|expense and the row id.' }, { status: 400 });
  }

  // Optional-field validators — a field absent from the body is untouched;
  // every present field must clear the same bounds as creation.
  const nextDay = (raw: unknown): { ok: true; value: Date } | { ok: false } => {
    const d = normalizeDay(raw);
    return d ? { ok: true, value: d } : { ok: false };
  };
  const nextDescription = (raw: unknown): string | null =>
    typeof raw === 'string' && raw.trim().length > 0 ? raw.trim().slice(0, 500) : null;

  if (kind === 'time') {
    const entry = await db.timeEntry.findFirst({ where: { id: rowId, clientId: id } });
    if (!entry) return NextResponse.json({ error: 'Time entry not found' }, { status: 404 });
    // Managers and up edit any row; lower staff only rows they logged.
    const allowed = canSeeBilling(user.role) || entry.loggedById === user.id;
    if (!allowed) {
      return NextResponse.json({ error: 'You can only edit hours you logged yourself.' }, { status: 403 });
    }

    const changes: string[] = [];
    let date = entry.date;
    if (body?.date !== undefined) {
      const d = nextDay(body.date);
      if (!d.ok) return NextResponse.json({ error: 'Pick a valid date.' }, { status: 400 });
      if (d.value.getTime() !== entry.date.getTime()) {
        date = d.value;
        changes.push(`date → ${d.value.toISOString().slice(0, 10)}`);
      }
    }
    let hours = entry.hours;
    if (body?.hours !== undefined) {
      const h = Number(body.hours);
      if (!Number.isFinite(h) || h <= 0 || h > 24) {
        return NextResponse.json({ error: 'Hours must be a number between 0 and 24.' }, { status: 400 });
      }
      hours = money(h);
      if (hours !== entry.hours) changes.push(`${entry.hours}h → ${hours}h`);
    }
    let description = entry.description;
    if (body?.description !== undefined) {
      description = nextDescription(body.description);
      if (description !== entry.description) changes.push(description ? `note → "${description}"` : 'note cleared');
    }

    if (changes.length === 0) {
      return NextResponse.json({ ok: true, changed: false, entry: { id: entry.id, date: entry.date.toISOString(), hours: entry.hours, description: entry.description } });
    }

    const updated = await db.timeEntry.update({
      where: { id: rowId },
      data: { date, hours, description },
    });

    await writeAudit(
      user.name,
      user.role,
      'BILLING_ENTRY_EDITED',
      client.name,
      `Hours edited (${changes.join(', ')} — logged by ${entry.loggedBy})`
    );

    // Same receipt rule as POST time: no money in the answer.
    return NextResponse.json({
      ok: true,
      changed: true,
      entry: { id: updated.id, date: updated.date.toISOString(), hours: updated.hours, description: updated.description },
    });
  }

  // Expenses are money facts — manager floor, same as creating or removing.
  if (!canSeeBilling(user.role)) {
    return NextResponse.json(
      { error: `Editing a charged cost requires manager access. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }
  const expense = await db.clientExpense.findFirst({ where: { id: rowId, clientId: id } });
  if (!expense) return NextResponse.json({ error: 'Cost entry not found' }, { status: 404 });

  const changes: string[] = [];
  let date = expense.date;
  if (body?.date !== undefined) {
    const d = nextDay(body.date);
    if (!d.ok) return NextResponse.json({ error: 'Pick a valid date.' }, { status: 400 });
    if (d.value.getTime() !== expense.date.getTime()) {
      date = d.value;
      changes.push(`date → ${d.value.toISOString().slice(0, 10)}`);
    }
  }
  let type = expense.type;
  if (body?.type !== undefined) {
    if (typeof body.type !== 'string' || !(EXPENSE_TYPES as readonly string[]).includes(body.type)) {
      return NextResponse.json({ error: 'Pick a cost type: court filing, land registry, administrative, travel or other.' }, { status: 400 });
    }
    if (body.type !== expense.type) {
      type = body.type;
      changes.push(`${expense.type.replace('_', ' ').toLowerCase()} → ${body.type.replace('_', ' ').toLowerCase()}`);
    }
  }
  let amount = expense.amount;
  if (body?.amount !== undefined) {
    const a = Number(body.amount);
    if (!Number.isFinite(a) || a <= 0 || a > 1_000_000_000) {
      return NextResponse.json({ error: 'The amount must be a positive number.' }, { status: 400 });
    }
    amount = money(a);
    if (amount !== expense.amount) changes.push(`KES ${expense.amount.toLocaleString('en-KE')} → KES ${amount.toLocaleString('en-KE')}`);
  }
  let description = expense.description;
  if (body?.description !== undefined) {
    description = nextDescription(body.description);
    if (description !== expense.description) changes.push(description ? `note → "${description}"` : 'note cleared');
  }

  if (changes.length === 0) {
    return NextResponse.json({ ok: true, changed: false, expense });
  }

  const updated = await db.clientExpense.update({
    where: { id: rowId },
    data: { date, type, amount, description },
  });

  await writeAudit(user.name, user.role, 'BILLING_ENTRY_EDITED', client.name, `Cost edited (${changes.join(', ')})`);

  return NextResponse.json({ ok: true, changed: true, expense: updated });
}
