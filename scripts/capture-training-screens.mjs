// scripts/capture-training-screens.mjs — capture real screenshots of every
// MGG feature from the running production build, using headless Chrome.
// Usage: node scripts/capture-training-screens.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { clickText, mouseClickButton, mouseClickRail, mouseClickText, openBrowser, pressKey } from './training-cdp.mjs';

const BASE = process.env.BASE || 'http://localhost:3000';
const OUT = resolve('training/screenshots');
mkdirSync(OUT, { recursive: true });

const captured = [];
const failed = [];

async function shot(page, name) {
  const buffer = await page.screenshot();
  writeFileSync(resolve(OUT, `${name}.png`), buffer);
  captured.push(name);
  console.log(`SHOT  ${name}`);
}

async function step(label, fn) {
  try {
    await fn();
    console.log(`OK    ${label}`);
  } catch (error) {
    failed.push(label);
    console.log(`SKIP  ${label} — ${String(error.message).slice(0, 160)}`);
  }
}

async function closeOverlay(page) {
  await pressKey(page, 'Escape', 'Escape');
  await mouseClickButton(page, ['Close', 'Cancel']).catch(() => null);
}

async function login(page, email) {
  await page.goto(`${BASE}/`);
  const status = await page.evaluate(`(async () => {
    const csrf = await (await fetch('/api/auth/csrf', { cache: 'no-store' })).json();
    const res = await fetch('/api/auth/callback/credentials', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-auth-return-redirect': '1' },
      body: new URLSearchParams({
        email: ${JSON.stringify(email)}, password: 'mgg1234',
        csrfToken: csrf.csrfToken, callbackUrl: location.origin + '/', json: 'true',
      }),
    });
    return res.status;
  })()`);
  if (status !== 200) throw new Error(`login returned ${status}`);
  await page.goto(`${BASE}/`);
  // Guests have no Upload button, so the session API is the readiness signal.
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const me = await page.evaluate(`(async () => {
      const res = await fetch('/api/auth/me');
      return res.ok ? (await res.json()).user?.email : null;
    })()`).catch(() => null);
    if (me === email) break;
    await page.sleep(200);
  }
  await page.waitFor('!document.body.innerText.includes("Continue with Google")', 15000);
}

async function home(page) {
  await page.goto(`${BASE}/`);
  await page.waitFor('document.body.innerText.includes("Upload")', 20000);
}

async function typeSearch(page, text) {
  const ok = await page.evaluate(`(() => {
    const input = document.querySelector('input[placeholder="Search folders, documents and matter numbers"]');
    if (!input) return false;
    input.focus();
    return true;
  })()`);
  if (!ok) throw new Error('search input not found');
  await page.send('Input.insertText', { text });
  await page.sleep(500);
}

