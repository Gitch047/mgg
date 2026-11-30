// PATCH /api/aro/rules/[id] — retire or correct a versioned rule or rule set.
// Manager/Owner/Admin only. Every write is audited with who and when.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canManageAroRules } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { FEE_CATEGORIES } from '@/lib/aro-fees';

const BASES = ['VALUE', 'VALUE_EXCESS', 'RENT', 'RENT_EXCESS', 'DEBT', 'DEBT_EXCESS', 'SECURITY', 'SECURITY_EXCESS', 'QUANTITY', 'FIXED', 'PROFESSIONAL_SUBTOTAL'];
const APPLIES = ['ANY', 'DEFENDED', 'UNDEFENDED'];

function numberOrNull(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canManageAroRules(user.role)) {
    return NextResponse.json(
      { error: `Only managers, owners and admin can change rule versions. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }
  const body = await request.json().catch(() => null);

  if (body?.kind === 'RULE_SET') {
    const existing = await db.aroRuleSet.findUnique({ where: { id } });
    if (!existing) return NextResponse.json({ error: 'Rule set not found.' }, { status: 404 });
    const data: Record<string, unknown> = {};
    for (const key of ['name', 'version', 'source', 'notes'] as const) {
      const value = textOrNull(body[key]);
      if (value !== null) data[key] = value;
    }
    if (body.verified !== undefined) data.verified = body.verified === true;
    if (body.active !== undefined) data.active = body.active === true;
    if (body.effectiveFrom !== undefined) {
      const raw = textOrNull(body.effectiveFrom);
      data.effectiveFrom = raw && !Number.isNaN(new Date(raw).getTime()) ? new Date(raw) : null;
    }
    if (body.lastCheckedAt !== undefined) {
      const raw = textOrNull(body.lastCheckedAt);
      data.lastCheckedAt = raw && !Number.isNaN(new Date(raw).getTime()) ? new Date(raw) : null;
    }
    if (data.verified === true) {
      data.approvedBy = user.name;
      data.approvedAt = new Date();
    }
    const ruleSet = await db.aroRuleSet.update({ where: { id }, data });
    await writeAudit(user.name, user.role, 'ARO_RULE_SET_UPDATED', `${ruleSet.name} v${ruleSet.version}`, `verified=${ruleSet.verified} active=${ruleSet.active}`);
    return NextResponse.json({ ruleSet });
  }

  if (body?.kind === 'RULE') {
    const existing = await db.aroRule.findUnique({ where: { id } });
    if (!existing) return NextResponse.json({ error: 'Rule not found.' }, { status: 404 });
    const data: Record<string, unknown> = {};
    const code = textOrNull(body.code)?.toUpperCase();
    if (code) {
      const clash = await db.aroRule.findFirst({ where: { ruleSetId: existing.ruleSetId, code, id: { not: id } }, select: { id: true } });
      if (clash) return NextResponse.json({ error: 'That rule code is already used in this rule set.' }, { status: 409 });
      data.code = code;
    }
    for (const key of ['label', 'schedule', 'paragraph', 'unit'] as const) {
      const value = textOrNull(body[key]);
      if (value !== null) data[key] = value;
    }
    for (const key of ['transactionType', 'courtLevel', 'side'] as const) {
      if (body[key] !== undefined) data[key] = textOrNull(body[key])?.toUpperCase() ?? null;
    }
    if (body.category !== undefined) {
      const category = textOrNull(body.category)?.toUpperCase() ?? '';
      if (!(FEE_CATEGORIES as readonly string[]).includes(category)) {
        return NextResponse.json({ error: 'Choose a valid rule category.' }, { status: 400 });
      }
      data.category = category;
    }
    if (body.basis !== undefined) {
      const basis = textOrNull(body.basis)?.toUpperCase() ?? '';
      if (!(BASES as string[]).includes(basis)) return NextResponse.json({ error: 'Choose a valid calculation basis.' }, { status: 400 });
      data.basis = basis;
    }
    if (body.appliesWhen !== undefined) {
      const appliesWhen = textOrNull(body.appliesWhen)?.toUpperCase() ?? 'ANY';
      if (!(APPLIES as string[]).includes(appliesWhen)) return NextResponse.json({ error: 'Choose when this rule applies.' }, { status: 400 });
      data.appliesWhen = appliesWhen;
    }
    for (const key of ['valueFrom', 'valueTo', 'fixedAmount', 'ratePercent', 'minAmount', 'maxAmount', 'multiplier'] as const) {
      if (body[key] !== undefined) data[key] = numberOrNull(body[key]) ?? 0;
    }
    if (body.active !== undefined) data.active = body.active === true;
    const rule = await db.aroRule.update({ where: { id }, data });
    await writeAudit(user.name, user.role, 'ARO_RULE_UPDATED', `${rule.code} — ${rule.label}`, `Rule set ${rule.ruleSetId} · ${rule.category}`);
    return NextResponse.json({ rule });
  }

  return NextResponse.json({ error: 'Choose RULE_SET or RULE.' }, { status: 400 });
}
