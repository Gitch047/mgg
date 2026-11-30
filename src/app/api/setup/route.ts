// GET  /api/setup — is the first-run wizard needed? ({ needed: boolean }).
//      Public metadata on purpose: the login page and /setup both need to
//      know whether the server still lacks an admin. It leaks nothing but
//      that boolean.
// POST /api/setup — create THE ADMIN ACCOUNT (one-time, first-run only).
//
// Version 6.17 — the production bootstrap. On a fresh server there is nobody
// to promote anybody, so the app itself must mint the supreme account:
//   - the door is open ONLY while no ADMIN exists — afterwards the route
//     answers 409 forever, and /setup redirects to sign-in;
//   - the body must carry the SETUP_TOKEN that lives in the server's .env
//     (constant-time compare — the token is a secret, the comparison proves
//     operator presence, not just URL knowledge);
//   - the admin password is held to a stricter policy than a Guest's: 12+
//     characters, and not a password from the tiny common list below;
//   - the account is created role 6 (ADMIN), isClient false, password-only —
//     Google can never attach to it (the auth layer refuses).
// One audit row (SYSTEM_PROVISIONED) records the birth. There is deliberately
// no self-notification: the admin seat does not exist yet at write time.
import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { db } from '@/lib/db';
import { hashPassword } from '@/lib/password';
import { writeAudit } from '@/lib/server-audit';
import { ADMIN } from '@/lib/acl';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// A dozen passwords that pass a length rule and still should never guard the
// supreme account. The list is intentionally tiny and local — no network.
const COMMON_PASSWORDS = new Set([
  'password12', 'password123', 'password1234', 'qwertyuiopas', '123456789012',
  'aaaaaaaaaaaa', 'letmein12345', 'administrator', 'changeme1234', 'mggdrive123',
  'lawfirm12345', 'admin123456',
]);

async function adminExists(): Promise<boolean> {
  const count = await db.user.count({ where: { role: ADMIN } });
  return count > 0;
}

function tokenMatches(offered: unknown): boolean {
  const expected = process.env.SETUP_TOKEN ?? '';
  if (!expected || typeof offered !== 'string' || offered.length === 0) return false;
  const a = Buffer.from(offered);
  const b = Buffer.from(expected);
  if (a.length !== b.length) {
    // Burn a compare anyway so length probing costs the same.
    timingSafeEqual(b, b);
    return false;
  }
  return timingSafeEqual(a, b);
}

export async function GET() {
  return NextResponse.json({ needed: !(await adminExists()) });
}

export async function POST(request: Request) {
  if (await adminExists()) {
    return NextResponse.json({ error: 'Setup is complete — this server already has an administrator.' }, { status: 409 });
  }

  const body = await request.json().catch(() => null);
  if (!tokenMatches(body?.setupToken)) {
    return NextResponse.json(
      { error: 'That setup token does not match.' },
      { status: 403 }
    );
  }

  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body?.password === 'string' ? body.password : '';

  if (!name || !email) {
    return NextResponse.json({ error: 'Name and email are required.' }, { status: 400 });
  }
  if (!EMAIL_PATTERN.test(email)) {
    return NextResponse.json({ error: 'That email address does not look valid.' }, { status: 400 });
  }
  // The admin password policy: 12+ characters, not on the common list. This
  // account outranks every owner — its password may not be a habitual one.
  if (password.length < 12) {
    return NextResponse.json({ error: 'The administrator password needs at least 12 characters.' }, { status: 400 });
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    return NextResponse.json({ error: 'That password is too common to guard the administrator account. Choose a longer, less predictable one.' }, { status: 400 });
  }

  const existing = await db.user.findUnique({ where: { email } });
  if (existing) {
    return NextResponse.json({ error: 'An account with this email already exists. Pick another email for the administrator.' }, { status: 409 });
  }

  // v6.36 — two simultaneous POSTs must not mint two supreme accounts. The
  // final "is setup still open?" check happens INSIDE the write transaction.
  const SETUP_CLOSED = 'SETUP_ALREADY_CLOSED';
  let admin;
  try {
    admin = await db.$transaction(async (tx) => {
      if ((await tx.user.count({ where: { role: ADMIN } })) > 0) throw new Error(SETUP_CLOSED);
      return tx.user.create({
        data: {
          name,
          email,
          role: ADMIN,
          isClient: false,
          passwordHash: hashPassword(password),
        },
      });
    });
  } catch (error) {
    if (error instanceof Error && error.message === SETUP_CLOSED) {
      return NextResponse.json({ error: 'Setup is complete — this server already has an administrator.' }, { status: 409 });
    }
    throw error;
  }

  await writeAudit(admin.name, ADMIN, 'SYSTEM_PROVISIONED', admin.name, `The administrator account (${admin.email}) was created by the first-run setup wizard — supreme oversight seat, sees every document`);

  return NextResponse.json(
    { user: { id: admin.id, name: admin.name, email: admin.email, role: admin.role, isClient: admin.isClient } },
    { status: 201 }
  );
}
