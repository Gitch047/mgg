// NextAuth (Auth.js v5) — Version 6.2 took over ALL sign-in from the
// hand-rolled Version 6 routes. One library now answers three questions:
//
//   1. WHO is this browser?          -> the JWT session cookie it mints and
//                                       verifies (HttpOnly, unreadable by
//                                       page JavaScript — same promise as
//                                       the old Session rows).
//   2. HOW do people sign in?        -> two PROVIDERS below:
//                                       "credentials" (email + password),
//                                       "google" (the real Google flow).
//   3. WHERE does the account live?  -> still our own User table. Every
//                                       successful sign-in is mapped to one
//                                       User row inside the jwt callback, so
//                                       the rest of the app (roles, grants,
//                                       audit) never changes.
//
// The session cookie holds a signed TOKEN, not a database row id — that is
// why the Session model could retire. Roles are NOT stored in the token:
// every API call re-reads the User row fresh (see getUserFromRequest in
// server-auth.ts), so a role change takes effect on the very next request.
import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import Google from 'next-auth/providers/google';
import { db } from '@/lib/db';
import { verifyPassword } from '@/lib/password';
import { writeAudit } from '@/lib/server-audit';
import { notifyLeaders } from '@/lib/notify';
import { ADMIN } from '@/lib/acl';

// v6.36 — fail fast on a shipped/placeholder session key. Auth.js signs and
// encrypts the session cookie with this value; a known demo secret lets anyone
// mint a role-6 token. The value itself is never logged.
const configuredAuthSecret = process.env.AUTH_SECRET ?? '';
if (
  configuredAuthSecret.trim().length < 32 ||
  /change[ -]?me|demo[ -]?only|placeholder/i.test(configuredAuthSecret)
) {
  throw new Error(
    'AUTH_SECRET must be a fresh random value of at least 32 characters. Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64url\'))"'
  );
}

// ── Version 6.17 — SIGN-IN HARDENING ────────────────────────────────────────
// BRUTE-FORCE LOCKOUT: 5 failed password attempts on one email close the door
// for 15 minutes (in-memory — a restart clears it, which is the right trade
// for a single-box deployment; a cluster would move this to the database).
// The counter is keyed by lowercase email and counts EVERY failure, known
// account or not.
const LOCKOUT_LIMIT = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
const failureCounts = new Map<string, { count: number; lockedUntil: number }>();

// ALARMS: from the 3rd consecutive failure against one email, the leaders
// (admin + owners) get a bell — throttled to one row per email per 10 minutes
// so an attacker cannot spam the bells they are trying to frighten.
const ALARM_THRESHOLD = 3;
const ALARM_THROTTLE_MS = 10 * 60 * 1000;
const lastAlarmAt = new Map<string, number>();

function registerFailure(email: string): void {
  const key = email.toLowerCase();
  const entry = failureCounts.get(key) ?? { count: 0, lockedUntil: 0 };
  entry.count += 1;
  if (entry.count >= LOCKOUT_LIMIT) {
    entry.lockedUntil = Date.now() + LOCKOUT_MS;
    entry.count = 0; // the lockout itself consumes the streak
  }
  failureCounts.set(key, entry);

  if (entry.count >= ALARM_THRESHOLD) {
    const last = lastAlarmAt.get(key) ?? 0;
    if (Date.now() - last > ALARM_THROTTLE_MS) {
      lastAlarmAt.set(key, Date.now());
      void notifyLeaders(
        `Security: ${entry.count} failed sign-in attempts for ${email} in a short window. The account locks for 15 minutes after ${LOCKOUT_LIMIT}.`,
        'SIGNIN_ALARM'
      ).catch(() => undefined);
    }
  }
}

function isLocked(email: string): boolean {
  const entry = failureCounts.get(email.toLowerCase());
  if (!entry) return false;
  if (entry.lockedUntil > Date.now()) return true;
  if (entry.lockedUntil !== 0) failureCounts.delete(email.toLowerCase()); // lock expired
  return false;
}

// 24-HOUR ADMIN SESSIONS: everyone's cookie lives 30 days, but the admin's
// token carries the moment it was minted and the jwt callback below retires
// it a day later — a stolen admin cookie dies within 24 hours, worst case.
const ADMIN_SESSION_MS = 24 * 60 * 60 * 1000;

