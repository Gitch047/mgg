// Browser smoke for the Version 6.40 fee screens.
// Run with: node scripts/smoke-aro-ui.mjs (needs `npm run dev` running).
// Uses the same small CDP driver as the training-deck capture — no Playwright
// dependency. It signs in through the real password form, then checks the
// screens a manager actually uses.
import { mouseClickButton, openBrowser } from './training-cdp.mjs';

const BASE = 'http://127.0.0.1:3000';
let failures = 0;

function report(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

const browser = await openBrowser({ port: 9224, width: 1440, height: 1000 });

const clickText = (labels) =>
  browser.evaluate(`(() => {
    const wanted = ${JSON.stringify(labels)}.map((s) => s.toLowerCase());
    const nodes = Array.from(document.querySelectorAll('button, a, [role="button"], [role="menuitem"], label, span, div'));
    const hit = nodes.find((el) => {
      const text = (el.innerText || el.textContent || '').trim().toLowerCase();
      if (!text || text.length > 120) return false;
      if (!wanted.some((w) => text === w)) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
    });
    if (!hit) return false;
    hit.click();
    return true;
  })()`);

const setInput = (selector, value) =>
  browser.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);

const bodyText = () => browser.evaluate('document.body.innerText');
const hasText = async (text) => (await bodyText()).includes(text);
const clickMatterResult = (reference) =>
  browser.evaluate(`(() => {
    const hit = Array.from(document.querySelectorAll('button')).find((el) =>
      (el.innerText || '').includes(${JSON.stringify(`Matter ${reference}`)}));
    if (!hit) return false;
    hit.click();
    return true;
  })()`);

async function signIn() {
  await browser.goto(BASE);
  await browser.waitFor(`!!document.querySelector('#signin-email')`, 20000);
  await setInput('#signin-email', 'gicharu.k@mgg.co.ke');
  await setInput('#signin-password', 'mgg1234');
  await browser.evaluate(`document.querySelector('button[type="submit"]').click()`);
  await browser.waitFor(`document.body.innerText.includes('Fee rules')`, 25000);
}

async function matterTarget() {
  return browser.evaluate(`(async () => {
    const data = await fetch('/api/bootstrap').then((r) => r.json());
    for (const client of data.clients || []) {
      for (const matter of client.matters || []) {
        if ((matter.folders || []).length > 0) {
          return { reference: matter.reference, name: matter.name, id: matter.id };
        }
      }
    }
    return null;
  })()`);
}

async function openMatter(target) {
  await clickText(['Drive']);
  await browser.waitFor(`!!document.querySelector('[aria-label="Search folders, documents and matter numbers"]')`);
  await setInput('[aria-label="Search folders, documents and matter numbers"]', target.reference);
  await browser.waitFor(`document.body.innerText.includes(${JSON.stringify(`Matter ${target.reference}`)})`);
  await clickMatterResult(target.reference);
  await browser.waitFor(`Array.from(document.querySelectorAll('button')).some((b) => (b.getAttribute('aria-label') || '').startsWith(${JSON.stringify(`Actions for matter ${target.name}`)}))`);
}

