import { connectBrowser } from './cdp-connect.mjs';

const deck = 'https://docs.google.com/presentation/d/11mPeUOxgc_EzbpTBDZn2vpIrbn0jHmBmSVcgGwWBycQ/edit';
const page = await connectBrowser({ urlMatch: 'docs.google.com/presentation' });
const snapshot = async (label) => {
  const items = await page.evaluate(`
    Array.from(document.querySelectorAll('[role="menuitem"],[role="menuitemcheckbox"],[role="menu"]'))
      .map((el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return {
          text: (el.innerText || el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 100),
          role: el.getAttribute('role'),
          x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height),
          display: s.display, visibility: s.visibility, opacity: s.opacity,
          cls: String(el.className || '').slice(0, 80),
        };
      })
      .filter((x) => x.text && x.w > 2 && x.h > 2)
      .slice(0, 260)`);
  console.log(label, JSON.stringify(items, null, 2));
};

try {
  await page.send('Page.bringToFront');
  await page.goto(deck);
  await page.sleep(3500);
  await page.send('Page.bringToFront');
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await page.sleep(400);

  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 73, y: 46 });
  await page.sleep(200);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 73, y: 46, button: 'left', clickCount: 1 });
  await page.sleep(350);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 73, y: 46, button: 'left', clickCount: 1 });
  await page.sleep(1600);

  await snapshot('MENU_OPEN');
  const item = await page.evaluate(`
    (() => {
      const el = Array.from(document.querySelectorAll('[role="menuitem"]'))
        .find((x) => /^make a copy/i.test((x.innerText || '').replace(/\\s+/g, ' ').trim()));
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: Math.round(r.width) };
    })()`);
  console.log('ITEM', JSON.stringify(item));
  if (!item) throw new Error('no Make a copy item');

  for (const x of [100, 150, item.x - 30, item.x]) {
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: item.y });
    await page.sleep(350);
  }
  await page.sleep(1200);
  await snapshot('AFTER_HOVER');

  const found = await page.evaluate(`
    Array.from(document.querySelectorAll('*'))
      .filter((el) => /entire presentation|selected slides/i.test((el.textContent || '')))
      .slice(0, 20)
      .map((el) => ({ tag: el.tagName, text: (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 120), r: (({left,top,width,height}) => [Math.round(left),Math.round(top),Math.round(width),Math.round(height)])(el.getBoundingClientRect()) }))`);
  console.log('COPY_TEXT_MATCHES', JSON.stringify(found, null, 2));
} finally {
  page.close();
}
