// Client-side authentication for MGG Drive — Version 6.2.
//
// WHAT CHANGED AND WHY: Version 6 hand-rolled five auth routes; Version 6.2
// hands that job to NextAuth (Auth.js) — the standard Next.js sign-in
// library. One cookie format, one session checker, and Google sign-in
// without any hand-written token exchange. This module stays the ONLY place
// components talk to the auth system: the function names and shapes below
// are exactly what the login page and the app shell already use.
import { getSession, signIn as nextAuthSignIn, signOut as nextAuthSignOut } from 'next-auth/react';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: number;
  isClient: boolean;
  hasPassword: boolean;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(email: string): boolean {
  return EMAIL_PATTERN.test(email.trim());
}

// Ask the server who this browser is. null = nobody (show the login page).
export async function fetchMe(): Promise<SessionUser | null> {
  try {
    const res = await fetch('/api/auth/me');
    if (!res.ok) return null;
    const data = (await res.json()) as { user?: SessionUser };
    return data.user ?? null;
  } catch {
    return null;
  }
}

// Version 6.2.1 — the login page must tell the truth. NextAuth answers sign-in
// attempts with a small error CODE; until now every code looked like a wrong
// password. That hid real problems: a browser holding a stale cached handshake
// (MissingCSRF) kept being told "your password is wrong" for accounts that
// were perfectly valid. The fix: only 'CredentialsSignin' means wrong
// credentials; every other failure is a HANDSHAKE problem and asks for a
// refresh instead.
// Version 6.4.1 — the other big cause of a failed handshake is VIEWING the
// app inside a preview panel that refuses to keep the sign-in cookies. The
// message now names that escape hatch too: open the app in its own tab.
const HANDSHAKE_ERROR =
  'The sign-in handshake with the server did not complete — your details are fine, but this page could not keep the sign-in cookies. Refresh the page (press Ctrl+Shift+R, or Cmd+Shift+R on a Mac) and try again. If you are viewing the app inside a preview panel, open it in its own browser tab — signing in there always works.';

// Version 6.39 — credentials sign-in no longer goes through next-auth/react's
// signIn(). That helper calls `new URL(data.url)` on the callback response
// without checking it first. When the CSRF boundary or the rate limiter
// refuses the POST, the JSON answer has no `url`, so the browser reports the
// useless "Failed to construct 'URL': Invalid URL" instead of the real reason.
// We perform the same double-submit-CSRF POST ourselves, read the answer
// carefully, and surface the server's actual error. 'CredentialsSignin' is
// still the only "wrong email/password" outcome; everything else is a
// handshake/server refusal with its honest message.
async function signInViaCredentials(payload: Record<string, string>): Promise<SessionUser | null> {
  const csrfRes = await fetch('/api/auth/csrf', { cache: 'no-store' });
  if (!csrfRes.ok) throw new Error(HANDSHAKE_ERROR);
  const csrf = (await csrfRes.json().catch(() => ({}))) as { csrfToken?: string };
  if (!csrf.csrfToken) throw new Error(HANDSHAKE_ERROR);

  const res = await fetch('/api/auth/callback/credentials', {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      // Auth.js answers with a JSON document instead of a 302 redirect.
      'x-auth-return-redirect': '1',
    },
    body: new URLSearchParams({
      ...payload,
      csrfToken: csrf.csrfToken,
      callbackUrl: `${window.location.origin}/`,
      json: 'true',
    }),
    cache: 'no-store',
  });
  const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
  if (!res.ok) throw new Error(data.error?.trim() || `Sign-in was refused by the server (HTTP ${res.status}).`);
  if (!data.url) throw new Error(data.error?.trim() || HANDSHAKE_ERROR);

  let target: URL;
  try {
    target = new URL(data.url, window.location.origin);
  } catch {
    throw new Error(data.error?.trim() || HANDSHAKE_ERROR);
  }
  const error = target.searchParams.get('error');
  if (error === 'CredentialsSignin') return null; // wrong email or password
  if (error) throw new Error(`${HANDSHAKE_ERROR} (${error})`);

  // Keep NextAuth's own session cache in step with the new cookie. fetchMe()
  // below is the authoritative check: a null identity after a successful POST
  // means the browser dropped the cookie (preview panels do this), not that
  // the password was wrong.
  try {
    await getSession();
  } catch {
    // A failed cache refresh does not invalidate a cookie the server accepted.
  }
  const me = await fetchMe();
  if (!me) throw new Error(HANDSHAKE_ERROR);
  return me;
}

// Sign in with email + password. Returns null when the credentials do not
// match; throws when the server cannot be reached or the handshake fails.
export async function signIn(email: string, password: string): Promise<SessionUser | null> {
  return signInViaCredentials({ email, password });
}

// Create a new account — a Guest until promoted — then sign in as it.
// Two steps on purpose: the register route only CREATES the row (it never
// hands out sessions), so the sign-in goes through the same door as
// everybody else.
export async function createAccount(name: string, email: string, password: string): Promise<SessionUser | null> {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, email, password }),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(data.error ?? 'Could not create the account. Please try again.');
  return signInViaCredentials({ email, password });
}

// Claim an outside-brief invitation. The public route sets the password on the
// guest account and hands back its email; we then sign in through the SAME
// credentials door everybody else uses, so the app gets a normal session.
export async function acceptInvite(token: string, name: string, password: string): Promise<SessionUser | null> {
  const res = await fetch('/api/invites/accept', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token, name, password }),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string; email?: string; user?: { email?: string } };
  if (!res.ok) throw new Error(data.error ?? 'Could not accept this invitation. Please try again.');

  const email = data.email ?? data.user?.email;
  if (!email) throw new Error('The invitation was accepted, but the account email was missing. Please sign in.');
  return signInViaCredentials({ email, password });
}

// Is Google sign-in configured on this server? The login page asks once so
// the Google button can explain itself instead of bouncing uselessly.
export async function fetchGoogleStatus(): Promise<boolean> {
  try {
    const res = await fetch('/api/auth/google/status');
    if (!res.ok) return false;
    const data = (await res.json()) as { configured?: boolean };
    return data.configured === true;
  } catch {
    return false;
  }
}

// Begin Google sign-in: the browser walks NextAuth's standard redirect
// chain — to Google, consent, back to /api/auth/callback/google, home.
// There is nothing to await — the whole page goes with the redirect.
export function startGoogleSignIn(): void {
  // Version 6.17.1 — the WHY: Auth.js v5 answers a bare GET to
  // /api/auth/signin/google with UnknownAction (the login page then blamed
  // "Configuration" — and while AUTH_URL was unpinned the error bounce went
  // to http://0.0.0.0:3000, which Chrome reports as ERR_ADDRESS_INVALID).
  // The v5 door opens only via POST with the CSRF pair: next-auth/react's
  // signIn does exactly that and then hands the whole page the Google
  // authorize URL — out to consent, back to the callback, home. This GET
  // navigation was a Version 6.2 leftover from the v4 API.
  void nextAuthSignIn('google', { redirect: true }).catch(() => undefined);
}

// End the session (NextAuth clears its cookie). No redirect — the page
// manages its own return to the login screen.
export async function signOut(): Promise<void> {
  try {
    await nextAuthSignOut({ redirect: false });
  } catch {
    // even if the network hiccups, the client clears its own state
  }
}
