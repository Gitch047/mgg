'use client';

// INTAKE FORM — the public client-onboarding door (Version 6.5). A brand-new
// client describes their matter, attaches up to five documents (5 MB each)
// and chooses a password. The server creates the client, their first matter
// (with a reference number), their "Client Documents" folder, their Guest
// account, and the share that lets them see exactly that folder — nothing
// else. The success screen tells them their matter number and how to sign in.
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { CheckCircle2, FileText, Loader2, Paperclip, Scale, X } from 'lucide-react';
import { submitIntake } from '@/lib/mmg-api';
import { INTAKE_ACCEPT_ATTRIBUTE, INTAKE_TYPE_MESSAGE, isAllowedIntakeFile } from '@/lib/intake-files';

const MAX_FILES = 5;
const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB — the server's rule, mirrored here
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function formatSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

type Done = { reference: string; name: string; email: string };

export function IntakeForm() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [matterTitle, setMatterTitle] = useState('');
  const [details, setDetails] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFilesPicked = (list: FileList | null) => {
    if (!list) return;
    const picked = Array.from(list);
    if (picked.length > MAX_FILES) {
      setError(`Please attach at most ${MAX_FILES} documents.`);
      return;
    }
    const tooBig = picked.find((f) => f.size > MAX_FILE_BYTES);
    if (tooBig) {
      setError(`"${tooBig.name}" is larger than 5 MB. Please attach a smaller file.`);
      return;
    }
    // Version 6.13 — same allowlist the server enforces (see lib/intake-files).
    const badType = picked.find((f) => !isAllowedIntakeFile(f));
    if (badType) {
      setError(`"${badType.name}" ${INTAKE_TYPE_MESSAGE}`);
      return;
    }
    setError(null);
    setFiles(picked);
  };

  const clearFiles = () => {
    setFiles([]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) return setError('Please tell us your full name.');
    if (!EMAIL_PATTERN.test(email.trim())) return setError('Please enter a valid email address.');
    if (password.length < 8) return setError('Please choose a password of at least 8 characters.');
    if (password !== confirm) return setError('The passwords do not match.');
    if (!matterTitle.trim()) return setError('Please describe what you need help with.');

    setBusy(true);
    try {
      const form = new FormData();
      form.set('name', name.trim());
      form.set('email', email.trim());
      form.set('password', password);
      form.set('matterTitle', matterTitle.trim());
      if (details.trim()) form.set('details', details.trim());
      for (const file of files) form.append('files', file);
      const res = await submitIntake(form);
      setDone(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send the form. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  // ── The success screen: their matter number and the way in. ──────────────
  if (done) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-accent/40 px-4 py-10">
        <div className="w-full max-w-md space-y-5">
          <div className="flex flex-col items-center gap-2.5 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
              <Scale className="h-6 w-6" aria-hidden />
            </span>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">Welcome, {done.name}</h1>
              <p className="mt-0.5 text-sm text-muted-foreground">Your matter is open with the firm</p>
            </div>
          </div>
          <Card>
            <CardContent className="space-y-4 p-6 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-green-700" aria-hidden />
              <div>
                <p className="text-sm text-muted-foreground">Your matter number is</p>
                <p className="mt-1 font-mono text-2xl font-semibold tracking-tight">{done.reference}</p>
              </div>
              <p className="text-sm text-muted-foreground">
                Sign in at the app&apos;s home page with <span className="font-medium text-foreground">{done.email}</span> and
                the password you chose. You will see your own folder with the documents you attached — only you and the firm can see it.
              </p>
              <Button asChild className="w-full">
                <a href="/">Go to sign in</a>
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  // ── The form. ─────────────────────────────────────────────────────────────
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-accent/40 px-4 py-10">
      <div className="w-full max-w-lg space-y-5">
        <div className="flex flex-col items-center gap-2.5 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
            <Scale className="h-6 w-6" aria-hidden />
          </span>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Start your matter</h1>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Tell the firm what you need help with. Your documents land in your own folder, visible only to you and the firm.
            </p>
          </div>
        </div>

        <Card>
          <CardContent className="p-6">
            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="intake-name">Full name</Label>
                  <Input
                    id="intake-name"
                    autoComplete="name"
                    placeholder="Jane Wanjiru"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="intake-email">Email</Label>
                  <Input
                    id="intake-email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="intake-password">Choose a password</Label>
                  <Input
                    id="intake-password"
                    type="password"
                    autoComplete="new-password"
                    placeholder="At least 8 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="intake-confirm">Repeat the password</Label>
                  <Input
                    id="intake-confirm"
                    type="password"
                    autoComplete="new-password"
                    placeholder="Repeat password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="intake-title">What do you need help with?</Label>
                <Input
                  id="intake-title"
                  placeholder='e.g. "Land sale dispute" or "Employment contract review"'
                  value={matterTitle}
                  onChange={(e) => setMatterTitle(e.target.value)}
                  maxLength={140}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="intake-details">Tell us more (optional)</Label>
                <Textarea
                  id="intake-details"
                  rows={3}
                  placeholder="A short story of the situation: who is involved, what has happened so far, and what you would like to achieve."
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  maxLength={2000}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="intake-files">Attach documents (optional)</Label>
                <label
                  htmlFor="intake-files"
                  className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-6 text-sm text-muted-foreground transition-colors hover:border-primary/40 hover:bg-accent/40"
                >
                  <Paperclip className="h-4 w-4" aria-hidden />
                  {files.length === 0 ? 'Choose files — up to 5 documents, 5 MB each' : 'Choose different files'}
                </label>
                <input
                  ref={fileInputRef}
                  id="intake-files"
                  type="file"
                  multiple
                  accept={INTAKE_ACCEPT_ATTRIBUTE}
                  className="sr-only"
                  onChange={(e) => handleFilesPicked(e.target.files)}
                />
                {files.length > 0 && (
                  <ul className="space-y-1.5">
                    {files.map((file) => (
                      <li key={file.name} className="flex items-center gap-2 rounded-md border bg-card px-3 py-2 text-sm">
                        <FileText className="h-4 w-4 shrink-0 text-primary/70" aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{file.name}</span>
                        <Badge variant="outline" className="shrink-0 text-[10px] font-normal">
                          {formatSize(file.size)}
                        </Badge>
                        <button
                          type="button"
                          aria-label={`Remove ${file.name}`}
                          className="rounded p-0.5 text-muted-foreground hover:text-destructive"
                          onClick={() => {
                            const remaining = files.filter((f) => f !== file);
                            clearFiles();
                            const dt = new DataTransfer();
                            for (const f of remaining) dt.items.add(f);
                            if (fileInputRef.current && dt.files.length > 0) {
                              fileInputRef.current.files = dt.files;
                              setFiles(remaining);
                            }
                          }}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              <Button type="submit" className="w-full" disabled={busy}>
                {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                Open my matter
              </Button>
              <p className="text-center text-xs text-muted-foreground">
                Already have an account?{' '}
                <a href="/" className="font-medium text-primary underline-offset-4 hover:underline">
                  Sign in instead
                </a>
              </p>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
