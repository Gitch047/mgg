// /api/billing/rules — versioned, cited billing defaults (Version 6.41).
// GET  signed-in staff: read the active rule set and its citations.
// POST manager/owner/admin: { kind: 'RULE_SET' | 'RULE', ... }
// These rows only price a PENDING draft. Nothing here posts a charge and the
// Manager/Owner/Admin approval gate in /api/billing/draft-charges is unchanged.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canComment, canManageBillingDefaults } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { CALENDAR_EVENT_TYPES, isCalendarEventType } from '@/lib/event-types';

const EXPENSE_TYPES = ['COURT_FILING', 'LAND_REGISTRY', 'ADMINISTRATIVE', 'TRAVEL', 'OTHER'] as const;

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function optionalText(value: unknown): string | null {
  return value === undefined || value === null || value === '' ? null : text(value);
}

function amount(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function dateValue(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export async function GET(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (user.isClient || !canComment(user.role)) {
    return NextResponse.json(
      { error: `Billing defaults are a staff view. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const [ruleSets, departments] = await Promise.all([
    db.billingRuleSet.findMany({
      orderBy: [{ active: 'desc' }, { createdAt: 'desc' }],
      include: {
        rules: {
          orderBy: [{ department: { name: 'asc' } }, { eventType: 'asc' }],
          include: { department: { select: { id: true, name: true } } },
        },
      },
    }),
    db.department.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
  ]);

  return NextResponse.json({
    ruleSets,
    departments,
    canManage: canManageBillingDefaults(user.role),
    eventTypes: CALENDAR_EVENT_TYPES,
    expenseTypes: EXPENSE_TYPES,
  });
}

export async function POST(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canManageBillingDefaults(user.role)) {
    return NextResponse.json(
      { error: `Only a manager, owner or admin can maintain billing defaults. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  if (body?.kind === 'RULE_SET') {
    const name = text(body.name);
    const version = text(body.version);
    if (!name || !version) {
      return NextResponse.json({ error: 'Give the rule set a name and a version.' }, { status: 400 });
    }
    const effectiveFrom = dateValue(body.effectiveFrom);
    if (body.effectiveFrom && !effectiveFrom) {
      return NextResponse.json({ error: 'The effective date is not valid.' }, { status: 400 });
    }
    const active = body.active === true;
    // One active default set at a time: a draft must never silently pick
    // between two versions of the same rule.
    if (active) {
      await db.billingRuleSet.updateMany({ where: { active: true }, data: { active: false } });
    }
    const ruleSet = await db.billingRuleSet.create({
      data: {
        name,
        version,
        source: optionalText(body.source),
        effectiveFrom,
        active,
        approvedBy: user.name,
        approvedAt: new Date(),
        lastCheckedAt: new Date(),
        notes: optionalText(body.notes),
      },
    });
    await writeAudit(user.name, user.role, 'BILLING_DEFAULT_SET_CREATED', `${name} v${version}`, active ? 'Active default set' : 'Inactive draft set');
    return NextResponse.json({ ruleSet }, { status: 201 });
  }

  if (body?.kind === 'RULE') {
    const ruleSetId = text(body.ruleSetId);
    const eventType = isCalendarEventType(body.eventType) ? body.eventType : null;
    const expenseType = text(body.expenseType);
    const defaultAmount = amount(body.defaultAmount);
    if (!ruleSetId) return NextResponse.json({ error: 'Pick the rule set.' }, { status: 400 });
    if (!eventType) {
      return NextResponse.json({ error: `Event type must be one of: ${CALENDAR_EVENT_TYPES.join(', ')}.` }, { status: 400 });
    }
    if (!expenseType || !(EXPENSE_TYPES as readonly string[]).includes(expenseType)) {
      return NextResponse.json({ error: 'Pick a valid expense type.' }, { status: 400 });
    }
    if (defaultAmount === null) {
      return NextResponse.json({ error: 'Give a default amount of zero or more.' }, { status: 400 });
    }
    const ruleSet = await db.billingRuleSet.findUnique({ where: { id: ruleSetId }, select: { name: true, version: true } });
    if (!ruleSet) return NextResponse.json({ error: 'Rule set not found.' }, { status: 404 });

    const departmentId = optionalText(body.departmentId);
    if (departmentId) {
      const department = await db.department.findUnique({ where: { id: departmentId }, select: { id: true } });
      if (!department) return NextResponse.json({ error: 'Department not found.' }, { status: 404 });
    }
    // Nullable departmentId is part of the unique key in SQLite, so check the
    // exact pair explicitly before creating a row.
    const duplicate = await db.billingRule.findFirst({ where: { ruleSetId, departmentId, eventType }, select: { id: true } });
    if (duplicate) {
      return NextResponse.json({ error: 'That department and event type already has a default in this rule set.' }, { status: 409 });
    }

    const effectiveFrom = dateValue(body.effectiveFrom);
    if (body.effectiveFrom && !effectiveFrom) {
      return NextResponse.json({ error: 'The effective date is not valid.' }, { status: 400 });
    }
    const rule = await db.billingRule.create({
      data: {
        ruleSetId,
        departmentId,
        eventType,
        expenseType,
        feeCode: optionalText(body.feeCode),
        defaultAmount,
        source: optionalText(body.source),
        citation: optionalText(body.citation),
        effectiveFrom,
        approvedBy: user.name,
        approvedAt: new Date(),
        lastCheckedAt: new Date(),
        active: body.active !== false,
      },
    });
    await writeAudit(
      user.name,
      user.role,
      'BILLING_DEFAULT_RULE_CREATED',
      `${ruleSet.name} v${ruleSet.version} — ${eventType}`,
      `${expenseType} · KES ${defaultAmount}${rule.citation ? ` · ${rule.citation}` : ''}`
    );
    return NextResponse.json({ rule }, { status: 201 });
  }

  return NextResponse.json({ error: 'Choose RULE_SET or RULE.' }, { status: 400 });
}
