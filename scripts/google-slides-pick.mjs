import { connectBrowser } from './cdp-connect.mjs';

const page = await connectBrowser({ urlMatch: 'docs.google.com/presentation' });
try {
  await page.clickText('Open file picker');
  await page.sleep(1500);
  console.log('URL', await page.url());
  console.log('FILE_INPUTS', await page.evaluate('document.querySelectorAll("input[type=file]").length'));
  console.log('BODY', (await page.bodyText()).slice(0, 3500).replace(/\n+/g, ' | '));
  const buttons = await page.evaluate(`
    Array.from(document.querySelectorAll('button,[role="button"],a')).map((el) => (el.innerText || el.getAttribute('aria-label') || '').trim()).filter(Boolean).slice(-80)`);
  console.log('BUTTONS', JSON.stringify(buttons));
} finally {
  page.close();
}
