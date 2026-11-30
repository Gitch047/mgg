// Version 6.41 feature-state screenshots for the training deck: the matter fee
// estimate, billing defaults, Idd/Eid yearly check, and the Recycle Bin legal
// hold / Secure Bin controls. Run with `npm run dev` already running.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { mouseClickButton, mouseClickText, openBrowser, pressKey } from './training-cdp.mjs';

const BASE = process.env.BASE || 'http://localhost:3000';
const OUT = resolve('training/screenshots');
mkdirSync(OUT, { recursive: true });

const db = new PrismaClient();
const stamp = Date.now();
const batchLabel = `V6.41 training hold ${stamp}`;
const holdReason = `Training screenshot hold ${stamp}`;
const captured = [];
const failed = [];
let batchId = null;
const page = await openBrowser({ width: 1440, height: 900 });

async function shot(name) {
  writeFileSync(resolve(OUT, `${name}.png`), await page.screenshot());
  captured.push(name);
  console.log(`SHOT  ${name}`);
}

async function step(label, fn) {
  try {
    await fn();
    console.log(`OK    ${label}`);
  } catch (error) {
    failed.push(label);
    console.log(`SKIP  ${label} — ${String(error?.message).slice(0, 180)}`);
  }
}

async function home() {
  await page.goto(`${BASE}/`);
  await page.waitFor('document.body.innerText.includes("Upload")', 20000);
}

// Click a real button inside the smallest card that contains a known label.
// This keeps a batch-specific action tied to its own row when the bin has
// more than one batch.
async function clickButtonNear(page, anchor, label) {
  const info = await page.evaluate(`(() => {
    const anchor = ${JSON.stringify(anchor)}.toLowerCase();
    const label = ${JSON.stringify(label)}.toLowerCase();
    const candidates = Array.from(document.querySelectorAll('div,article,li')).filter((el) => {
      const text = (el.innerText || '').toLowerCase();
      return text.includes(anchor) && Array.from(el.querySelectorAll('button')).some((b) =>
        (b.innerText || '').trim().toLowerCase().startsWith(label));
    }).sort((a, b) => (a.innerText || '').length - (b.innerText || '').length);
    const card = candidates[0];
    const btn = card && Array.from(card.querySelectorAll('button')).find((b) =>
      (b.innerText || '').trim().toLowerCase().startsWith(label));
    if (!btn) return null;
    const r = btn.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), text: btn.innerText.slice(0, 80) };
  })()`);
  if (!info) throw new Error(`button "${label}" not found near "${anchor}"`);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: info.x, y: info.y });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: info.x, y: info.y, button: 'left', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: info.x, y: info.y, button: 'left', clickCount: 1 });
  await page.sleep(350);
  return info;
}

// Radix menu items answer pointer events, not synthetic .click(). Click the
// visible text at its real screen position so onSelect fires.
async function mouseClickVisibleText(page, label) {
  const info = await page.evaluate(`(() => {
    const wanted = ${JSON.stringify(label)}.toLowerCase();
    const nodes = Array.from(document.querySelectorAll('button,a,[role="menuitem"],span,div')).filter((el) => {
      const text = (el.innerText || '').trim().toLowerCase();
      if (!text || text.length > 90 || !text.startsWith(wanted)) return false;
      const r = el.getBoundingClientRect();
      return r.width > 2 && r.height > 2 && getComputedStyle(el).visibility !== 'hidden';
    }).sort((a, b) => (a.innerText || '').length - (b.innerText || '').length);
    const el = nodes[0];
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(Math.min(r.left + r.width / 2, window.innerWidth - 8)), y: Math.round(r.top + r.height / 2), text: el.innerText.slice(0, 80) };
  })()`);
  if (!info) throw new Error(`visible text "${label}" not found`);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: info.x, y: info.y });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: info.x, y: info.y, button: 'left', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: info.x, y: info.y, button: 'left', clickCount: 1 });
  await page.sleep(350);
  return info;
}

async function fillReason(value) {
  await page.evaluate(`(() => {
    const input = document.getElementById('legal-hold-reason');
    if (!input) throw new Error('legal hold reason field missing');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return input.value;
  })()`);
  await page.sleep(200);
}

