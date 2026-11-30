// POST /api/drive/upload-summary — Version 6.15: the ONE bell row per drop.
//
// A drag-and-drop of 40 files writes 40 honest per-file audit rows via
// /api/drive/upload — but ringing the owner bell 40 times would be spam, and
// ringing it zero times would hide real work. So the client closes every
// upload batch with this single call: one audit row + one notification that
// summarize what landed and what was skipped or refused.
//
// The numbers arrive from the client and are treated as a STORY, never as
// truth: the per-file rows above are the evidence, this row is the headline.
// Bounds-checked so a broken client cannot stuff nonsense into the audit.
import { NextResponse } from 'next/server';
import { canEditFloor } from '@/lib/acl';
import { getUserFromRequest, humanRole } from '@/lib/server-auth';
import { writeAudit } from '@/lib/server-audit';
import { notifyOwners, notifyActor } from '@/lib/notify';

export async function POST(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Your session has expired. Please sign in again.' }, { status: 401 });
  }

  if (!canEditFloor(user.role)) {
    return NextResponse.json(
      { error: `You don't have access to upload documents yet. Your access level is ${humanRole(user.role)}.` },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const clamp = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(999, Math.max(0, Math.floor(v))) : 0);
  const uploaded = clamp(body?.uploaded);
  const skipped = clamp(body?.skipped);
  const failed = clamp(body?.failed);
  const destinationLabel =
    typeof body?.destinationLabel === 'string' && body.destinationLabel.trim().length > 0
      ? body.destinationLabel.trim().slice(0, 200)
      : 'the drive';

  // Nothing happened (an all-junk drop the client already refused locally)
  // writes nothing — the audit trail never records empty events.
  if (uploaded === 0 && skipped === 0 && failed === 0) {
    return NextResponse.json({ ok: true, recorded: false });
  }

  const parts = [`${uploaded} document${uploaded === 1 ? '' : 's'} uploaded`];
  if (skipped > 0) parts.push(`${skipped} skipped`);
  if (failed > 0) parts.push(`${failed} failed`);
  const headline = parts.join(', ') + ` — ${destinationLabel}`;

  await writeAudit(user.name, user.role, 'UPLOADED_FILES', `${uploaded} document${uploaded === 1 ? '' : 's'}`, headline);
  await notifyOwners(`${user.name} ${headline}.`, 'DOCUMENTS_UPLOADED', user.id);
  // Version 6.17 — the actor's own bell row ("You uploaded …").
  await notifyActor(user.id, `You ${headline}.`, 'DOCUMENTS_UPLOADED');

  return NextResponse.json({ ok: true, recorded: true });
}
