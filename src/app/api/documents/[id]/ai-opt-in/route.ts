// POST /api/documents/[id]/ai-opt-in — Version 6.28.
//
// A confidential document never reaches an AI provider by accident. The marker
// — the person named in confidentialById — must switch this on explicitly.
// The consent lives on the document, is cleared whenever the mark changes
// hands, and is audited here so the trail answers "who allowed this?".
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getUserFromRequest } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  const doc = await db.document.findUnique({
    where: { id },
    include: { matter: { include: { client: true } } },
  });
  if (!doc || doc.deletedAt) return NextResponse.json({ error: 'Document not found' }, { status: 404 });

  if (!doc.isConfidential) {
    return NextResponse.json({ error: 'Only a confidential document needs an AI opt-in.' }, { status: 400 });
  }
  if (doc.confidentialById !== user.id) {
    return NextResponse.json(
      { error: 'Only the person who marked this document confidential may allow AI access.' },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  if (typeof body?.enabled !== 'boolean') {
    return NextResponse.json({ error: 'enabled must be true or false.' }, { status: 400 });
  }

  const updated = await db.document.update({
    where: { id },
    data: body.enabled
      ? { aiOptInById: user.id, aiOptInAt: new Date() }
      : { aiOptInById: null, aiOptInAt: null },
    include: { matter: { include: { client: true } } },
  });

  await writeAudit(
    user.name,
    user.role,
    body.enabled ? 'AI_CONFIDENTIAL_OPT_IN' : 'AI_CONFIDENTIAL_OPT_OUT',
    doc.title,
    body.enabled
      ? 'Marker explicitly allowed AI processing of this confidential document.'
      : 'Marker withdrew AI permission for this confidential document.'
  );

  return NextResponse.json({ document: updated });
}
