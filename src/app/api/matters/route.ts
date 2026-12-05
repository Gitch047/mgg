// POST /api/matters — open a new matter (the top-level "folder" for a client's work).
// Gate: canManageAccess(user.role) — managers and owners only.
// WHY a higher floor than folder creation: creating a folder organizes work
// INSIDE an existing matter (daily work, editors do it). Opening a matter is a
// business decision — it starts a billable file for the firm — so it sits one
// floor up, on the MANAGER key. Same acl.ts, two different floors.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canManageAccess } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import {
  ensureMatterFeeProfile,
  profileSeedData,
  type MatterFeeSeed,
} from '@/lib/matter-profile';

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function numberOrNull(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function readFeeSeed(body: Record<string, unknown> | null): MatterFeeSeed | null {
  if (!body) return null;
  const nested = (body.fee ?? body.feeProfile ?? null) as Record<string, unknown> | null;
  const source = nested && typeof nested === 'object' ? nested : body;
  const seed: MatterFeeSeed = {
    schedule: textOrNull(source.schedule),
    transactionType: textOrNull(source.transactionType)?.toUpperCase() ?? null,
    courtLevel: textOrNull(source.courtLevel)?.toUpperCase() ?? null,
    courtName: textOrNull(source.courtName),
    side: textOrNull(source.side)?.toUpperCase() ?? null,
    basis: textOrNull(source.basis)?.toUpperCase() ?? null,
    subjectValue: numberOrNull(source.subjectValue),
    annualRent: numberOrNull(source.annualRent),
    debtAmount: numberOrNull(source.debtAmount),
    securedAmount: numberOrNull(source.securedAmount),
    termYears: numberOrNull(source.termYears),
    billingBasis: textOrNull(source.billingBasis)?.toUpperCase() ?? null,
  };
  return Object.values(seed).some((value) => value !== null) ? seed : null;
}

// Build a matter reference like "JAMB-003": first four letters of the client
// name, then the next free number after every reference with that prefix.
function makeReference(clientName: string, existingReferences: string[]): string {
  const letters = clientName.replace(/[^a-zA-Z]/g, '').toUpperCase();
  const prefix = letters.slice(0, 4) || 'MATTER';

  let highest = 0;
  for (const reference of existingReferences) {
    const match = reference.match(new RegExp(`^${prefix}-(\\d+)$`));
    if (match) {
      const number = Number(match[1]);
      if (number > highest) highest = number;
    }
  }

  return `${prefix}-${String(highest + 1).padStart(3, '0')}`;
}

export async function POST(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  if (!canManageAccess(user.role)) {
    return NextResponse.json(
      { error: `Opening a new matter requires manager access. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const clientId = typeof body?.clientId === 'string' ? body.clientId : null;
  const name = typeof body?.name === 'string' && body.name.trim().length > 0 ? body.name.trim() : null;
  const requestedReference =
    typeof body?.reference === 'string' && body.reference.trim().length > 0 ? body.reference.trim().toUpperCase() : null;
  const responsibleUserId =
    typeof body?.responsibleUserId === 'string' && body.responsibleUserId.trim().length > 0
      ? body.responsibleUserId.trim()
      : user.id;

  if (!clientId) return NextResponse.json({ error: 'clientId is required' }, { status: 400 });
  if (!name) return NextResponse.json({ error: 'Matter name is required' }, { status: 400 });

  const client = await db.client.findUnique({
    where: { id: clientId },
    include: { matters: { select: { name: true, reference: true } } },
  });
  if (!client || client.deletedAt) return NextResponse.json({ error: 'Client not found' }, { status: 404 });

  // Version 6.40 — the responsible advocate must be an internal account. An
  // outside brief guest can never own a matter's access or fee estimate.
  const responsible = await db.user.findUnique({ where: { id: responsibleUserId } });
  if (!responsible || responsible.isClient || responsible.role === 1) {
    return NextResponse.json({ error: 'Choose an internal user as the responsible advocate.' }, { status: 400 });
  }

  // Guard: one matter name per client, case-insensitive ("Contract Review"
  // and "contract review" would be the same name to a human scanning the sidebar).
  const duplicateName = client.matters.some((m) => m.name.toLowerCase() === name.toLowerCase());
  if (duplicateName) {
    return NextResponse.json({ error: `This client already has a matter named "${name}".` }, { status: 409 });
  }

  // Reference: use the caller's if given (still checked for clashes), else generate.
  const reference = requestedReference ?? makeReference(client.name, client.matters.map((m) => m.reference));
  const duplicateReference = client.matters.some((m) => m.reference === reference);
  if (duplicateReference) {
    return NextResponse.json({ error: `Reference ${reference} is already in use for this client.` }, { status: 409 });
  }

  // Version 6.45 — opening a matter and its ONE opening fee profile are one
  // transaction. Every creation door gets a profile; the classification itself
  // stays blank unless the caller supplied it, so an unclassified matter is
  // visibly marked for configuration instead of being guessed.
  const feeSeed = readFeeSeed(body as Record<string, unknown> | null);
  const matter = await db.$transaction(async (tx) => {
    const created = await tx.matter.create({
      data: {
        name,
        reference,
        clientId: client.id,
        responsibleUserId,
        createdById: user.id,
      },
      include: { client: true, responsibleUser: { select: { id: true, name: true } } },
    });
    await ensureMatterFeeProfile(tx, created.id, user);
    if (feeSeed) {
      await tx.matterFeeProfile.update({
        where: { matterId: created.id },
        data: profileSeedData(feeSeed),
      });
    }
    return created;
  });

  await writeAudit(
    user.name,
    user.role,
    'CREATED_MATTER',
    matter.name,
    `Matter ${matter.reference} opened for ${client.name} — responsible advocate ${matter.responsibleUser?.name ?? user.name}`
  );

  return NextResponse.json({ matter }, { status: 201 });
}
