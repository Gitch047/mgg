// Version 6.41 smoke test — versioned billing defaults and the approval gate.
// Run with `npm run dev` already running: node scripts/smoke-v641-billing-defaults.mjs
//
// It checks that defaults are cited and manager-maintained, that only the active
// set prices a draft, that the draft carries the citation into Billing, and that
// one human approval posts exactly one ClientExpense with the receipt amount.
import { PrismaClient } from '@prisma/client';

const base = 'http://localhost:3000';
const db = new PrismaClient();
const stamp = Date.now();
const setNameA = `V6.41 billing smoke set A ${stamp}`;
const setNameB = `V6.41 billing smoke set B ${stamp}`;
const clientName = `V6.41 billing smoke client ${stamp}`;
const eventTitle = `V6.41 billing smoke hearing ${stamp}`;
const citation = `Smoke primary source ${stamp} · paragraph 7`;
let failures = 0;

function report(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

async function signIn(email) {
  const jar = new Set();
  const absorb = (res) => {
    for (const cookie of res.headers.getSetCookie?.() ?? []) jar.add(cookie.split(';')[0]);
  };
  const cookie = () => [...jar].join('; ');
  const csrfRes = await fetch(`${base}/api/auth/csrf`);
  absorb(csrfRes);
  const { csrfToken } = await csrfRes.json();
  const signInRes = await fetch(`${base}/api/auth/callback/credentials`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookie() },
    body: new URLSearchParams({ csrfToken, email, password: 'mgg1234' }),
    redirect: 'manual',
  });
  absorb(signInRes);
  const meRes = await fetch(`${base}/api/auth/me`, { headers: { cookie: cookie() } });
  const me = (await meRes.json().catch(() => ({}))).user ?? null;
  return { cookie: cookie(), me };
}

function api(client, path, options = {}) {
  const headers = { ...(options.headers ?? {}) };
  if (client.cookie) headers.cookie = client.cookie;
  if (client.me?.id) headers['x-mmg-user'] = client.me.id;
  return fetch(`${base}${path}`, { ...options, headers }).then(async (res) => ({
    res,
    data: await res.json().catch(() => ({})),
  }));
}

const owner = await signIn('gicharu.k@mgg.co.ke');
report('owner signs in', Boolean(owner.me), owner.me?.email ?? 'none');

const manager = await db.user.create({
  data: { name: `V6.41 Billing Manager ${stamp}`, email: `v641-billing-manager-${stamp}@mgg.co.ke`, role: 4, isClient: false },
});
const editor = await db.user.create({
  data: { name: `V6.41 Billing Editor ${stamp}`, email: `v641-billing-editor-${stamp}@mgg.co.ke`, role: 3, isClient: false },
});
const managerClient = { me: manager };
const editorClient = { me: editor };

// 1. Reading is a staff view; maintaining the table is a management job.
const readAsEditor = await api(editorClient, '/api/billing/rules');
report(
  'staff can read cited billing defaults',
  readAsEditor.res.ok && readAsEditor.data.canManage === false,
  `HTTP ${readAsEditor.res.status} · canManage ${readAsEditor.data.canManage}`
);
report(
  'defaults use real diary event types',
  (readAsEditor.data.eventTypes ?? []).includes('COURT_HEARING') &&
    !(readAsEditor.data.eventTypes ?? []).includes('LAND_REGISTRY'),
  JSON.stringify(readAsEditor.data.eventTypes ?? [])
);
const editorWrite = await api(editorClient, '/api/billing/rules', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ kind: 'RULE_SET', name: 'No', version: 'no' }),
});
report('editor cannot maintain billing defaults', editorWrite.res.status === 403, `HTTP ${editorWrite.res.status}`);

// 2. Exactly one active set: a draft must never choose between versions.
const setA = await api(managerClient, '/api/billing/rules', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    kind: 'RULE_SET',
    name: setNameA,
    version: `smoke-a-${stamp}`,
    source: 'Smoke source A — not a legal quotation',
    active: true,
  }),
});
report('manager creates an active default set', setA.res.ok && setA.data.ruleSet?.active === true, setA.data.error ?? 'none');