const page = await openBrowser({ width: 1440, height: 900 });
try {
  await step('login screen', async () => {
    await page.goto(`${BASE}/`);
    await page.waitFor('document.body.innerText.includes("Sign in")', 15000);
    await shot(page, '01-login');
  });

  await step('owner sign-in', () => login(page, 'gicharu.k@mgg.co.ke'));

  await step('drive card wall', async () => {
    await page.waitFor('document.body.innerText.includes("Riverbend Supplies Limited")', 15000);
    await shot(page, '02-drive');
  });

  await step('one search bar', async () => {
    await typeSearch(page, 'CONTRACT');
    await shot(page, '03-search');
  });

  await step('client and matter folders', async () => {
    await home(page);
    await mouseClickText(page, ['Riverbend Supplies Limited']);
    await page.waitFor('document.body.innerText.includes("Subfolders")', 10000);
    await shot(page, '04-client-folder');
    await mouseClickText(page, ['Evidence']);
    await page.waitFor('document.body.innerText.includes("Supply Agreement")', 10000);
    await shot(page, '05-documents-folder');
  });

  await step('document editor', async () => {
    await mouseClickText(page, ['Supply Agreement — Executed Copy']);
    await page.waitFor('document.body.innerText.includes("OWNER")', 15000);
    await shot(page, '06-editor');
  });

  await step('editor File menu', async () => {
    await mouseClickButton(page, ['File']);
    await shot(page, '07-file-menu');
    await closeOverlay(page);
  });

  await step('editor Format menu', async () => {
    await mouseClickButton(page, ['Format']);
    await shot(page, '08-format-menu');
    await closeOverlay(page);
  });

  await step('rail sections', async () => {
    await mouseClickRail(page, 'Access');
    await shot(page, '09-access-panel');
    await mouseClickRail(page, 'People');
    await shot(page, '10-people-panel');
    await mouseClickRail(page, 'Accepted facts');
    await shot(page, '11-accepted-facts');
    await mouseClickRail(page, 'AI assistant');
    await shot(page, '12-ai-rail');
  });

  await step('AI legal workbench', async () => {
    // The menubar and left nav repeat these labels; use the right-hand rail.
    await pressKey(page, 'Escape', 'Escape');
    // The AI rail section is already open from the previous step; clicking it
    // again would collapse it. A synthetic click on the button is reliable here.
    // scrollable column and the button can sit below the captured viewport.
    await clickText(page, ['Open AI legal workbench']);
    await page.sleep(800);
    if (!(await page.evaluate('document.body.innerText.includes("Build plan")'))) {
      await clickText(page, ['Open AI legal workbench']);
      await page.sleep(800);
    }
    if (!(await page.evaluate('document.body.innerText.includes("Build plan")'))) {
      const dbg = await page.evaluate(`({
        tail: document.body.innerText.slice(-700),
        buttons: Array.from(document.querySelectorAll('button')).map((b) => b.innerText.trim()).filter((t) => /workbench|Build plan/i.test(t)),
      })`);
      throw new Error(`workbench dialog did not open: ${JSON.stringify(dbg).slice(0, 700)}`);
    }
    await shot(page, '13-workbench');
    await closeOverlay(page);
  });

  await step('resizable AI split', async () => {
    const separator = await page.evaluate(`(() => {
      const el = document.querySelector('[role="separator"][aria-label="Resize AI panel"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + 200) };
    })()`);
    if (separator) {
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: separator.x, y: separator.y });
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: separator.x, y: separator.y, button: 'left', clickCount: 1 });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: separator.x - 170, y: separator.y, button: 'left' });
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: separator.x - 170, y: separator.y, button: 'left', clickCount: 1 });
      await page.sleep(400);
    }
    await shot(page, '14-resizable-split');
  });

  await step('find and replace', async () => {
    await pressKey(page, 'h', 'KeyH', 2); // Ctrl+H
    await page.sleep(400);
    await shot(page, '15-find-replace');
    await closeOverlay(page);
  });

  await step('page setup dialog', async () => {
    await mouseClickButton(page, ['File']);
    await mouseClickButton(page, ['Page setup']);
    await shot(page, '16-page-setup');
    await closeOverlay(page);
  });

  await step('upload destination dialog', async () => {
    await home(page);
    const sample = resolve('training/sample-upload.txt');
    writeFileSync(sample, 'MGG Drive training — sample upload.\n');
    const objectId = await page.evaluate(`document.querySelectorAll('input[type="file"]')[0]`, { returnByValue: false });
    const id = objectId?.objectId;
    if (!id) throw new Error('file input not found');
    await page.send('DOM.setFileInputFiles', { files: [sample], objectId: id });
    await page.sleep(700);
    await shot(page, '17-upload-destination');
    await closeOverlay(page);
  });

  await step('new folder dialog', async () => {
    await mouseClickButton(page, ['New Folder']);
    await shot(page, '18-new-folder');
    await closeOverlay(page);
  });

  await step('new document dialog', async () => {
    await mouseClickButton(page, ['New Document']);
    await shot(page, '19-new-document');
    await closeOverlay(page);
  });

  await step('share access dialog', async () => {
    await home(page);
    await mouseClickText(page, ['Riverbend Supplies Limited']);
    await page.waitFor('document.body.innerText.includes("Client Statement — Riverbend Supplies Ltd")', 10000);
    await mouseClickButton(page, ['Actions for Client Statement — Riverbend Supplies Ltd']);
    await mouseClickButton(page, ['Share access']);
    await shot(page, '20-share-dialog');
    await closeOverlay(page);
  });

  await step('inline PDF reader', async () => {
    const pdf = await page.evaluate(`(async () => {
      const b = await (await fetch('/api/bootstrap')).json();
      for (const c of b.clients || []) for (const m of c.matters || []) for (const d of m.documents || []) {
        if ((d.fileName || '').toLowerCase().endsWith('.pdf')) return { title: d.title };
      }
      return null;
    })()`);
    if (!pdf) throw new Error('no PDF in the seeded demo firm');
    await home(page);
    await typeSearch(page, pdf.title);
    await mouseClickText(page, [pdf.title]);
    await page.waitFor('document.body.innerText.includes("PDF")', 15000);
    await shot(page, '21-pdf-viewer');
  });

  await step('calendar', async () => {
    await mouseClickButton(page, ['Calendar']);
    await page.waitFor('document.body.innerText.includes("Calendar")', 10000);
    await shot(page, '22-calendar');
  });

  await step('add to calendar dialog', async () => {
    await home(page);
    await mouseClickText(page, ['Mary Wanjiku Kamau']);
    await mouseClickButton(page, ['Add to calendar']);
    await shot(page, '23-add-calendar');
    await closeOverlay(page);
  });

  await step('recycle bin', async () => {
    await mouseClickButton(page, ['Recycle Bin']);
    await shot(page, '24-recycle-bin');
  });

  await step('access and roles', async () => {
    await mouseClickButton(page, ['Access']);
    await shot(page, '25-access-roles');
  });

  await step('approvals inbox', async () => {
    await mouseClickButton(page, ['Approvals']);
    await shot(page, '26-approvals');
  });

  await step('audit trail', async () => {
    await mouseClickButton(page, ['Audit Log']);
    await shot(page, '27-audit');
  });

  await step('billing', async () => {
    await home(page);
    await mouseClickButton(page, ['Billing']);
    await shot(page, '28-billing');
    await closeOverlay(page);
  });

  await step('notifications', async () => {
    await mouseClickButton(page, ['Notifications']);
    await shot(page, '29-notifications');
    await closeOverlay(page);
  });

  await step('account menu', async () => {
    await mouseClickButton(page, ['Account menu']);
    await shot(page, '30-account-menu');
    await closeOverlay(page);
  });

  await step('client intake form', async () => {
    await page.goto(`${BASE}/intake`);
    await page.waitFor('document.body.innerText.includes("intake")', 15000).catch(() => null);
    await shot(page, '31-intake');
  });

  await step('first-run setup', async () => {
    await page.goto(`${BASE}/setup`);
    await page.sleep(800);
    await shot(page, '32-setup');
  });

  await step('guest view', async () => {
    await login(page, 'nova.ondari@mgg.co.ke');
    await shot(page, '33-guest-drive');
  });
} finally {
  page.close();
}

console.log(`\nCaptured ${captured.length} screenshot(s).`);
if (failed.length) console.log(`Skipped steps: ${failed.join(', ')}`);
