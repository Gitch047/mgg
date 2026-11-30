// /api/auth/[...nextauth] — the NextAuth endpoint family, Version 6.2.
// GET  serves the session/csrf/providers/signin endpoints.
// POST answers the sign-in doors: credentials (email+password), quick
// (evaluation buttons) and — once configured — the Google round-trip.
import { handlers } from '@/auth';

export const { GET, POST } = handlers;
