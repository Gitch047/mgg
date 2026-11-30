import { connectBrowser } from './cdp-connect.mjs';

const page = await connectBrowser({ urlMatch: 'docs.google.com/presentation' });
try {
  const before = await page.evaluate(`
    Array.from(document.querySelectorAll('button,[role="button"],a,div')).map((el, i) => ({
      i,
      text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 90),
      aria: el.getAttribute('aria-label') || '',
      id: el.id || '',
      cls: String(el.className || '').slice(0, 100),
      rect: (() => { const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; })(),
      hidden: getComputedStyle(el).visibility === 'hidden' || getComputedStyle(el).display === 'none',
    })).filter((b) => /open|upload|new|picker|import/i.test(b.text) && b.rect[2] > 2 && b.rect[3] > 2 && !b.hidden).slice(0, 80)`);
  console.log('MATCHES', JSON.stringify(before, null, 2));

  const clicked = await page.evaluate(`
    (() => {
      const nodes = Array.from(document.querySelectorAll('button,[role="button"],a,div'));
      const el = nodes.find((n) => /open file picker/i.test((n.getAttribute('aria-label') || n.innerText || '').trim()));
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const info = { text: (el.innerText || el.getAttribute('aria-label')).trim().slice(0, 90), rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] };
      el.click();
      return info;
    })()`);
  console.log('CLICKED', JSON.stringify(clicked));
  await page.sleep(2500);
  console.log('URL', await page.url());
  console.log('BODY', (await page.bodyText()).slice(0, 5000).replace(/\n+/g, ' | '));
  console.log('IFRAMES', await page.evaluate('Array.from(document.querySelectorAll("iframe")).map(f => ({src:f.src, title:f.title})).slice(0,20)'));
  console.log('FILE_INPUTS', await page.evaluate('document.querySelectorAll("input[type=file]").length'));
} finally {
  page.close();
}