try {
  await signIn();
  report('owner signs in through the password form', true);

  await clickText(['Fee rules']);
  await browser.waitFor(`document.body.innerText.includes('MGG starter scale')`, 20000);
  report('Fee rules screen opens for management', await hasText('Fee rules'));
  report('controlled ARO rule set is visible', await hasText('MGG starter scale'));

  const target = await matterTarget();
  report('a matter with a folder is available', Boolean(target), target?.reference ?? 'none');

  if (target) {
    await browser.goto(BASE);
    await browser.waitFor(`document.body.innerText.includes('Fee rules')`);
    await openMatter(target);

    await mouseClickButton(browser, [`Actions for matter ${target.name}`]);
    await browser.waitFor(`document.body.innerText.includes('Fees / Estimate')`);
    const menuText = await bodyText();
    report('matter menu offers Fees / Estimate', menuText.includes('Fees / Estimate'));
    report('matter menu offers Responsible advocate', menuText.includes('Responsible advocate'));

    await clickText(['Fees / Estimate']);
    await browser.waitFor(`document.body.innerText.includes(${JSON.stringify(`Fees / Estimate — ${target.reference}`)})`);
    await browser.waitFor(`document.body.innerText.includes('Opening matter details') && document.body.innerText.includes('Running cost lines')`);
    const feeText = await bodyText();
    report('Fees / Estimate dialog opens on the fixed reference', feeText.includes(`Fees / Estimate — ${target.reference}`));
    report('dialog explains the approval gate', feeText.includes('Nothing here is a final charge until a manager, owner or admin approves it in Billing.'));
    report('unverified rule figures are marked as a working estimate', feeText.includes('Not marked verified — figures are a working estimate'));
    report('the calculator names the ARO source it is estimating from', feeText.includes('ARO source: Kenya Law consolidated Advocates (Remuneration) Order'));
    report('opening details and running cost lines are shown', feeText.includes('Opening matter details') && feeText.includes('Running cost lines'));

    await browser.goto(BASE);
    await browser.waitFor(`document.body.innerText.includes('Fee rules')`);
    await openMatter(target);

    await mouseClickButton(browser, [`Actions for matter ${target.name}`]);
    await browser.waitFor(`document.body.innerText.includes('Responsible advocate')`);
    await clickText(['Responsible advocate']);
    await browser.waitFor(`!!document.querySelector('[id^="responsible-"]')`);
    const responsibleText = await bodyText();
    report('responsible advocate dialog opens', responsibleText.includes('Internal advocate'));
    report('the dialog promises the reference stays fixed', responsibleText.includes('The reference stays fixed.'));

    await browser.goto(BASE);
    await browser.waitFor(`document.body.innerText.includes('Fee rules')`);
    await openMatter(target);

    await mouseClickButton(browser, ['Actions for folder']);
    await browser.waitFor(`document.body.innerText.includes('Share access')`);
    await clickText(['Share access']);
    await browser.waitFor(`document.body.innerText.includes('Share with an account')`);

    await browser.evaluate(`(() => {
      const button = Array.from(document.querySelectorAll('button')).find((el) => el.innerText.includes('@mgg.co.ke'));
      if (!button) return false;
      button.click();
      return true;
    })()`);
    await browser.waitFor(`!!document.querySelector('[id^="share-permission-"]')`);
    const internalOptions = await browser.evaluate(`Array.from(document.querySelector('[id^="share-permission-"]').options).map((o) => o.value)`);
    report('internal account can be offered Edit fee figures', internalOptions.includes('EDIT_FEES'), internalOptions.join(', '));

    const guestEmail = await browser.evaluate(`(async () => {
      const data = await fetch('/api/bootstrap').then((r) => r.json());
      const guest = (data.users || []).find((u) => u.role === 1 || u.isClient);
      return guest ? guest.email : '';
    })()`);
    if (guestEmail) {
      await browser.evaluate(`(() => {
        const input = Array.from(document.querySelectorAll('input')).find((el) => el.placeholder === 'Type a name or email to search…');
        if (!input) return false;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(input, ${JSON.stringify(guestEmail)});
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`);
      await browser.waitFor(`document.body.innerText.includes(${JSON.stringify(guestEmail)})`);
      await browser.evaluate(`(() => {
        const button = Array.from(document.querySelectorAll('button')).find((el) => el.innerText.includes(${JSON.stringify(guestEmail)}));
        if (!button) return false;
        button.click();
        return true;
      })()`);
      await browser.waitFor(`!!document.querySelector('[id^="share-permission-"]')`);
      const guestOptions = await browser.evaluate(`Array.from(document.querySelector('[id^="share-permission-"]').options).map((o) => o.value)`);
      report('outside brief account cannot be offered Edit fee figures', !guestOptions.includes('EDIT_FEES'), guestOptions.join(', '));
    } else {
      report('outside brief account cannot be offered Edit fee figures', false, 'no guest account found');
    }
  }
} catch (error) {
  let debug = '';
  try {
    debug = JSON.stringify(await browser.evaluate('({ url: location.href, text: document.body.innerText.slice(0, 700) })'));
  } catch {
    debug = 'browser state unavailable';
  }
  report('browser smoke completed without an exception', false, `${error instanceof Error ? error.message : String(error)} ${debug}`);
} finally {
  browser.close();
}

console.log(failures === 0 ? 'RESULT: ALL CHECKS PASSED' : `RESULT: ${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
