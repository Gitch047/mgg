// scripts/test-agent-only.mjs — v6.35 regression gate.
// Usage: node scripts/test-agent-only.mjs http://localhost:3000
//
// Proves two things without spending provider quota:
//   1. /api/ai/gemini refuses provider actions that did not come from the
//      supervised AI legal workbench, while the applied audit receipt still
//      works and a marked job still reaches the ordinary validation gates.
//   2. The compiled client no longer ships the retired direct-AI entry points.
// The sign-in uses the seeded demo owner from npm run db:seed.

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const base = (process.argv[2] ?? 'http://localhost:3000').replace(/\/$/, '');
let failures = 0;
function report(name, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

const jar = new Set();
const absorb = (res) => {
  for (const cookie of res.headers.getSetCookie?.() ?? []) jar.add(cookie.split(';')[0]);
};
const cookieHeader = () => [...jar].join('; ');

// Anonymous provider calls are refused before anything else.
try {
  const res = await fetch(`${base}/api/ai/gemini`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'chat', documentId: 'probe', prompt: 'hello', viaAgent: true }),
  });
  report('anonymous provider call refused', res.status === 401, `HTTP ${res.status}`);
} catch (err) {
  report('anonymous provider call refused', false, err.message);
}

// Sign in through the real credentials door.
try {
  const csrfRes = await fetch(`${base}/api/auth/csrf`);
  absorb(csrfRes);
  const { csrfToken } = await csrfRes.json();
  const signIn = await fetch(`${base}/api/auth/callback/credentials`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader() },
    body: new URLSearchParams({
      csrfToken: csrfToken ?? '',
      email: 'gicharu.k@mgg.co.ke',
      password: 'mgg1234',
    }),
    redirect: 'manual',
  });
  absorb(signIn);
  report(
    'sign-in for agent gate probe',
    [...jar].some((c) => c.includes('session-token')),
    `HTTP ${signIn.status}`
  );
} catch (err) {
  report('sign-in for agent gate probe', false, err.message);
}

let documentId = '';
try {
  const res = await fetch(`${base}/api/bootstrap`, { headers: { cookie: cookieHeader() } });
  const boot = await res.json();
  const documents = (boot.clients ?? []).flatMap((client) => client.matters ?? []).flatMap((matter) => matter.documents ?? []);
  // A plain text document is needed for the validation-gate check; uploaded
  // files are refused earlier for having no extracted text.
  documentId =
    documents.find((doc) => !doc.isConfidential && !doc.fileName)?.id ??
    documents.find((doc) => !doc.isConfidential)?.id ??
    documents[0]?.id ??
    '';
  report('visible document for probe', Boolean(documentId), documentId ? `using ${documentId}` : 'bootstrap had no documents');
} catch (err) {
  report('visible document for probe', false, err.message);
}

async function post(body) {
  const res = await fetch(`${base}/api/ai/gemini`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: cookieHeader() },
    body: JSON.stringify(body),
  });
  const payload = await res.json().catch(() => ({}));
  return { status: res.status, payload };
}

try {
  const { status, payload } = await post({ action: 'chat', documentId, prompt: 'Any question', history: [] });
  report(
    'direct provider action refused without workbench marker',
    status === 403 && String(payload.error ?? '').includes('AI tasks must be run from the AI legal workbench'),
    `HTTP ${status}: ${payload.error ?? 'no error body'}`
  );
} catch (err) {
  report('direct provider action refused without workbench marker', false, err.message);
}

try {
  const { status, payload } = await post({ action: 'chat', documentId, prompt: '', viaAgent: true });
  report(
    'marked workbench action still meets ordinary validation',
    status === 400 && String(payload.error ?? '').includes('brief cannot be empty'),
    `HTTP ${status}: ${payload.error ?? 'no error body'}`
  );
} catch (err) {
  report('marked workbench action still meets ordinary validation', false, err.message);
}

try {
  const { status, payload } = await post({ action: 'applied', documentId, mode: 'approve', chars: 12 });
  report(
    'applied audit receipt still accepted',
    status === 200 && payload?.ok === true,
    `HTTP ${status}: ${JSON.stringify(payload)}`
  );
} catch (err) {
  report('applied audit receipt still accepted', false, err.message);
}

// The compiled client must not contain the old direct task entry points.
async function collectJs(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(
    entries.map((entry) => {
      const full = path.join(directory, entry.name);
      return entry.isDirectory() ? collectJs(full) : Promise.resolve(entry.name.endsWith('.js') ? [full] : []);
    })
  );
  return files.flat();
}

try {
  const chunks = path.join(process.cwd(), '.next', 'static', 'chunks');
  const files = await collectJs(chunks);
  const compiled = (await Promise.all(files.map((file) => readFile(file, 'utf8')))).join('\n');
  report('compiled client chunks found', files.length > 0, `${files.length} file(s)`);

  for (const label of [
    'AI legal workbench',
    'Review current matter',
    'Extract matter facts',
    'Find dates & deadlines',
    'Summarise document',
    'Summarise selection',
    'Draft legal document',
    'Draft agreement from matter',
    'Help me write',
    'Research legal question',
    'Refine selection',
    'Ask a question',
  ]) {
    report(`workbench task shipped: ${label}`, compiled.includes(label));
  }

  for (const label of [
    'Chat with this document',
    'Clear chat',
    'Regenerate',
    'Ctrl+Alt+W',
    'Ctrl+Alt+R',
    'Ctrl+Alt+A',
    'Ctrl+Alt+S',
    'Ctrl+Alt+C',
  ]) {
    report(`direct AI entry removed: ${label}`, !compiled.includes(label));
  }
} catch (err) {
  report('compiled client scan', false, err.message);
}

console.log(failures === 0 ? 'RESULT: ALL AGENT-ONLY CHECKS PASSED' : `RESULT: ${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
