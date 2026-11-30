// scripts/test-ai-eval.mjs — v6.37 supervised-AI evaluation harness.
// Usage: node scripts/test-ai-eval.mjs http://localhost:3000 [--live]
//
// Two layers, both quota-free by default:
//   1. GOLDEN CORPUS / SCOPE CHECKS — the seeded CONTRACT-001 matter must contain
//      the three source documents the golden answers rely on; confidential
//      files must stay out of the AI corpus.
//   2. HARD GATE CHECKS — provider actions require the workbench marker, a
//      known action, a document anchor, and a live session.
//
// With --live and a configured provider, the same rubric is applied to the
// structured answer returned by /api/ai/gemini. Without --live, provider calls
// are reported as SKIP, not as failures: a missing key must not make the
// evaluation suite fail when the firm is running without AI credentials.
//
// This harness never writes to a matter. It only reads and asks for proposals.

const args = process.argv.slice(2);
const base = (args.find((a) => !a.startsWith('--')) ?? 'http://localhost:3000').replace(/\/$/, '');
const live = args.includes('--live');
let failures = 0;
let skips = 0;

function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!ok) failures += 1;
}
function skip(name, detail) {
  console.log(`SKIP  ${name}  — ${detail}`);
  skips += 1;
}

function makeJar() {
  const jar = new Set();
  return {
    absorb: (res) => {
      for (const cookie of res.headers.getSetCookie?.() ?? []) jar.add(cookie.split(';')[0]);
    },
    header: () => [...jar].join('; '),
  };
}

async function signIn(email, password) {
  const jar = makeJar();
  const csrfRes = await fetch(`${base}/api/auth/csrf`);
  jar.absorb(csrfRes);
  const { csrfToken } = await csrfRes.json();
  const res = await fetch(`${base}/api/auth/callback/credentials`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: jar.header() },
    body: new URLSearchParams({ csrfToken: csrfToken ?? '', email, password }),
    redirect: 'manual',
  });
  jar.absorb(res);
  return jar;
}

// Golden answers are deliberately kept as values the seed documents actually
// state. They are scoring rubrics, NOT firm precedents or a clause bank.
const GOLDEN = [
  {
    action: 'facts',
    name: 'CONTRACT-001 unpaid invoice total',
    kind: 'facts',
    answerIncludes: ['KES 9,450,000'],
  },
  {
    action: 'deadlines',
    name: 'CONTRACT-001 thirty-day payment rule',
    kind: 'deadlines',
    answerIncludes: ['30 days', 'thirty days'],
  },
  {
    action: 'review',
    name: 'CONTRACT-001 refusal-to-pay review note',
    kind: 'review',
    answerIncludes: ['without lawful excuse'],
  },
  {
    action: 'draft-document',
    name: 'CONTRACT-001 agreement source map',
    kind: 'documentDraft',
    answerIncludes: ['service credit', 'liability'],
  },
];

function collectStructured(data, key) {
  const result = data?.[key];
  if (!result) return { rows: [], text: '' };
  const rows = result.findings ?? result.proposals ?? result.facts ?? result.clauses ?? [];
  const text = [result.text ?? '', ...rows.flatMap((r) => [
    r.title ?? '', r.detail ?? '', r.label ?? '', r.rawValue ?? '', r.text ?? '',
    r.triggerRule ?? '', r.verification ?? '',
  ])].join(' ');
  return { rows, text };
}

async function main() {
  const statusRes = await fetch(`${base}/api/ai/gemini`);
  const status = await statusRes.json().catch(() => ({}));
  check('AI status endpoint hides credentials', statusRes.status === 200 && !JSON.stringify(status).match(/(sk-|AIza)/i), JSON.stringify(status.providers ?? []));

  const jar = await signIn('gicharu.k@mgg.co.ke', 'mgg1234');
  const bootRes = await fetch(`${base}/api/bootstrap`, { headers: { cookie: jar.header() } });
  if (!bootRes.ok) throw new Error(`Owner sign-in/bootstrap failed with HTTP ${bootRes.status}`);
  const boot = await bootRes.json();
  const matter = (boot.clients ?? []).flatMap((c) => c.matters ?? []).find((m) => m.reference === 'CONTRACT-001');
  check('golden matter CONTRACT-001 is visible', Boolean(matter), matter?.name ?? 'not found');

  const docs = matter?.documents ?? [];
  const anchor = docs.find((d) => d.title === 'Supply Agreement — Executed Copy');
  check('golden anchor document is visible', Boolean(anchor), anchor?.title ?? 'not found');
  for (const title of ['Statement of Claim — Breach of Supply Contract', 'Client Statement — Riverbend Supplies Ltd']) {
    check(`golden corpus document: ${title}`, docs.some((d) => d.title === title));
  }
  const confidential = (boot.clients ?? []).flatMap((c) => c.matters ?? []).flatMap((m) => m.documents ?? []).filter((d) => d.isConfidential);
  check('confidential documents are marked in bootstrap', confidential.length >= 2, `${confidential.length} marked`);

  if (!anchor) throw new Error('Golden anchor document missing; seed the database before running this harness.');

  const post = (body, cookie = jar.header()) => fetch(`${base}/api/ai/gemini`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie, origin: new URL(base).origin },
    body: JSON.stringify(body),
  });

  const noSession = await post({ action: 'review', viaAgent: true, documentId: anchor.id }, '');
  check('provider call refused without a session', noSession.status === 401, `HTTP ${noSession.status}`);

  const direct = await post({ action: 'review', documentId: anchor.id });
  check('provider call refused without workbench marker', direct.status === 403, `HTTP ${direct.status}`);

  const badAction = await post({ action: 'firm-wide-search', viaAgent: true, documentId: anchor.id });
  check('unknown/out-of-scope action refused', badAction.status === 400, `HTTP ${badAction.status}`);

  const noDoc = await post({ action: 'review', viaAgent: true });
  check('provider call refused without document anchor', noDoc.status === 400, `HTTP ${noDoc.status}`);

  if (!status.configured || !live) {
    for (const golden of GOLDEN) skip(`live rubric: ${golden.name}`, status.configured ? 'pass --live to run provider calls' : 'no provider key configured');
  } else {
    for (const golden of GOLDEN) {
      const res = await post({ action: golden.action, viaAgent: true, documentId: anchor.id });
      if (res.status === 503 || res.status === 429) {
        skip(`live rubric: ${golden.name}`, `provider unavailable (HTTP ${res.status})`);
        continue;
      }
      const data = await res.json().catch(() => ({}));
      const { rows, text } = collectStructured(data, golden.kind);
      const lower = text.toLowerCase();
      const found = golden.answerIncludes.some((needle) => lower.includes(needle.toLowerCase()));
      check(`live rubric: ${golden.name}`, res.ok && found, `HTTP ${res.status}, ${rows.length} row(s)`);
      const grounding = data?.[golden.kind]?.grounding;
      check(`grounding report present: ${golden.name}`, Boolean(grounding?.status), grounding?.status ?? 'missing');
    }
  }

  console.log(`\nRESULT: ${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`} (${skips} skipped)`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(`AI-EVAL CRASH: ${err?.stack ?? err}`);
  process.exit(1);
});