const setB = await api(managerClient, '/api/billing/rules', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    kind: 'RULE_SET',
    name: setNameB,
    version: `smoke-b-${stamp}`,
    source: 'Smoke source B — not a legal quotation',
    active: true,
  }),
});
const setARow = setA.data.ruleSet?.id ? await db.billingRuleSet.findUnique({ where: { id: setA.data.ruleSet.id } }) : null;
report(
  'only one rule set stays active',
  setB.res.ok && setB.data.ruleSet?.active === true && setARow?.active === false,
  `A ${setARow?.active} · B ${setB.data.ruleSet?.active}`
);

const department = await db.department.findFirst({ where: { name: 'Litigation' } });
report('litigation department exists for the rule', Boolean(department), department?.name ?? 'none');

const rule = await api(managerClient, '/api/billing/rules', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    kind: 'RULE',
    ruleSetId: setB.data.ruleSet?.id,
    departmentId: department?.id,
    eventType: 'COURT_HEARING',
    expenseType: 'COURT_FILING',
    defaultAmount: 1500,
    source: 'Smoke source B — not a legal quotation',
    citation,
  }),
});
report('manager adds a cited event-type default', rule.res.ok && rule.data.rule?.defaultAmount === 1500, rule.data.error ?? 'none');

const duplicate = await api(managerClient, '/api/billing/rules', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    kind: 'RULE',
    ruleSetId: setB.data.ruleSet?.id,
    departmentId: department?.id,
    eventType: 'COURT_HEARING',
    expenseType: 'COURT_FILING',
    defaultAmount: 99,
  }),
});
report('duplicate department + event type is refused', duplicate.res.status === 409, `HTTP ${duplicate.res.status}`);

const badType = await api(managerClient, '/api/billing/rules', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    kind: 'RULE',
    ruleSetId: setB.data.ruleSet?.id,
    eventType: 'LAND_REGISTRY',
    expenseType: 'ADMINISTRATIVE',
    defaultAmount: 99,
  }),
});
report('old seed labels are not valid event types', badType.res.status === 400, `HTTP ${badType.res.status}`);

const patchedRule = await api(managerClient, `/api/billing/rules/${rule.data.rule?.id ?? 'none'}`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ kind: 'RULE', defaultAmount: 1800, citation }),
});
const ruleRow = rule.data.rule?.id ? await db.billingRule.findUnique({ where: { id: rule.data.rule.id } }) : null;
report(
  'default amount and citation can be maintained',
  patchedRule.res.ok && ruleRow?.defaultAmount === 1800 && ruleRow?.citation === citation,
  `KES ${ruleRow?.defaultAmount ?? 'none'}`
);

const audits = await db.auditEntry.findMany({
  where: {
    action: { in: ['BILLING_DEFAULT_SET_CREATED', 'BILLING_DEFAULT_RULE_CREATED', 'BILLING_DEFAULT_RULE_UPDATED'] },
    targetTitle: { contains: String(stamp) },
  },
  select: { action: true },
});
report(
  'default changes are audited',
  ['BILLING_DEFAULT_SET_CREATED', 'BILLING_DEFAULT_RULE_CREATED', 'BILLING_DEFAULT_RULE_UPDATED'].every((action) =>
    audits.some((entry) => entry.action === action)
  ),
  `${audits.length} audit rows`
);

// 3. Completing a calendar date proposes a draft from the ACTIVE set only.
const client = await db.client.create({ data: { name: clientName } });
const date = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
const createdEvent = await api(owner, '/api/calendar-events', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    title: eventTitle,
    date,
    clientId: client.id,
    kind: 'ACTUAL',
    eventType: 'COURT_HEARING',
    departmentId: department?.id,
    assignedToId: owner.me?.id,
  }),
});
const eventId = createdEvent.data.event?.id ?? null;
report('court hearing date is created with an event type', createdEvent.res.ok && Boolean(eventId), createdEvent.data.error ?? eventId ?? 'none');

