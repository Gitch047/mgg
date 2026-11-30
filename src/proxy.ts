import { NextResponse, type NextRequest } from 'next/server';

// Version 6.2.1 — every /api answer is PERSONAL: it carries this browser's
// identity, this user's documents, grants, notifications. None of it may be
// stored by any browser or gateway in between.
//
// Why this file exists: the sign-in failure of 30 Oct 2026. A browser kept
// replaying stale API answers (an old "not signed in" 401 and an old CSRF
// handshake) that it had picked up while the server was restarting. The
// login page then blamed perfectly good credentials. This proxy stamps every
// /api response "never store" — one rule, one place.
//
// Version 6.13 — the ONE place that throttles the doors accepting
// UNAUTHENTICATED writes (sign-in, register, intake). v6.36 adds the setup
// token door and a central CSRF boundary for every mutating /api call.
//
// v6.36 CSRF: the custom APIs authenticate by session cookie only. NextAuth's
// own CSRF cookie does not cover them, so a cross-site "simple" POST with a
// text/plain body could otherwise create documents, grants or billing rows.
// Browsers always send Origin and Sec-Fetch-Site on these requests; server-side
// API clients send neither. We reject cross-site fetch metadata and any Origin
// that is not this app's configured origin. This keeps scripted HTTP tests and
// the CLI tools working while closing the browser-based attack.

const THROTTLES: { key: string; limit: number; windowMs: number; path: string }[] = [
  { key: 'signin', limit: 20, windowMs: 60_000, path: '/api/auth/callback/credentials' },
  { key: 'register', limit: 10, windowMs: 3_600_000, path: '/api/auth/register' },
  // The invite claim door is public: a guest sets a password on the guest
  // account the manager already created. Same throttle family as register.
  { key: 'invite-accept', limit: 30, windowMs: 3_600_000, path: '/api/invites/accept' },
  { key: 'intake', limit: 10, windowMs: 3_600_000, path: '/api/intake' },
  { key: 'setup', limit: 5, windowMs: 3_600_000, path: '/api/setup' },
];

const hits = new Map<string, number[]>();

function throttled(rule: (typeof THROTTLES)[number], ip: string): boolean {
  const now = Date.now();
  const mapKey = `${rule.key}:${ip}`;
  const recent = (hits.get(mapKey) ?? []).filter((t) => now - t < rule.windowMs);
  if (recent.length >= rule.limit) {
    hits.set(mapKey, recent);
    return true;
  }
  recent.push(now);
  hits.set(mapKey, recent);
  // Keep the map flat: once it grows past a few thousand keys, drop every
  // entry whose whole window has expired. Amortized cost: negligible.
  if (hits.size > 5_000) {
    for (const [k, v] of hits) {
      if (!v.some((t) => now - t < 3_600_000)) hits.delete(k);
    }
  }
  return false;
}

function clientIp(request: NextRequest): string {
  // v6.36 — do not trust the FIRST X-Forwarded-For value: an attacker can
  // rotate it and escape every throttle. A real gateway APPENDS the address
  // it saw, so the RIGHTMOST value is the one the gateway observed. A direct
  // call with no gateway has a single value and shares the 'local' bucket.
  const chain = request.headers.get('x-forwarded-for');
  if (chain) {
    const rightmost = chain.split(',').map((x) => x.trim()).filter(Boolean).pop();
    if (rightmost && /^[0-9a-fA-F.:]{3,45}$/.test(rightmost)) return rightmost;
  }
  return request.headers.get('x-real-ip')?.trim() || 'local';
}

// The PUBLIC origin is the one the browser sees, which is not necessarily
// request.nextUrl.origin: behind ngrok / a preview gateway Next.js still builds
// nextUrl from the local bind address (http://localhost:3000), while the page
// and its Origin header use https://<tunnel>.ngrok-free.app. A gateway always
// forwards the public Host (and usually X-Forwarded-Host/Proto); a browser
// cannot forge those headers from another site, so they are safe to use for
// the same-origin check. Without this, every sign-in through a tunnel was
// refused as "cross-site", and next-auth/react turned that JSON refusal into
// the cryptic "Failed to construct 'URL': Invalid URL" on the login page.
function publicOrigin(request: NextRequest): string | null {
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = forwardedHost || request.headers.get('host');
  if (!host) return null;
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  const local = /^(localhost|127\.|\[::1\])(:|$)/i.test(host);
  const scheme = forwardedProto === 'http' || forwardedProto === 'https'
    ? forwardedProto
    : local ? 'http' : 'https';
  try {
    return new URL(`${scheme}://${host}`).origin;
  } catch {
    return null;
  }
}

function allowedOrigins(request: NextRequest): Set<string> {
  const origins = new Set<string>();
  for (const candidate of [request.nextUrl.origin, publicOrigin(request)]) {
    if (candidate) origins.add(candidate);
  }
  for (const key of ['APP_ORIGIN', 'AUTH_URL', 'NEXTAUTH_URL', 'NEXT_PUBLIC_APP_ORIGIN']) {
    const raw = process.env[key];
    if (!raw) continue;
    try {
      origins.add(new URL(raw).origin);
    } catch {
      // A malformed env value must not lock the app out of its own APIs.
    }
  }
  return origins;
}

function jsonError(message: string, status: number): NextResponse {
  return new NextResponse(JSON.stringify({ error: message }), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store, must-revalidate' },
  });
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export default function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;

  // ── Throttle the unauthenticated write doors ─────────────────────────────
  if (request.method === 'POST') {
    const rule = THROTTLES.find((r) => r.path === path);
    if (rule && throttled(rule, clientIp(request))) {
      return jsonError('Too many attempts from this address — wait a little and try again.', 429);
    }
  }

  // ── CSRF boundary for every mutating /api request ────────────────────────
  if (UNSAFE_METHODS.has(request.method)) {
    const fetchSite = request.headers.get('sec-fetch-site');
    if (fetchSite === 'cross-site') {
      return jsonError('Cross-site requests are not allowed.', 403);
    }
    const origin = request.headers.get('origin');
    if (origin && !allowedOrigins(request).has(origin)) {
      return jsonError('Cross-site requests are not allowed.', 403);
    }
  }

  const response = NextResponse.next();
  response.headers.set('Cache-Control', 'no-store, must-revalidate');
  return response;
}

export const config = {
  matcher: '/api/:path*',
};
