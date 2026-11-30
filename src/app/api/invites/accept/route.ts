// GET/POST /api/invites/accept — the PUBLIC claim door for outside guests.
//
// The raw token arrives in the URL (/?invite=...) or the accept form. Only the
// SHA-256 hash is stored, so a database read cannot hand the link back. The
// guest account already exists and already owns its grant: accepting simply
// sets that account's password and stamps the token used. Nothing here widens
// access, and the public GET returns no ids — just enough to show the form.
import { NextResponse } from 'next/server';
import type { InviteToken, ResourceGrant, User } from '@prisma/client';
import { db } from '@/lib/db';
import { hashInviteToken } from '@/lib/invite-token';
import { hashPassword } from '@/lib/password';
import { writeAudit } from '@/lib/server-audit';
import { notifyManagement } from '@/lib/notify';
import type { InviteDetails } from '@/lib/mmg-types';

type InviteWithRelations = InviteToken & { user: User; grant: ResourceGrant };
type LiveInviteResult = { invite: InviteWithRelations } | { response: NextResponse };

const ALREADY_USED = 'This invitation link has already been used. Sign in instead.';

function notFound(): NextResponse {
  return NextResponse.json({ error: 'This invitation link is not valid.' }, { status: 404 });
}

function expired(): NextResponse {
  return NextResponse.json(
    { error: 'This invitation link has expired or is no longer valid. Ask the firm for a new invitation.' },
    { status: 410 }
  );
}

function permissionLabel(permission: string): string {
  switch (permission) {
    case 'VIEW': return 'view only';
    case 'COMMENT': return 'comment';
    case 'ADD_MATERIAL': return 'add brief material';
    default: return 'access';
  }
}

// One door for both verbs: missing link, expired link, and a grant that was
// revoked or expired all fail before any account data is touched.
async function loadLiveInvite(rawToken: string): Promise<LiveInviteResult> {
  if (!rawToken) return { response: notFound() };
  const invite = await db.inviteToken.findUnique({
    where: { tokenHash: hashInviteToken(rawToken) },
    include: { user: true, grant: true },
  });
  if (!invite) return { response: notFound() };

  const now = Date.now();
  if (invite.expiresAt.getTime() <= now) return { response: expired() };
  if (!invite.grant || (invite.grant.expiresAt && invite.grant.expiresAt.getTime() <= now)) {
    return { response: expired() };
  }
  return { invite };
}

export async function GET(request: Request) {
  const rawToken = new URL(request.url).searchParams.get('token')?.trim() ?? '';
  const loaded = await loadLiveInvite(rawToken);
  if ('response' in loaded) return loaded.response;

  const { invite } = loaded;
  const details: InviteDetails = {
    token: rawToken,
    email: invite.email,
    resourceLabel: invite.resourceLabel,
    permissionLabel: permissionLabel(invite.permission),
    invitedBy: invite.invitedBy,
    expiresAt: invite.expiresAt.toISOString(),
    accepted: Boolean(invite.acceptedAt) || Boolean(invite.user.passwordHash),
    needsSetup: invite.user.passwordHash === null,
    message: invite.message,
  };
  // Deliberately no user id, grant, document id or client id — this is public.
  return NextResponse.json({ invite: details });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const rawToken = typeof body?.token === 'string' ? body.token.trim() : '';
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';

  if (!name) {
    return NextResponse.json({ error: 'Enter your name to accept the invitation.' }, { status: 400 });
  }
  if (password.length < 8) {
    return NextResponse.json({ error: 'Passwords need at least 8 characters.' }, { status: 400 });
  }

  const loaded = await loadLiveInvite(rawToken);
  if ('response' in loaded) return loaded.response;
  const { invite } = loaded;

  if (invite.user.passwordHash || invite.acceptedAt) {
    return NextResponse.json({ error: ALREADY_USED, signIn: true }, { status: 409 });
  }

  const passwordHash = hashPassword(password);
  let updated: User | null = null;
  try {
    updated = await db.$transaction(async (tx) => {
      // The conditional update is the second half of "one use": two browsers
      // racing on the same link cannot both claim the account.
      const claimed = await tx.user.updateMany({
        where: { id: invite.userId, passwordHash: null },
        data: { name, passwordHash },
      });
      if (claimed.count !== 1) return null;
      await tx.inviteToken.update({ where: { id: invite.id }, data: { acceptedAt: new Date() } });
      return tx.user.findUnique({ where: { id: invite.userId } });
    });
  } catch {
    return NextResponse.json({ error: 'The invitation could not be accepted. Please try again.' }, { status: 500 });
  }
  if (!updated) {
    return NextResponse.json({ error: ALREADY_USED, signIn: true }, { status: 409 });
  }

  const detail = `${updated.name} (${updated.email}) accepted the invitation to ${invite.resourceLabel}.`;
  await writeAudit(updated.name, updated.role, 'OUTSIDE_USER_ACCEPTED', invite.resourceLabel, detail);
  // Managers, owners and the admin all hear that the brief holder has claimed
  // the account; they are the people who granted (and can revoke) the access.
  await notifyManagement(detail, 'OUTSIDE_USER_ACCEPTED');

  return NextResponse.json({
    user: {
      id: updated.id,
      name: updated.name,
      email: updated.email,
      role: updated.role,
      isClient: updated.isClient,
    },
    email: updated.email,
  });
}
