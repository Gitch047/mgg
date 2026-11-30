// PATCH /api/billing/rules/[id] — maintain one versioned billing default.
// Manager/Owner/Admin only. Every change is audited; the row is reference data
// and never posts a charge by itself.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canManageBillingDefaults } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { isCalendarEventType } from '@/lib/event-types';

const EXPENSE_TYPES = ['COURT_FILING', 'LAND_REGISTRY', 'ADMINISTRATIVE', 'TRAVEL', 'OTHER'] as const;

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function amount(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function dateValue(value: unknown): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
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
  const kind = body?.kind;

  if (kind === 'RULE_SET') {
    const existing = await db.billingRuleSet.findUnique({ where: { id }, select: { name: true, version: true, active: true } });
    if (!existing) return NextResponse.json({ error: 'Rule set not found.' }, { status: 404 });

    const data: Record<string, unknown> = {};
    if (body.name !== undefined) {
      const name = text(body.name);
      if (!name) return NextResponse.json({ error: 'Give the rule set a name.' }, { status: 400 });
      data.name = name;
    }
    if (body.version !== undefined) {
      const version = text(body.version);
      if (!version) return NextResponse.json({ error: 'Give the rule set a version.' }, { status: 400 });
      data.version = version;
    }
    for (const key of ['source', 'notes'] as const) {
      if (body[key] !== undefined) data[key] = body[key] === '' || body[key] === null ? null : text(body[key]);
    }
    const effectiveFrom = dateValue(body.effectiveFrom);
    if (body.effectiveFrom !== undefined && effectiveFrom === null) {
      return NextResponse.json({ error: 'The effective date is not valid.' }, { status: 400 });
    }
    if (effectiveFrom !== undefined) data.effectiveFrom = effectiveFrom;
    if (body.active !== undefined) {
      data.active = body.active === true;
      if (body.active === true) await db.billingRuleSet.updateMany({ where: { active: true, id: { not: id } }, data: { active: false } });
    }
    data.lastCheckedAt = new Date();
    const ruleSet = await db.billingRuleSet.update({ where: { id }, data });
    await writeAudit(
      user.name,
      user.role,
      'BILLING_DEFAULT_SET_UPDATED',
      `${ruleSet.name} v${ruleSet.version}`,
      Object.keys(data).filter((key) => key !== 'lastCheckedAt').join(', ') || 'No field changed'
    );
    return NextResponse.json({ ruleSet });
  }

  if (kind === 'RULE') {
    const existing = await db.billingRule.findUnique({
      where: { id },
      include: { ruleSet: { select: { name: true, version: true } } },
    });
    if (!existing) return NextResponse.json({ error: 'Billing default not found.' }, { status: 404 });

    const data: Record<string, unknown> = {};
    if (body.eventType !== undefined) {
      if (!isCalendarEventType(body.eventType)) {
        return NextResponse.json({ error: 'Unknown event type.' }, { status: 400 });
      }
      data.eventType = body.eventType;
    }
    if (body.expenseType !== undefined) {
      if (!(EXPENSE_TYPES as readonly string[]).includes(String(body.expenseType))) {
        return NextResponse.json({ error: 'Pick a valid expense type.' }, { status: 400 });
      }
      data.expenseType = String(body.expenseType);
    }
    if (body.defaultAmount !== undefined) {
      const parsed = amount(body.defaultAmount);
      if (parsed === null) return NextResponse.json({ error: 'Give a default amount of zero or more.' }, { status: 400 });
      data.defaultAmount = parsed;
    }
    for (const key of ['feeCode', 'source', 'citation'] as const) {
      if (body[key] !== undefined) data[key] = body[key] === '' || body[key] === null ? null : text(body[key]);
    }
    if (body.departmentId !== undefined) {
      const departmentId = body.departmentId === '' || body.departmentId === null ? null : text(body.departmentId);
      if (departmentId) {
        const department = await db.department.findUnique({ where: { id: departmentId }, select: { id: true } });
        if (!department) return NextResponse.json({ error: 'Department not found.' }, { status: 404 });
      }
      const duplicate = await db.billingRule.findFirst({
        where: { ruleSetId: existing.ruleSetId, departmentId, eventType: body.eventType ?? existing.eventType, id: { not: id } },
        select: { id: true },
      });
      if (duplicate) return NextResponse.json({ error: 'That department and event type already has a default here.' }, { status: 409 });
      data.departmentId = departmentId;
    }
    const effectiveFrom = dateValue(body.effectiveFrom);
    if (body.effectiveFrom !== undefined && effectiveFrom === null) {
      return NextResponse.json({ error: 'The effective date is not valid.' }, { status: 400 });
    }
    if (effectiveFrom !== undefined) data.effectiveFrom = effectiveFrom;
    if (body.active !== undefined) data.active = body.active === true;
    data.approvedBy = user.name;
    data.approvedAt = new Date();
    data.lastCheckedAt = new Date();

    const rule = await db.billingRule.update({ where: { id }, data });
    await writeAudit(
      user.name,
      user.role,
      'BILLING_DEFAULT_RULE_UPDATED',
      `${existing.ruleSet?.name ?? 'Rule set'} v${existing.ruleSet?.version ?? '?'} — ${rule.eventType}`,
      Object.keys(data).filter((key) => !['approvedBy', 'approvedAt', 'lastCheckedAt'].includes(key)).join(', ') || 'No field changed'
    );
    return NextResponse.json({ rule });
  }

  return NextResponse.json({ error: 'Choose RULE_SET or RULE.' }, { status: 400 });
}
