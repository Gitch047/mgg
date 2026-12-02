// /api/departments — Version 6.43, the firm's maintained department directory.
//
// GET    -> active departments for every signed-in staff member (pickers);
//           Owner/Admin also receive archived rows and usage counts.
// POST   -> create a department (Owner/Admin).
// PATCH  -> rename or archive/restore one (Owner/Admin).
// DELETE -> remove only an unused department; otherwise archive it instead so
//           historical users, dates, rules and drafts keep their label.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canManageDepartments, isGuest } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function requireManager(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) return { error: NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 }) };
  if (!canManageDepartments(user.role)) {
    return {
      error: NextResponse.json(
        { error: `Managing departments is Owner/Admin work. Your access level is ${humanRole(user.role)}.` },
        { status: 403 }
      ),
    };
  }
  return { user };
}

export async function GET(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  if (isGuest(user.role)) return NextResponse.json({ departments: [] });

  const manage = canManageDepartments(user.role);
  const departments = await db.department.findMany({
    where: manage ? {} : { active: true },
    orderBy: [{ active: 'desc' }, { name: 'asc' }],
    include: {
      _count: { select: { users: true, calendarEvents: true, billingRules: true, draftCharges: true } },
    },
  });

  return NextResponse.json({
    departments: departments.map((department) => ({
      id: department.id,
      name: department.name,
      active: department.active,
      createdAt: department.createdAt.toISOString(),
      ...('_count' in department && department._count
        ? {
            counts: {
              users: department._count.users,
              calendarEvents: department._count.calendarEvents,
              billingRules: department._count.billingRules,
              draftCharges: department._count.draftCharges,
            },
          }
        : {}),
    })),
  });
}

export async function POST(request: Request) {
  const auth = await requireManager(request);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => null);
  const name = textOrNull(body?.name);
  if (!name) return NextResponse.json({ error: 'Type the department name.' }, { status: 400 });
  if (name.length > 80) return NextResponse.json({ error: 'Keep the department name under 80 characters.' }, { status: 400 });

  const existing = await db.department.findUnique({ where: { name }, select: { id: true, active: true } });
  if (existing) {
    if (!existing.active) {
      const restored = await db.department.update({ where: { id: existing.id }, data: { active: true } });
      await writeAudit(auth.user.name, auth.user.role, 'DEPARTMENT_RESTORED', restored.name, 'Department restored from the archive');
      return NextResponse.json({ department: { ...restored, createdAt: restored.createdAt.toISOString() } });
    }
    return NextResponse.json({ error: 'A department with that name already exists.' }, { status: 409 });
  }

  const department = await db.department.create({ data: { name } });
  await writeAudit(auth.user.name, auth.user.role, 'DEPARTMENT_CREATED', department.name, 'Department added to the firm directory');
  return NextResponse.json(
    { department: { ...department, createdAt: department.createdAt.toISOString() } },
    { status: 201 }
  );
}

export async function PATCH(request: Request) {
  const auth = await requireManager(request);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => null);
  const id = textOrNull(body?.id);
  if (!id) return NextResponse.json({ error: 'Identify the department to change.' }, { status: 400 });
  const department = await db.department.findUnique({ where: { id } });
  if (!department) return NextResponse.json({ error: 'Department not found.' }, { status: 404 });

  const changes: string[] = [];
  let name = department.name;
  if (body?.name !== undefined) {
    const next = textOrNull(body.name);
    if (!next) return NextResponse.json({ error: 'Department name cannot be empty.' }, { status: 400 });
    if (next.length > 80) return NextResponse.json({ error: 'Keep the department name under 80 characters.' }, { status: 400 });
    if (next !== department.name) {
      const duplicate = await db.department.findUnique({ where: { name: next }, select: { id: true } });
      if (duplicate && duplicate.id !== id) {
        return NextResponse.json({ error: 'A department with that name already exists.' }, { status: 409 });
      }
      name = next;
      changes.push(`renamed ${department.name} -> ${next}`);
    }
  }

  let active = department.active;
  if (body?.active !== undefined) {
    if (typeof body.active !== 'boolean') return NextResponse.json({ error: 'active must be true or false.' }, { status: 400 });
    active = body.active;
    if (active !== department.active) changes.push(active ? 'restored' : 'archived');
  }

  if (changes.length === 0) {
    return NextResponse.json({ department: { ...department, createdAt: department.createdAt.toISOString() }, changed: false });
  }

  const updated = await db.department.update({ where: { id }, data: { name, active } });
  await writeAudit(auth.user.name, auth.user.role, active ? 'DEPARTMENT_UPDATED' : 'DEPARTMENT_ARCHIVED', updated.name, changes.join(' · '));
  return NextResponse.json({
    department: { ...updated, createdAt: updated.createdAt.toISOString() },
    changed: true,
  });
}

export async function DELETE(request: Request) {
  const auth = await requireManager(request);
  if (auth.error) return auth.error;

  const id = new URL(request.url).searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Identify the department to remove.' }, { status: 400 });
  const department = await db.department.findUnique({
    where: { id },
    include: {
      _count: { select: { users: true, calendarEvents: true, billingRules: true, draftCharges: true } },
    },
  });
  if (!department) return NextResponse.json({ error: 'Department not found.' }, { status: 404 });

  const used =
    department._count.users +
    department._count.calendarEvents +
    department._count.billingRules +
    department._count.draftCharges;
  if (used > 0) {
    const archived = await db.department.update({ where: { id }, data: { active: false } });
    await writeAudit(
      auth.user.name,
      auth.user.role,
      'DEPARTMENT_ARCHIVED',
      archived.name,
      `Archived instead of deleted: ${used} record(s) still reference it`
    );
    return NextResponse.json({
      ok: true,
      archived: true,
      message: 'That department is in use, so it was archived. Its history stays intact.',
    });
  }

  await db.department.delete({ where: { id } });
  await writeAudit(auth.user.name, auth.user.role, 'DEPARTMENT_DELETED', department.name, 'Unused department removed from the directory');
  return NextResponse.json({ ok: true, archived: false });
}