try {
  const owner = await db.user.findUnique({ where: { email: 'gicharu.k@mgg.co.ke' }, select: { id: true, name: true } });
  if (!owner) throw new Error('seeded owner not found');
  const batch = await db.recycleBatch.create({
    data: {
      kind: 'DOCUMENT',
      label: batchLabel,
      context: 'Training screenshot — normal delete awaiting review',
      deletedByName: owner.name,
      deletedById: owner.id,
      deletedAt: new Date(),
      docCount: 1,
    },
  });
  batchId = batch.id;

  await page.goto(`${BASE}/`);
  await page.evaluate(`(async () => {
    const csrf = await (await fetch('/api/auth/csrf', { cache: 'no-store' })).json();
    await fetch('/api/auth/callback/credentials', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-auth-return-redirect': '1' },
      body: new URLSearchParams({
        email: 'gicharu.k@mgg.co.ke', password: 'mgg1234',
        csrfToken: csrf.csrfToken, callbackUrl: location.origin + '/', json: 'true',
      }),
    });
  })()`);
  await home();

  await step('matter fee estimate', async () => {
    // The matter menu sits in the breadcrumb layer, not on the client wall.
    await mouseClickText(page, ['Riverbend Supplies Limited']);
    await page.waitFor('document.body.innerText.includes("Subfolders")', 10000);
    await mouseClickText(page, ['Evidence']);
    await page.waitFor('document.body.innerText.includes("Supply Agreement")', 10000);
    const hit = await mouseClickButton(page, ['Actions for matter']);
    if (!hit) throw new Error('matter actions button not found');
    await mouseClickVisibleText(page, 'Fees / Estimate');
    await page.waitFor('document.body.innerText.includes("Fees / Estimate —")', 15000);
    await page.waitFor('document.body.innerText.includes("Opening matter details")', 15000);
    if ((await page.evaluate('document.body.innerText.includes("Save details")'))) {
      await mouseClickButton(page, ['Save details']);
      await page.sleep(600);
    }
    if ((await page.evaluate('document.body.innerText.includes("Refresh estimate")'))) {
      await mouseClickButton(page, ['Refresh estimate']);
      await page.sleep(900);
    }
    await shot('52-matter-fees');
    await pressKey(page, 'Escape', 'Escape');
  });

  await step('billing defaults', async () => {
    await page.goto(`${BASE}/`);
    await page.waitFor('document.body.innerText.includes("Billing defaults")', 15000);
    const hit = await mouseClickButton(page, ['Billing defaults']);
    if (!hit) throw new Error('billing defaults nav button not found');
    await page.waitFor('document.body.innerText.includes("Versioned department + event-type figures")', 15000);
    await shot('53-billing-defaults');
  });

  await step('Idd / Eid yearly check', async () => {
    const hit = await mouseClickButton(page, ['Idd / Eid check']);
    if (!hit) throw new Error('Idd / Eid nav button not found');
    await page.waitFor('document.body.innerText.includes("Idd / Eid yearly check")', 15000);
    await shot('54-holiday-check');
  });

  await step('Recycle Bin controls', async () => {
    const hit = await mouseClickButton(page, ['Recycle Bin']);
    if (!hit) throw new Error('Recycle Bin nav button not found');
    await page.waitFor(`document.body.innerText.includes(${JSON.stringify(batchLabel)})`, 15000);
    await shot('55-recycle-controls');
  });

  await step('legal hold reason dialog', async () => {
    await clickButtonNear(page, batchLabel, 'Legal hold');
    await page.waitFor('document.body.innerText.includes("Reason for the legal hold")', 10000);
    await fillReason(holdReason);
    await shot('56-legal-hold-dialog');
  });

  await step('legal hold badge', async () => {
    const hit = await mouseClickButton(page, ['Place hold']);
    if (!hit) throw new Error('Place hold button not found');
    await page.waitFor('document.body.innerText.includes("Legal hold — deletion blocked")', 15000);
    await shot('57-legal-hold-badge');
  });
} finally {
  page.close();
  if (batchId) {
    await db.legalHold.deleteMany({ where: { targetId: batchId } });
    await db.recycleBatch.deleteMany({ where: { id: batchId } });
  }
  await db.auditEntry.deleteMany({ where: { targetTitle: { contains: String(stamp) } } });
  await db.$disconnect();
}

console.log(`\nCaptured ${captured.length} v6.41 screenshot(s).`);
if (failed.length) console.log(`Skipped steps: ${failed.join(', ')}`);
if (failed.length) process.exitCode = 1;
