'use client';

// Login view — Version 6.3: sign in, account creation, and the Google door.
// Shown whenever there is no session. The two doors are NextAuth providers
// (see src/auth.ts); this view only collects what each door needs and
// explains itself when a door is not available (Google without keys) or came
// back with an error. Version 6.14: the evaluation quick sign-in buttons and
// their server door were removed entirely — every sign-in now proves itself
// with a password (or the Google flow).
// Version 6.4.1: when the app is shown INSIDE another page (the chat's
// preview panel), a banner offers the escape hatch — open the app in its own
// tab, where browsers always keep the sign-in cookies.
// An outside invitation opens this same view with the invitation already
// looked up: a new guest lands on Create account, an existing one on Sign in.
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Loader2, Scale } from 'lucide-react';
import { acceptInvite, createAccount, fetchGoogleStatus, isValidEmail, signIn, startGoogleSignIn, type SessionUser } from '@/lib/auth';
import type { InviteDetails } from '@/lib/mmg-types';
import { formatNairobiDate } from '@/lib/nairobi-date';
import { APP_VERSION } from '@/lib/version';

// The shared demo password hint exists for teaching sessions and the preview
// panel. NODE_ENV is inlined per build mode, so a PRODUCTION build renders
// this page without it — no password printed on the screen (Version 6.13
// production review). The quick sign-in buttons that once sat beside it were
// removed outright in Version 6.14, server door and all.
const DEMO_MODE = process.env.NODE_ENV !== 'production';

// NextAuth bounces back to "/" with ?error=<Code> when a door fails before
// reaching our forms (Google consent cancelled, unverified email, ...). Each
// code gets one honest sentence instead of a silent reload.
const GOOGLE_NOTICES: Record<string, { text: string }> = {
  Configuration: { text: 'Google sign-in is not fully configured on this server yet. Please sign in with email and password.' },
  AccessDenied: { text: 'The Google sign-in was cancelled or denied. You can try again or sign in with email and password.' },
  Verification: { text: 'Google could not verify this sign-in attempt. Please try again.' },
  OAuthSignin: { text: 'The handshake with Google did not start properly. Please try again.' },
  OAuthCallback: { text: 'Google returned without completing the sign-in. Please try again.' },
  OAuthCreateAccount: { text: 'The account could not be created from your Google profile. Ask an owner for help.' },
  EmailCreateAccount: { text: 'The account could not be created for this email address. Ask an owner for help.' },
  Callback: { text: 'The sign-in round-trip was interrupted. Please try again.' },
  OAuthAccountNotLinked: { text: 'This email already has an account with a different sign-in method. Sign in with email and password.' },
  Default: { text: 'Google sign-in did not complete. Please try again, or sign in with email and password.' },
};

type LoginTab = 'signin' | 'create';

