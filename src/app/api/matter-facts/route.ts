// /api/matter-facts — Version 6.32, the PER-MATTER fact register.
//
// GET  -> the lawyer-accepted facts for one matter. Staff view (commenter+),
//         because reading a verified fact is not the same as changing one.
// POST -> accept an AI-proposed fact. Editor floor, exactly like editing a
//         document or attaching a diary date. The server re-checks that the
//         cited source document is in the same matter and is not confidential:
//         no fact can be smuggled in from a document the extractor never saw.
// The AI extraction route itself never writes here — the advocate's explicit
// acceptance is the only door.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canComment, canEditFloor } from '@/lib/acl';
import { canAccessMatter } from '@/lib/matter-access';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { htmlToText } from '@/lib/ai-gemini';

const FACT_TYPES = ['Monetary amount', 'Location', 'Party', 'Reference', 'Obligation'] as const;
const CONFIDENCES = ['High', 'Medium', 'Low'] as const;

const INCLUDE = {
  sourceDocument: { select: { id: true, title: true } },
};

export async function GET(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canComment(user.role)) {
    return NextResponse.json(
      { error: `The fact register is a staff view. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const matterId = new URL(request.url).searchParams.get('matterId');
  if (!matterId) {
    return NextResponse.json({ error: 'matterId is required.' }, { status: 400 });
  }
  const matter = await db.matter.findUnique({ where: { id: matterId }, select: { id: true } });
  if (!matter) return NextResponse.json({ error: 'Matter not found' }, { status: 404 });
  if (!(await canAccessMatter(user, matterId))) {
    return NextResponse.json({ error: 'You do not have access to this matter.' }, { status: 403 });
  }

  const facts = await db.matterFact.findMany({
    where: { matterId, deletedAt: null },
    include: INCLUDE,
    orderBy: { acceptedAt: 'desc' },
  });
  // v6.37 — make an override visible after the AI panel closes. The same
  // normalisation used at acceptance decides which labels disagree.
  const collapse = (value: string | null) => value?.replace(/\s+/g, ' ').trim().toLowerCase() ?? '';
  const withConflicts = facts.map((fact) => {
    const value = collapse(fact.normalizedValue) || collapse(fact.rawValue);
    const other = facts.find((row) =>
      row.id !== fact.id &&
      collapse(row.label) === collapse(fact.label) &&
      (collapse(row.normalizedValue) || collapse(row.rawValue)) !== value
    );
    return { ...fact, conflictWithValue: other ? (other.normalizedValue || other.rawValue) : null };
  });
  return NextResponse.json({ facts: withConflicts });
}

export async function POST(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }
  if (!canEditFloor(user.role)) {
    return NextResponse.json(
      { error: `Accepting a fact needs editing rights. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const matterId = typeof body?.matterId === 'string' ? body.matterId : '';
  const type = typeof body?.type === 'string' ? body.type : '';
  const label = typeof body?.label === 'string' ? body.label.trim() : '';
  const rawValue = typeof body?.rawValue === 'string' ? body.rawValue.trim() : '';

  if (!matterId) return NextResponse.json({ error: 'matterId is required.' }, { status: 400 });
  if (!(FACT_TYPES as readonly string[]).includes(type)) {
    return NextResponse.json({ error: 'Unknown fact type.' }, { status: 400 });
  }
  if (!label || !rawValue) {
    return NextResponse.json({ error: 'A fact needs a label and the exact source wording.' }, { status: 400 });
  }
  const confidence = (CONFIDENCES as readonly string[]).includes(body?.confidence ?? '')
    ? body.confidence
    : 'Low';

  const matter = await db.matter.findUnique({
    where: { id: matterId },
    include: { client: { select: { name: true, deletedAt: true } } },
  });
  if (!matter || matter.client.deletedAt) return NextResponse.json({ error: 'Matter not found' }, { status: 404 });
  if (!(await canAccessMatter(user, matterId))) {
    return NextResponse.json({ error: 'You do not have access to this matter.' }, { status: 403 });
  }

  // A fact may only point at a document in THIS matter that the extractor
  // could actually read. Confidential documents are never fact sources.
  const sourceDocumentId = typeof body?.sourceDocumentId === 'string' && body.sourceDocumentId
    ? body.sourceDocumentId
    : null;
  if (sourceDocumentId) {
    const doc = await db.document.findUnique({
      where: { id: sourceDocumentId },
      select: { id: true, matterId: true, isConfidential: true, deletedAt: true, title: true, content: true },
    });
    if (!doc || doc.deletedAt || doc.matterId !== matterId || doc.isConfidential) {
      return NextResponse.json({ error: 'Source document not found' }, { status: 404 });
    }
    // v6.36 — a caller must not be able to fabricate a "verified" citation.
    // If a quote is supplied, it must actually appear in the cited document.
    const quote = typeof body?.sourceQuote === 'string' ? body.sourceQuote.trim() : '';
    if (quote) {
      const collapse = (value: string) => htmlToText(value).replace(/\s+/g, ' ').trim();
      if (!collapse(doc.content).includes(collapse(quote))) {
        return NextResponse.json({ error: 'The quoted wording is not in the cited document.' }, { status: 400 });
      }
    }
  }

  const pick = (key: string, cap: number): string | null =>
    typeof body?.[key] === 'string' && (body[key] as string).trim()
      ? (body[key] as string).trim().slice(0, cap)
      : null;

  // v6.37 — conflict detection. The register is per-matter and the AI only
  // proposes rows, but two accepted rows with the same label must not silently
  // disagree. Reject exact normalized-value conflicts; allow a deliberate
  // override through the explicit body flag, which is audited below.
  const normalizedValue = pick('normalizedValue', 120);
  const currency = pick('currency', 10)?.toUpperCase() ?? null;
  const existing = await db.matterFact.findMany({
    where: { matterId, deletedAt: null },
    select: { id: true, type: true, label: true, rawValue: true, normalizedValue: true, currency: true },
  });
  const collapseValue = (value: string | null) => value?.replace(/\s+/g, ' ').trim().toLowerCase() ?? '';
  const conflicts = existing.filter((row) => {
    if (collapseValue(row.label) !== collapseValue(label)) return false;
    const candidate = collapseValue(normalizedValue) || collapseValue(rawValue);
    const current = collapseValue(row.normalizedValue) || collapseValue(row.rawValue);
    return Boolean(candidate) && Boolean(current) && candidate !== current;
  });
  if (conflicts.length > 0 && body?.overrideConflict !== true) {
    return NextResponse.json(
      {
        error: 'This matter already has an accepted fact with that label but a different value.',
        code: 'FACT_CONFLICT',
        conflicts: conflicts.map((row) => ({
          id: row.id,
          label: row.label,
          value: row.normalizedValue || row.rawValue,
        })),
      },
      { status: 409 }
    );
  }

  const fact = await db.matterFact.create({
    data: {
      matterId,
      sourceDocumentId,
      type,
      label: label.slice(0, 200),
      rawValue: rawValue.slice(0, 500),
      normalizedValue,
      currency,
      period: pick('period', 40),
      confidence,
      citationPassageId: pick('citationPassageId', 80),
      sourceQuote: pick('sourceQuote', 400),
      verification: pick('verification', 1500),
      notes: pick('notes', 1500),
      acceptedBy: user.name,
      acceptedById: user.id,
    },
    include: INCLUDE,
  });

  await writeAudit(
    user.name,
    user.role,
    'AI_FACT_ACCEPTED',
    `${matter.name} / ${matter.reference}`,
    `${type}: ${label} — ${rawValue.slice(0, 120)}${conflicts.length > 0 ? ' · accepted despite conflict' : ''}`
  ).catch(() => undefined);

  return NextResponse.json({ fact }, { status: 201 });
}
