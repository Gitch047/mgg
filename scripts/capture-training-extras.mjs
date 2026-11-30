// Additional feature-state screenshots for the training deck: document action
// menus, confidential badges, deletion rail, every AI workbench task form,
// and the remaining editor menus.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { clickText, mouseClickButton, mouseClickRail, mouseClickText, openBrowser, pressKey } from './training-cdp.mjs';

const BASE = process.env.BASE || 'http://localhost:3000';
const OUT = resolve('training/screenshots');
mkdirSync(OUT, { recursive: true });

const captured = [];
const failed = [];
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
    console.log(`SKIP  ${label} — ${String(error.message).slice(0, 180)}`);
  }
}

async function home() {
  await page.goto(`${BASE}/`);
  await page.waitFor('document.body.innerText.includes("Upload")', 20000);
}

async function openEditor() {
  await home();
  await mouseClickText(page, ['Riverbend Supplies Limited']);
  await page.waitFor('document.body.innerText.includes("Subfolders")', 10000);
  await mouseClickText(page, ['Evidence']);
  await page.waitFor('document.body.innerText.includes("Supply Agreement")', 10000);
  await mouseClickText(page, ['Supply Agreement — Executed Copy']);
  await page.waitFor('document.body.innerText.includes("OWNER")', 15000);
}

try {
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

  await step('document action menu', async () => {
    await mouseClickText(page, ['Riverbend Supplies Limited']);
    await page.waitFor('document.body.innerText.includes("Subfolders")', 10000);
    await mouseClickText(page, ['Evidence']);
    await page.waitFor('document.body.innerText.includes("Supply Agreement")', 10000);
    const hit = await mouseClickButton(page, ['Actions for Supply Agreement']);
    if (!hit) throw new Error('document actions button not found');
    await shot('34-document-actions');
    await pressKey(page, 'Escape', 'Escape');
  });

  await step('confidential document', async () => {
    await home();
    await mouseClickText(page, ['Allan Kiptoo']);
    await page.waitFor('document.body.innerText.includes("Client Statement")', 10000);
    await mouseClickText(page, ['Client Statement']);
    await page.waitFor('document.body.innerText.includes("Allan Kiptoo (Confidential)")', 10000);
    await shot('35-confidential-document');
  });

  await step('delete rail', async () => {
    await openEditor();
    await mouseClickRail(page, 'Delete');
    await shot('36-delete-rail');
    await pressKey(page, 'Escape', 'Escape');
  });

  await step('editor menus', async () => {
    for (const [label, file] of [
      ['Edit', '46-menu-edit'],
      ['View', '47-menu-view'],
      ['Insert', '48-menu-insert'],
      ['Tools', '49-menu-tools'],
      ['AI assistant', '50-menu-ai-assistant'],
      ['Help', '51-menu-help'],
    ]) {
      await mouseClickButton(page, [label]);
      await page.sleep(250);
      await shot(file);
      await pressKey(page, 'Escape', 'Escape');
    }
  });

  await step('workbench task forms', async () => {
    await openEditor();
    await mouseClickRail(page, 'AI assistant');
    await clickText(page, ['Open AI legal workbench']);
    await page.sleep(800);

    const tasks = [
      ['Review current matter', '37-task-review'],
      ['Find dates & deadlines', '38-task-dates'],
      ['Extract matter facts', '39-task-facts'],
      ['Draft agreement from matter', '40-task-agreement'],
      ['Draft legal document', '41-task-draft-legal'],
      ['Help me write', '42-task-help-write'],
      ['Research legal question', '43-task-research'],
      ['Refine selection', '44-task-refine'],
      ['Ask a question', '45-task-ask'],
    ];

    for (const [label, file] of tasks) {
      const opened = await clickText(page, [label]);
      if (!opened) throw new Error(`could not open ${label}`);
      await page.sleep(350);
      await shot(file);
      let back = await clickText(page, ['All tasks']);
      if (!back) {
        await pressKey(page, 'Escape', 'Escape');
        await page.sleep(250);
        back = await page.evaluate('document.body.innerText.includes("SINGLE TASKS")');
        if (!back) {
          await clickText(page, ['Open AI legal workbench']);
          await page.sleep(500);
          back = await page.evaluate('document.body.innerText.includes("SINGLE TASKS")');
        }
      }
      if (!back) throw new Error(`could not return from ${label}`);
      await page.sleep(300);
    }
  });
} finally {
  page.close();
}

console.log(`\nCaptured ${captured.length} extra screenshot(s).`);
if (failed.length) console.log(`Skipped steps: ${failed.join(', ')}`);
