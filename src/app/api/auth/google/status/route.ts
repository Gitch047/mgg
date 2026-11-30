// GET /api/auth/google/status — is Google sign-in configured?
// The login page asks this once on load: when the credentials are missing it
// shows the Google button in its "needs setup" state with a pointer to the
// README instead of a redirect that would only bounce.
// Version 6.2: NextAuth reads AUTH_GOOGLE_ID / AUTH_GOOGLE_SECRET, with the
// Version 6 names (GOOGLE_CLIENT_*) still accepted as a fallback.
import { NextResponse } from 'next/server';

export async function GET() {
  const id = process.env.AUTH_GOOGLE_ID ?? process.env.GOOGLE_CLIENT_ID;
  const secret = process.env.AUTH_GOOGLE_SECRET ?? process.env.GOOGLE_CLIENT_SECRET;
  const configured = Boolean(id?.trim() && secret?.trim());
  // Version 6.2.1: no-store — a cached "configured" answer would show the
  // Google button in a state that stopped being true.
  return NextResponse.json({ configured }, { headers: { 'Cache-Control': 'no-store, must-revalidate' } });
}