// A real scrypt hash of a throwaway string. When an unknown email is offered,
// the authorize below burns the SAME scrypt work a real check would cost, so
// response timing cannot reveal whether an email exists in the directory.
const TIMING_DUMMY_HASH =
  'scrypt:f2fcd227d86fe9beec730f77382d68f2:c85a4c75b286035819e4b67ebc17845de61ccc80a098090d0e7213b65816b5a3691e8c3b028498168ab1a7acce863313c2a0f901321c5f54213f9d53f5dcb8a3';

// Google credentials: the AUTH_GOOGLE_* names are the Auth.js convention;
// the GOOGLE_CLIENT_* names are kept so a .env filled in for Version 6
// keeps working without edits.
const googleId = process.env.AUTH_GOOGLE_ID ?? process.env.GOOGLE_CLIENT_ID;
const googleSecret = process.env.AUTH_GOOGLE_SECRET ?? process.env.GOOGLE_CLIENT_SECRET;

// ── Cookie travel rules (Version 6.4.1) ────────────────────────────────────
// The sign-in failure of 30 Oct: the app is often shown INSIDE another page —
// the chat's preview panel embeds it like a picture-in-picture. NextAuth's
// default cookies say SameSite=Lax, which means "only travel on top-level
// navigations". Inside that panel NOTHING is a top-level navigation, so the
// CSRF cookie never rode along on the sign-in POST and the fresh session
// cookie never came back on the identity check. The login page then blamed
// perfectly good credentials with a "stale handshake" message.
//
// SameSite=None tells the browser these cookies may travel in embedded views
// too. Browsers only accept None together with the Secure attribute, so the
// two switch on together whenever the app is served over HTTPS (the preview
// gateway pins AUTH_URL / APP_ORIGIN to an https:// address). Plain local
// http development keeps the comfortable Lax default.
const secureCookies =
  (process.env.AUTH_URL ?? '').startsWith('https') ||
  (process.env.APP_ORIGIN ?? '').startsWith('https');
