// GET /api/auth/me — who is signed in on this browser?
// Resolved from the session cookie by the server. Answers 401 when nobody is
// signed in, which is the client's cue to show the login page.
// Version 6.2.1: both answers carry Cache-Control: no-store. This check used
// to send NO cache header, so a browser could keep an old 401 alive and show
// the login screen to someone who had just signed in successfully.
import { NextResponse } from 'next/server';
import { getUserFromRequest, toSafeUser } from '@/lib/server-auth';

const NO_STORE = { 'Cache-Control': 'no-store, must-revalidate' } as const;

export async function GET(request: Request) {
  const user = await getUserFromRequest(request);
  if (!user) {
    return NextResponse.json({ error: 'Not signed in.' }, { status: 401, headers: NO_STORE });
  }
  return NextResponse.json({ user: toSafeUser(user) }, { headers: NO_STORE });
}
