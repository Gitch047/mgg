// GET /api/audit?limit=100 — audit feed, newest first.
// Gate: canSeeBilling(user.role) — managers and owners only. The audit trail
// is firm business record, so the same floor key that guards billing guards it.
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { canSeeBilling } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { redactConfidentialAudit } from '@/lib/audit-redaction';

export async function GET(request: NextRequest) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  if (!canSeeBilling(user.role)) {
    return NextResponse.json(
      { error: `The audit log is only visible to managers and owners. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const limitParam = request.nextUrl.searchParams.get('limit');
  const limit = Math.min(Math.max(Number(limitParam) || 100, 1), 200);

  const audit = await db.auditEntry.findMany({
    orderBy: { createdAt: 'desc' },
    take: limit,
  });

  return NextResponse.json({ audit: await redactConfidentialAudit(audit, user) });
}