const cookieOptions = {
  httpOnly: true,
  sameSite: secureCookies ? ('none' as const) : ('lax' as const),
  secure: secureCookies,
  path: '/',
};

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true, // behind the preview gateway / a proxy, trust the Host header
  secret: process.env.AUTH_SECRET,
  session: { strategy: 'jwt', maxAge: 30 * 24 * 60 * 60 }, // 30 days, like before
  pages: { signIn: '/', error: '/' }, // our own LoginView is the sign-in page

  // The five cookies NextAuth mints, with the travel rules above. Names keep
  // the library's __Secure-/__Host- prefixes on https (the test suites already
  // accept both spellings), and every attribute is spelled out because an
  // explicit cookie config replaces the library defaults wholesale.
  cookies: {
    sessionToken: {
      name: secureCookies ? '__Secure-authjs.session-token' : 'authjs.session-token',
      options: cookieOptions,
    },
    callbackUrl: {
      name: secureCookies ? '__Secure-authjs.callback-url' : 'authjs.callback-url',
      options: { ...cookieOptions, httpOnly: false }, // the library keeps this one readable
    },
    csrfToken: {
      name: secureCookies ? '__Host-authjs.csrf-token' : 'authjs.csrf-token',
      options: cookieOptions,
    },
    state: {
      name: secureCookies ? '__Secure-authjs.state' : 'authjs.state',
      options: cookieOptions,
    },
    nonce: {
      name: secureCookies ? '__Secure-authjs.nonce' : 'authjs.nonce',
      options: cookieOptions,
    },
  },

  providers: [
    // Door 1 — email + password, checked against the database (scrypt).
    // Version 6.17: the brute-force lockout closes the door first; a successful
    // ADMIN sign-in is audited with the request's IP and browser fingerprint.
    Credentials({
      id: 'credentials',
      name: 'Email and password',
      // TOTP is not enforced in v6.22; the field was advertised in comments
      // but never verified. It is removed so the schema tells the truth.
      credentials: { email: {}, password: {} },
      authorize: async (creds, request) => {
        const email = typeof creds?.email === 'string' ? creds.email.trim().toLowerCase() : '';
        const password = typeof creds?.password === 'string' ? creds.password : '';
        if (!email || !password) return null;
        if (isLocked(email)) return null; // 15-minute door, no explanation leaked
        const user = await db.user.findUnique({ where: { email } });
        if (!user?.passwordHash) {
          // No such account (or a Google-only row with no password): still pay
          // the scrypt cost, then refuse — same answer, same time, either way.
          verifyPassword(password, TIMING_DUMMY_HASH);
          registerFailure(email);
          return null;
        }
        if (!verifyPassword(password, user.passwordHash)) {
          registerFailure(email);
          return null;
        }
        failureCounts.delete(email.toLowerCase()); // success clears the streak
        if (user.role === ADMIN) {
          // Supreme oversight is never silent — even to itself.
          const ip = request?.headers?.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
          const agent = request?.headers?.get('user-agent')?.slice(0, 120) ?? 'unknown';
          await writeAudit(user.name, user.role, 'ADMIN_SIGNED_IN', user.name, `Administrator sign-in from ${ip} — ${agent}`);
        }
        return { id: user.id }; // token.uid = the User row's real id
      },
    }),

    // Door 2 — Google. The first unknown Gmail address to sign in lands as a
    // blank-slate Guest (role 1), exactly like account creation by password.
    // Version 6.17: an existing ADMIN account can NEVER be reached or
    // Google-linked through this door — the admin is password-only today.
    ...(googleId && googleSecret
      ? [
          Google({
            clientId: googleId,
            clientSecret: googleSecret,
          }),
        ]
      : []),
  ],

  callbacks: {
    // Runs on every sign-in and token refresh. On sign-in it resolves (and
    // for Google, if needed CREATES) the User row, then stamps the token with
    // that row's id — from then on "who is this?" is one database lookup.
    jwt: async ({ token, user, profile }) => {
      if (profile && typeof profile.sub === 'string') {
        // Google round-trip: profile only arrives on the sign-in itself.
        const email = typeof profile.email === 'string' ? profile.email.trim().toLowerCase() : '';
        if (!email) throw new Error('Your Google account has no email address, so it cannot be used to sign in.');
        if (profile.email_verified === false) {
          throw new Error('Your Google email is not verified yet, so it cannot be used to sign in.');
        }
        let dbUser =
          (await db.user.findFirst({ where: { googleId: profile.sub } })) ??
          (await db.user.findUnique({ where: { email } }));
        // Version 6.17 — the admin account is password-only today: a Google
        // identity whose email matches the admin's is refused outright, and
        // no googleId is ever stamped onto the admin row.
        if (dbUser?.role === ADMIN) {
          throw new Error('The administrator account signs in with its password only — Google sign-in is disabled for it.');
        }
        if (!dbUser) {
          dbUser = await db.user.create({
            data: {
              name: typeof profile.name === 'string' && profile.name.trim() ? profile.name.trim() : email.split('@')[0],
              email,
              googleId: profile.sub,
              role: 1, // Guest until promoted — the same rule as account creation
              isClient: true,
            },
          });
          // Version 6.17 — the leaders hear about every new joiner (the same
          // bell the registration door rings). Never blocks the sign-in.
          try {
            await notifyLeaders(
              `${dbUser.name} (${dbUser.email}) joined via Google as a Guest — set their access level.`,
              'ACCOUNT_CREATED'
            );
          } catch {
            /* the bell must never keep a lawyer out of their drive */
          }
        } else if (!dbUser.googleId) {
          dbUser = await db.user.update({ where: { id: dbUser.id }, data: { googleId: profile.sub } });
        }
        token.uid = dbUser.id;
        return token;
      }
      // Credentials: authorize() returned { id: <database id> }.
      if (user?.id) {
        token.uid = user.id;
        // Stamp the admin's session clock once, at sign-in. The refresh path
        // below retires the token 24 hours later.
        const row = await db.user.findUnique({ where: { id: user.id }, select: { role: true } });
        if (row?.role === ADMIN) token.adminAt = Date.now();
        else token.adminAt = null;
        return token;
      }
      // Refresh path: retire the admin's day-old token (everyone else rides).
      if (typeof token.adminAt === 'number' && Date.now() - token.adminAt > ADMIN_SESSION_MS) {
        throw new Error('Your administrator session has expired. Please sign in again.');
      }
      return token;
    },

    // Copies the database user id onto the session object the client sees.
    session: async ({ session, token }) => {
      if (token.uid && session.user) {
        (session.user as { id?: string }).id = token.uid as string;
      }
      return session;
    },
  },
});