const completed = eventId
  ? await api(owner, `/api/calendar-events/${eventId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'COMPLETED' }),
    })
  : null;
report('completing the date is accepted', Boolean(completed?.res.ok), completed?.data.error ?? `HTTP ${completed?.res.status ?? 'none'}`);

const draft = eventId ? await db.draftCharge.findFirst({ where: { calendarEventId: eventId } }) : null;
report(
  'active cited default prices the draft',
  Boolean(draft) && draft?.amount === 1800 && draft?.expenseType === 'COURT_FILING',
  `KES ${draft?.amount ?? 'none'} · ${draft?.expenseType ?? 'none'}`
);
report(
  'draft carries the rule-set citation into Billing',
  Boolean(draft?.note?.includes(setNameB) && draft?.note?.includes(citation)),
  String(draft?.note ?? 'no note')
);

// 4. A human decides, and the receipt overrides the default exactly once.
const approved = draft
  ? await api(owner, '/api/billing/draft-charges', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: draft.id, action: 'APPROVE', receiptAmount: 1950 }),
    })
  : null;
report('manager/owner approves the draft', Boolean(approved?.res.ok && approved?.data.charge?.status === 'APPROVED'), approved?.data.error ?? 'none');

const expenses = await db.clientExpense.findMany({ where: { clientId: client.id, description: { contains: citation } } });
report(
  'one real ClientExpense is posted with the receipt amount',
  expenses.length === 1 && expenses[0].amount === 1950,
  `${expenses.length} expense(s) · KES ${expenses[0]?.amount ?? 'none'}`
);
report('approval keeps the citation on the ledger', Boolean(expenses[0]?.description?.includes(citation)), String(expenses[0]?.description ?? 'none'));

const decidedDraft = draft ? await db.draftCharge.findUnique({ where: { id: draft.id } }) : null;
report(
  'draft amount follows the receipt and stays approved',
  decidedDraft?.status === 'APPROVED' && decidedDraft?.amount === 1950 && Boolean(decidedDraft.postedExpenseId),
  `${decidedDraft?.status ?? 'none'} · KES ${decidedDraft?.amount ?? 'none'}`
);

const retry = draft
  ? await api(owner, '/api/billing/draft-charges', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: draft.id, action: 'APPROVE', receiptAmount: 1 }),
    })
  : null;
report('a second approval cannot post a second charge', retry?.res.status === 409, `HTTP ${retry?.res.status ?? 'none'}`);

const decisionAudit = await db.auditEntry.findFirst({ where: { action: 'DRAFT_CHARGE_APPROVED', targetTitle: eventTitle } });
report(
  'approval decision is audited',
  Boolean(decisionAudit?.detail?.includes('receipt KES 1950')),
  String(decisionAudit?.detail ?? 'none').slice(0, 120)
);

// Cleanup: leave the seeded starter set active for the next run.
if (expenses.length) await db.clientExpense.deleteMany({ where: { id: { in: expenses.map((expense) => expense.id) } } });
if (draft?.id) await db.draftCharge.deleteMany({ where: { id: draft.id } });
if (eventId) await db.calendarEvent.deleteMany({ where: { id: eventId } });
await db.client.delete({ where: { id: client.id } });
const setIds = [setA.data.ruleSet?.id, setB.data.ruleSet?.id].filter(Boolean);
if (setIds.length) await db.billingRuleSet.deleteMany({ where: { id: { in: setIds } } });
const starter = await db.billingRuleSet.findFirst({ where: { name: 'MGG starter billing defaults' } });
if (starter) await db.billingRuleSet.update({ where: { id: starter.id }, data: { active: true } });
await db.user.deleteMany({ where: { id: { in: [manager.id, editor.id] } } });
await db.auditEntry.deleteMany({ where: { targetTitle: { contains: String(stamp) } } });
await db.notification.deleteMany({ where: { message: { contains: String(stamp) } } });

console.log(failures === 0 ? 'RESULT: ALL CHECKS PASSED' : `RESULT: ${failures} CHECK(S) FAILED`);
await db.$disconnect();
process.exit(failures === 0 ? 0 : 1);
