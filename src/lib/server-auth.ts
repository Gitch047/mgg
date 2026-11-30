// Server-side identity for MGG Drive — Version 6.2.
//
// Every API route calls getUserFromRequest before enforcing permissions.
// Two doors, in order:
//   1. the NextAuth session cookie (how every real browser call arrives) —
//      the JWT carries the User row id stamped at sign-in, so "who is this?"
//      is one database lookup and a role change bites on the NEXT request;
//   2. the legacy x-mmg-user header — DEV-ONLY, so the test suites can act as
//      any account without dancing through the cookie flow. PRODUCTION BUILDS
//      (NODE_ENV=production — the standalone server `npm start` runs) compile
//      this door SHUT: there a spoofed header can never impersonate anyone,
//      because a header the server itself did not mint is not identity.
//      Production identity is the session cookie, full stop.
import { auth } from '@/auth';
import { db } from '@/lib/db';
import { ROLE_NAMES } from '@/lib/acl';
import type { User } from '@prisma/client';

// NODE_ENV is inlined per build mode: `next dev` bundles "development",
// `next build` bundles "production" — so the suites (dev server) keep the
// door and a production deploy loses it automatically, with no env key that
// could be forgotten or shipped by mistake.
const HEADER_DOOR_ENABLED = process.env.NODE_ENV !== 'production';

export async function getUserFromRequest(request: Request): Promise<User | null> {
  const session = await auth();
  const sessionUserId = (session?.user as { id?: string } | undefined)?.id;
  if (sessionUserId) {
    const user = await db.user.findUnique({ where: { id: sessionUserId } });
    if (user) return user;
  }
  const headerId = request.headers.get('x-mmg-user');
  if (headerId && HEADER_DOOR_ENABLED) {
    return db.user.findUnique({ where: { id: headerId } });
  }
  return null;
}

// The safe user shape the client may see: everything EXCEPT the password
// hash (it never leaves the server) plus hasPassword so the login page can
// tell a Google-only account apart.
export function toSafeUser(user: User) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    isClient: user.isClient,
    hasPassword: Boolean(user.passwordHash),
    createdAt: user.createdAt,
  };
}

// Title-cased role name for plain-language messages ("Guest", "Editor", ...).
export function humanRole(role: number): string {
  const name = ROLE_NAMES[role];
  return name ? name.charAt(0) + name.slice(1).toLowerCase() : 'unknown';
}