// "jane.wanjiru@example.com" becomes "Jane Wanjiru" — a sensible starting
// name for a guest who has not typed one yet. They can still change it.
function friendlyNameFromEmail(email: string): string {
  const localPart = email.split('@')[0] ?? '';
  return localPart
    .split(/[._+-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function inviteExpiryLabel(value: string | null): string {
  if (!value) return 'No expiry date';
  try {
    return formatNairobiDate(value);
  } catch {
    return value;
  }
}

export function LoginView({
  onSignedIn,
  invite = null,
}: {
  onSignedIn: (user: SessionUser) => void;
  invite?: InviteDetails | null;
}) {
  const [tab, setTab] = useState<LoginTab>(invite?.needsSetup ? 'create' : 'signin');

  // Sign in form
  const [siEmail, setSiEmail] = useState(invite?.email ?? '');
  const [siPassword, setSiPassword] = useState('');
  const [siError, setSiError] = useState<string | null>(null);
  const [siBusy, setSiBusy] = useState(false);

  // Create account form
  const [caName, setCaName] = useState(invite ? friendlyNameFromEmail(invite.email) : '');
  const [caEmail, setCaEmail] = useState(invite?.email ?? '');
  const [caPassword, setCaPassword] = useState('');
  const [caConfirm, setCaConfirm] = useState('');
  const [caError, setCaError] = useState<string | null>(null);
  const [caBusy, setCaBusy] = useState(false);

  // Google
  const [googleReady, setGoogleReady] = useState<boolean | null>(null); // null = still asking
  const [googleNotice, setGoogleNotice] = useState<string | null>(null);

  // Version 6.4.1 — is this page embedded in another page? window.self vs
  // window.top answers it; when the browser blocks the comparison outright
  // (cross-origin frames), the block itself is the proof that we ARE framed.
  const [embedded, setEmbedded] = useState(false);

  // One-time setup: is Google configured, and did we come back from a
  // sign-in attempt with something to explain?
  useEffect(() => {
    // Iframe detection can only run AFTER hydration — the server render
    // cannot know window.top. Same post-hydration convention as
    // editor-view's pageSetup load.
    /* eslint-disable react-hooks/set-state-in-effect */
    try {
      setEmbedded(window.self !== window.top);
    } catch {
      setEmbedded(true);
    }
    /* eslint-enable react-hooks/set-state-in-effect */
    void fetchGoogleStatus().then(setGoogleReady);
    const code = new URLSearchParams(window.location.search).get('error');
    if (code && GOOGLE_NOTICES[code]) {
      setGoogleNotice(GOOGLE_NOTICES[code].text);
      // Clean the code out of the address bar so a refresh does not repeat it.
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  // The invitation is fetched before this view appears, but a refreshed
  // invitation can still arrive while it is on screen. Keep the right door
  // and the invited address in step with it.
  useEffect(() => {
    if (!invite) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    setTab(invite.needsSetup ? 'create' : 'signin');
    setSiEmail(invite.email);
    setCaEmail(invite.email);
    setCaName(friendlyNameFromEmail(invite.email));
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [invite]);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setSiError(null);
    if (!siEmail.trim() || !siPassword) {
      setSiError('Enter your email and password.');
      return;
    }
    setSiBusy(true);
    try {
      const user = await signIn(siEmail, siPassword);
      if (!user) {
        setSiError("That email or password doesn't match our records.");
        return;
      }
      onSignedIn(user);
    } catch (err) {
      setSiError(err instanceof Error ? err.message : 'Could not sign in. Please try again.');
    } finally {
      setSiBusy(false);
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setCaError(null);
    if (!caName.trim()) {
      setCaError('Please enter your name.');
      return;
    }
    if (!isValidEmail(caEmail)) {
      setCaError('Please enter a valid email address.');
      return;
    }
    if (caPassword.length < 8) {
      setCaError('Passwords need at least 8 characters.');
      return;
    }
    if (caPassword !== caConfirm) {
      setCaError('The passwords do not match.');
      return;
    }
    setCaBusy(true);
    try {
      if (invite?.needsSetup) {
        // The invitation already named this address and its access. Setting
        // the password accepts the invitation and signs the guest in.
        const user = await acceptInvite(invite.token, caName.trim(), caPassword);
        if (!user) {
          setCaError('The invitation could not be set up. Please try again.');
          return;
        }
        onSignedIn(user);
        return;
      }
      const user = await createAccount(caName, caEmail, caPassword);
      if (!user) {
        setCaError('The account was created, but the automatic sign-in failed. Please sign in by hand.');
        return;
      }
      onSignedIn(user);
    } catch (err) {
      setCaError(
        err instanceof Error
          ? err.message
          : invite?.needsSetup
            ? 'Could not set up the invitation. Please try again.'
            : 'Could not create the account. Please try again.'
      );
    } finally {
      setCaBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-accent/40 px-4 py-10">
      <div className="w-full max-w-md space-y-5">
        {/* Version 6.4.1 — the embedded-view escape hatch. Shown only when this
            page actually runs inside a frame: signing in there can fail when
            the browser refuses to keep the sign-in cookies, and the app's own
            tab never has that problem. */}
        {embedded && (
          <div className="rounded-lg border border-amber-500/40 bg-accent/60 p-4" role="note">
            <p className="text-sm font-medium">You are viewing the app inside a preview panel.</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Some browsers refuse to keep sign-in cookies here. If signing in fails, use your own tab — it always works.
            </p>
            <Button asChild variant="outline" size="sm" className="mt-2.5">
              <a href="/" target="_blank" rel="noopener noreferrer">
                Open in a new tab
              </a>
            </Button>
          </div>
        )}

        {/* Wordmark */}
        <div className="flex flex-col items-center gap-2.5 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
            <Scale className="h-6 w-6" aria-hidden />
          </span>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">MGG Drive</h1>
            <p className="mt-0.5 text-sm text-muted-foreground">Document management for modern chambers · Version {APP_VERSION}</p>
          </div>
        </div>

        <Card>
          <CardContent className="p-6">
            {invite?.needsSetup ? (
              <div className="mb-4 rounded-lg border border-primary/30 bg-accent/50 p-3.5" role="note">
                <p className="text-sm font-medium">
                  {invite.invitedBy
                    ? `${invite.invitedBy} invited you to ${invite.resourceLabel}.`
                    : `You were invited to ${invite.resourceLabel}.`}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Permission: {invite.permissionLabel || 'As invited'} · Expiry: {inviteExpiryLabel(invite.expiresAt)}.
                </p>
                {invite.message && <p className="mt-2 text-xs">Message: {invite.message}</p>}
              </div>
            ) : invite ? (
              <div className="mb-4 rounded-lg border bg-accent/50 p-3 text-sm" role="note">
                This invitation is already set up. Sign in to open it.
              </div>
            ) : null}

            {/* Google door — first, like every modern login page. While the
                status is being fetched the button is disabled and silent;
                when the server has no keys it explains what it needs. */}
            <Button
              type="button"
              variant="outline"
              className="w-full gap-2.5"
              disabled={googleReady !== true}
              onClick={() => startGoogleSignIn()}
            >
              {googleReady === null ? (
                <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden />
              ) : (
                <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden>
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1Z" />
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z" />
                  <path fill="#FBBC05" d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.18a11 11 0 0 0 0 9.88l3.66-2.84Z" />
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52Z" />
                </svg>
              )}
              {googleReady === true
                ? 'Continue with Google'
                : googleReady === false
                  ? 'Google sign-in needs server setup'
                  : 'Checking Google sign-in…'}
            </Button>
            {googleReady === false && (
              <p className="mt-2 text-center text-xs text-muted-foreground">
                Add AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET to .env to light this door up (README: &quot;Signing in with Google&quot;).
              </p>
            )}
            {googleNotice && (
              <p role="alert" className="mt-2 text-center text-sm text-destructive">
                {googleNotice}
              </p>
            )}

            <div className="relative my-5">
              <div className="absolute inset-0 flex items-center">
                <span className="w-full border-t" />
              </div>
              <div className="relative flex justify-center">
                <span className="bg-card px-2 text-xs uppercase tracking-wide text-muted-foreground">or</span>
              </div>
            </div>

            <Tabs value={tab} onValueChange={(value) => setTab(value as LoginTab)}>
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="signin">Sign in</TabsTrigger>
                <TabsTrigger value="create">Create account</TabsTrigger>
              </TabsList>

              <TabsContent value="signin" className="mt-4">
                <form onSubmit={handleSignIn} className="space-y-3.5" noValidate>
                  <div className="space-y-1.5">
                    <Label htmlFor="signin-email">Email</Label>
                    <Input
                      id="signin-email"
                      type="email"
                      autoComplete="email"
                      placeholder="you@mgg.co.ke"
                      value={siEmail}
                      onChange={(e) => setSiEmail(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="signin-password">Password</Label>
                    <Input
                      id="signin-password"
                      type="password"
                      autoComplete="current-password"
                      placeholder="Your password"
                      value={siPassword}
                      onChange={(e) => setSiPassword(e.target.value)}
                    />
                    {DEMO_MODE && (
                      <p className="text-xs text-muted-foreground">Demo accounts share the password mgg1234.</p>
                    )}
                  </div>
                  {siError && (
                    <p role="alert" className="text-sm text-destructive">
                      {siError}
                    </p>
                  )}
                  <Button type="submit" className="w-full" disabled={siBusy}>
                    {siBusy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                    Sign in
                  </Button>
                </form>
              </TabsContent>

              <TabsContent value="create" className="mt-4">
                <form onSubmit={handleCreateAccount} className="space-y-3.5" noValidate>
                  <div className="space-y-1.5">
                    <Label htmlFor="create-name">Full name</Label>
                    <Input
                      id="create-name"
                      autoComplete="name"
                      placeholder="Jane Wanjiru"
                      value={caName}
                      onChange={(e) => setCaName(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="create-email">Email</Label>
                    <Input
                      id="create-email"
                      type="email"
                      autoComplete="email"
                      placeholder="you@mgg.co.ke"
                      value={caEmail}
                      onChange={(e) => setCaEmail(e.target.value)}
                    />
                  </div>
                  <div className="grid gap-3.5 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="create-password">Password</Label>
                      <Input
                        id="create-password"
                        type="password"
                        autoComplete="new-password"
                        placeholder="At least 8 characters"
                        value={caPassword}
                        onChange={(e) => setCaPassword(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="create-confirm">Confirm password</Label>
                      <Input
                        id="create-confirm"
                        type="password"
                        autoComplete="new-password"
                        placeholder="Repeat password"
                        value={caConfirm}
                        onChange={(e) => setCaConfirm(e.target.value)}
                      />
                    </div>
                  </div>
                  {caError && (
                    <p role="alert" className="text-sm text-destructive">
                      {caError}
                    </p>
                  )}
                  <Button type="submit" className="w-full" disabled={caBusy}>
                    {caBusy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                    Create account
                  </Button>
                  <p className="text-center text-xs text-muted-foreground">New accounts join as Guests — they see only what is shared with them until promoted.</p>
                </form>
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>

        {/* The firm's front door for brand-new clients. */}
        <p className="text-center text-sm text-muted-foreground">
          New client of the firm?{" "}
          <a href="/intake" className="font-medium text-primary underline-offset-4 hover:underline">
            Start here — tell us about your matter
          </a>
        </p>
      </div>
    </div>
  );
}
