import { connectBrowser } from './cdp-connect.mjs';

const page = await connectBrowser({ urlMatch: 'docs.google.com/presentation' });
try {
  await page.send('Page.bringToFront');
  await page.goto('https://docs.google.com/presentation/d/11mPeUOxgc_EzbpTBDZn2vpIrbn0jHmBmSVcgGwWBycQ/edit');
  await page.sleep(3000);
  await page.send('Page.bringToFront');
  const x = 73, y = 46;
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await page.sleep(250);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await page.sleep(400);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  await page.sleep(2000);
  const menu = await page.evaluate(`
    Array.from(document.querySelectorAll('[role="menuitem"],[role="menuitemcheckbox"]'))
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 120), w: Math.round(r.width), h: Math.round(r.height) };
      })
      .filter((x) => x.text && x.w > 2 && x.h > 2)
      .slice(0, 220)`);
  console.log('MENU', JSON.stringify(menu, null, 2));
} finally {
  page.close();
}
