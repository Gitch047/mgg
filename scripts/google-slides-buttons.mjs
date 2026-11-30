import { connectBrowser } from './cdp-connect.mjs';

const page = await connectBrowser({ urlMatch: 'docs.google.com/presentation' });
try {
  const buttons = await page.evaluate(`
    Array.from(document.querySelectorAll('button,[role="button"],a')).map((el) => ({
      text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 80),
      aria: el.getAttribute('aria-label') || '',
      id: el.id || '',
      cls: String(el.className || '').slice(0, 80),
    })).filter((b) => b.text || b.aria).slice(0, 120)`);
  console.log(JSON.stringify(buttons, null, 2));
} finally {
  page.close();
}
