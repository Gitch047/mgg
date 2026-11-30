// POST /api/auth/register — create an account. Version 6.2.
// This route only CREATES the row (it never hands out sessions) — the client
// signs in straight after through the same NextAuth "credentials" door as
// everybody else. New accounts start as Guests (role 1) until a manager or
// owner promotes them; that is the same rule a first Google sign-in follows.
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { hashPassword } from '@/lib/password';
import { writeAudit } from '@/lib/server-audit';
import { notifyLeaders } from '@/lib/notify';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);

  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body?.password === 'string' ? body.password : '';

  if (!name || !email) {
    return NextResponse.json({ error: 'Name and email are required.' }, { status: 400 });
  }
  if (!EMAIL_PATTERN.test(email)) {
    return NextResponse.json({ error: 'That email address does not look valid.' }, { status: 400 });
  }
  if (password.length < 8) {
    return NextResponse.json({ error: 'Passwords need at least 8 characters.' }, { status: 400 });
  }

  const existing = await db.user.findUnique({ where: { email } });
  if (existing) {
    return NextResponse.json({ error: 'An account with this email already exists. Sign in instead.' }, { status: 409 });
  }

  const user = await db.user.create({
    data: { name, email, role: 1, isClient: true, passwordHash: hashPassword(password) },
  });

  await writeAudit('MGG Drive', 5, 'ACCOUNT_CREATED', user.name, `${user.email} joined as Guest — a manager or owner sets the access level`);
  // Version 6.17 — the admin seat (and owners) get the bell: someone joined
  // and is waiting for an access level. Blank-slate Guests see nothing, so
  // the wait is safe, just not silent.
  await notifyLeaders(
    `${user.name} (${user.email}) joined as a Guest — set their access level.`,
    'ACCOUNT_CREATED'
  );

  return NextResponse.json(
    { user: { id: user.id, name: user.name, email: user.email, role: user.role, isClient: user.isClient } },
    { status: 201 }
  );
}
