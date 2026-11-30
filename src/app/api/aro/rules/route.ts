// /api/aro/rules — read the versioned ARO rule library; management writes it.
// GET  any signed-in user: citations and figures behind an estimate.
// POST manager/owner/admin: { kind: 'RULE_SET' | 'RULE', ... }
// The external calculator's code and tables are never fetched here.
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

function dateOrNull(value: unknown): Date | null {
  const raw = textOrNull(value);
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export async function GET(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  const ruleSets = await db.aroRuleSet.findMany({
    orderBy: [{ active: 'desc' }, { createdAt: 'desc' }],
    include: { rules: { orderBy: { code: 'asc' } } },
  });
  return NextResponse.json({ ruleSets, canManage: canManageAroRules(user.role) });
}

export async function POST(request: Request) {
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
    const name = textOrNull(body.name);
    const version = textOrNull(body.version);
    if (!name || !version) {
      return NextResponse.json({ error: 'A rule set needs a name and a version.' }, { status: 400 });
    }
    const ruleSet = await db.aroRuleSet.create({
      data: {
        name,
        version,
        source: textOrNull(body.source),
        notes: textOrNull(body.notes),
        effectiveFrom: dateOrNull(body.effectiveFrom),
        lastCheckedAt: dateOrNull(body.lastCheckedAt),
        verified: body.verified === true,
        active: body.active !== false,
        approvedBy: user.name,
        approvedAt: new Date(),
      },
    });
    await writeAudit(user.name, user.role, 'ARO_RULE_SET_CREATED', `${name} v${version}`, `verified=${ruleSet.verified}`);
    return NextResponse.json({ ruleSet }, { status: 201 });
  }

  if (body?.kind === 'RULE') {
    const ruleSetId = textOrNull(body.ruleSetId);
    const code = textOrNull(body.code)?.toUpperCase() ?? null;
    const label = textOrNull(body.label);
    const category = textOrNull(body.category)?.toUpperCase() ?? null;
    const basis = textOrNull(body.basis)?.toUpperCase() ?? 'FIXED';
    if (!ruleSetId || !code || !label || !category || !(FEE_CATEGORIES as readonly string[]).includes(category)) {
      return NextResponse.json({ error: 'A rule needs a rule set, unique code, label and valid category.' }, { status: 400 });
    }
    if (!(BASES as string[]).includes(basis)) {
      return NextResponse.json({ error: 'Choose a valid calculation basis.' }, { status: 400 });
    }
    const appliesWhen = textOrNull(body.appliesWhen)?.toUpperCase() ?? 'ANY';
    if (!(APPLIES as string[]).includes(appliesWhen)) {
      return NextResponse.json({ error: 'Choose when this rule applies.' }, { status: 400 });
    }
    if (!(await db.aroRuleSet.findUnique({ where: { id: ruleSetId } }))) {
      return NextResponse.json({ error: 'Rule set not found.' }, { status: 404 });
    }
    const rule = await db.aroRule.create({
      data: {
        ruleSetId,
        code,
        label,
        category,
        basis,
        schedule: textOrNull(body.schedule),
        paragraph: textOrNull(body.paragraph),
        transactionType: textOrNull(body.transactionType)?.toUpperCase() ?? null,
        courtLevel: textOrNull(body.courtLevel)?.toUpperCase() ?? null,
        side: textOrNull(body.side)?.toUpperCase() ?? null,
        appliesWhen,
        valueFrom: numberOrNull(body.valueFrom),
        valueTo: numberOrNull(body.valueTo),
        fixedAmount: numberOrNull(body.fixedAmount) ?? 0,
        ratePercent: numberOrNull(body.ratePercent),
        minAmount: numberOrNull(body.minAmount),
        maxAmount: numberOrNull(body.maxAmount),
        multiplier: numberOrNull(body.multiplier) ?? 1,
        unit: textOrNull(body.unit) ?? 'ITEM',
        active: body.active !== false,
      },
    });
    await writeAudit(user.name, user.role, 'ARO_RULE_CREATED', `${code} — ${label}`, `Rule set ${ruleSetId} · ${category}`);
    return NextResponse.json({ rule }, { status: 201 });
  }

  return NextResponse.json({ error: 'Choose RULE_SET or RULE.' }, { status: 400 });
}
