'use client';

// /setup — the FIRST-RUN ADMIN WIZARD (Version 6.17).
// A fresh server has nobody to promote anybody, so the app mints its own
// supreme account here — exactly once. The page asks for:
//   1. the SETUP_TOKEN (lives in the server's .env / boot console — proves
//      the person filling the form controls the server, not just the URL);
//   2. the administrator's name, email and a strong password (12+ chars).
// When the server already has an admin, the wizard says so and links to the
// sign-in page — the route can never be reused to take an existing server.
// Two-factor authentication arrives in the next release; the wizard is shaped
// so the step slots in without touching this flow again.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Loader2, ShieldCheck, KeyRound } from 'lucide-react';

type Stage = 'checking' | 'needed' | 'done' | 'closed';

export default function SetupPage() {
  const [stage, setStage] = useState<Stage>('checking');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adminName, setAdminName] = useState('');

  // Step fields
  const [setupToken, setSetupToken] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');

  useEffect(() => {
    void fetch('/api/setup')
      .then((r) => r.json())
      .then((data: { needed?: boolean }) => setStage(data.needed ? 'needed' : 'closed'))
      .catch(() => setStage('closed'));
  }, []);

  const passwordOk = password.length >= 12;
  const canSubmit =
    stage === 'needed' && !busy && setupToken.trim().length > 0 && name.trim().length > 0 && email.includes('@') && passwordOk && password === confirm;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ setupToken: setupToken.trim(), name: name.trim(), email: email.trim(), password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === 'string' ? data.error : 'The setup could not be completed. Try again.');
        return;
      }
      setAdminName(data.user?.name ?? 'Administrator');
      setStage('done');
    } catch {
      setError('The setup could not be completed. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-dvh items-center justify-center bg-muted/40 p-6">
      <div className="w-full max-w-md rounded-2xl border bg-card p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10">
            <ShieldCheck className="h-5 w-5 text-primary" />
          </span>
          <div>
            <h1 className="text-lg font-semibold leading-tight">Server setup</h1>
            <p className="text-xs text-muted-foreground">First-run administrator wizard</p>
          </div>
        </div>

        {stage === 'checking' && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Checking this server…
          </p>
        )}

        {stage === 'closed' && (
          <div className="space-y-3 text-sm">
            <p className="font-medium">Setup is complete.</p>
            <p className="text-muted-foreground">This server already has an administrator account, so the wizard is closed for good. Sign in as usual.</p>
            <Button asChild className="w-full">
              <Link href="/">Go to sign in</Link>
            </Button>
          </div>
        )}

        {stage === 'done' && (
          <div className="space-y-3 text-sm">
            <p className="flex items-center gap-2 font-medium">
              <ShieldCheck className="h-4 w-4 text-primary" /> Administrator created — welcome, {adminName}.
            </p>
            <p className="text-muted-foreground">
              This account sees every document (confidential ones included) and answers to nobody but itself. Keep its password safe; keep the setup token private. Sign in to begin.
            </p>
            <Button asChild className="w-full">
              <Link href="/">Go to sign in</Link>
            </Button>
          </div>
        )}

        {stage === 'needed' && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              This server has no administrator yet. Create the one account that sees everything — it is used to assign access levels to everyone else. This page closes the moment the account exists.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="setup-token">Setup token</Label>
              <Input
                id="setup-token"
                value={setupToken}
                onChange={(e) => setSetupToken(e.target.value)}
                placeholder="from the server console or .env (SETUP_TOKEN)"
                autoComplete="off"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="setup-name">Administrator name</Label>
              <Input id="setup-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. MGG Administrator" autoComplete="off" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="setup-email">Administrator email</Label>
              <Input id="setup-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="admin@mgg.co.ke" autoComplete="off" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="setup-password">Password (12+ characters)</Label>
              <Input id="setup-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
              {password.length > 0 && !passwordOk && <p className="text-xs text-amber-700">At least 12 characters — this account outranks every owner.</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="setup-confirm">Confirm password</Label>
              <Input id="setup-confirm" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
              {confirm.length > 0 && confirm !== password && <p className="text-xs text-amber-700">The two passwords do not match yet.</p>}
            </div>
            {error && <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">{error}</p>}
            <Button onClick={() => void submit()} disabled={!canSubmit} className="w-full gap-2">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
              Create the administrator
            </Button>
            <p className="text-center text-xs text-muted-foreground">
              Already set up?{' '}
              <Link href="/" className="underline underline-offset-2">
                Sign in instead
              </Link>
            </p>
          </div>
        )}
      </div>
    </main>
  );
}
