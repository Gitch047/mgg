import { connectBrowser } from './cdp-connect.mjs';

const source = 'https://docs.google.com/presentation/d/11mPeUOxgc_EzbpTBDZn2vpIrbn0jHmBmSVcgGwWBycQ/edit';
const page = await connectBrowser({ urlMatch: 'docs.google.com/presentation' });
const move = (x, y) => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
const click = async (x, y) => {
  await move(x, y);
  await page.sleep(200);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await page.sleep(300);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
};

try {
  await page.send('Page.bringToFront');
  await page.goto(source);
  await page.sleep(3500);
  await page.send('Page.bringToFront');
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.sleep(400);

  console.log('SOURCE_URL', await page.url());
  console.log('ACCOUNT', await page.evaluate(`
    (() => {
      const b = Array.from(document.querySelectorAll('button')).find((x) => /mgicharu047@gmail.com/.test(x.innerText || ''));
      return (b?.innerText || '').replace(/\\s+/g, ' ').trim();
    })()`));

  await click(73, 46);
  await page.sleep(1500);
  const copyItem = await page.evaluate(`
    (() => {
      const el = Array.from(document.querySelectorAll('[role="menuitem"]'))
        .find((x) => /^make a copy/i.test((x.innerText || '').replace(/\\s+/g, ' ').trim()));
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`);
  if (!copyItem) throw new Error('Make a copy item not found');
  for (const x of [100, 150, copyItem.x - 30, copyItem.x]) {
    await move(x, copyItem.y);
    await page.sleep(350);
  }
  await page.sleep(1200);

  const entire = await page.evaluate(`
    (() => {
      const el = Array.from(document.querySelectorAll('[role="menuitem"]'))
        .find((x) => /^entire presentation$/i.test((x.innerText || '').trim()));
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`);
  console.log('ENTIRE_PRESENTATION_ITEM', JSON.stringify(entire));
  if (!entire) throw new Error('Entire presentation item not found');
  await click(entire.x, entire.y);
  await page.sleep(3000);

  const dialog = await page.evaluate(`
    (() => ({
      url: location.href,
      inputs: Array.from(document.querySelectorAll('input,textarea')).map((el) => ({
        tag: el.tagName, type: el.type, value: el.value, aria: el.getAttribute('aria-label') || '',
      })).slice(0, 20),
      buttons: Array.from(document.querySelectorAll('button,[role="button"]')).map((el) => ({
        text: (el.innerText || el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim(),
      })).filter((x) => x.text && /copy|ok|done|cancel|make/i.test(x.text)).slice(0, 30),
      dialogs: Array.from(document.querySelectorAll('[role="dialog"]')).map((el) => (el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 600)),
    }))()`);
  console.log('DIALOG', JSON.stringify(dialog, null, 2));

  const confirm = await page.evaluate(`
    (() => {
      const el = Array.from(document.querySelectorAll('button,[role="button"]'))
        .find((x) => /^(make a copy|copy|ok|done)$/i.test((x.innerText || x.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim())
          && x.getBoundingClientRect().width > 2);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const text = (el.innerText || el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), text };
    })()`);
  console.log('CONFIRM', JSON.stringify(confirm));
  if (!confirm) throw new Error('Copy confirmation button not found');
  await click(confirm.x, confirm.y);
  await page.sleep(7000);

  console.log('AFTER_URL', await page.url());
  console.log('AFTER_TITLE', await page.title());
  console.log('AFTER_BODY', (await page.bodyText()).replace(/\\s+/g, ' ').slice(0, 600));

  const targets = await (await fetch('http://127.0.0.1:9223/json/list')).json();
  console.log('PRESENTATION_TARGETS', JSON.stringify(targets.filter((t) => t.type === 'page' && t.url.includes('/presentation/d/')).map((t) => ({ url: t.url, title: t.title, id: t.id })), null, 2));
} finally {
  page.close();
}
