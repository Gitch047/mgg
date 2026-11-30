import { connectBrowser } from './cdp-connect.mjs';

const page = await connectBrowser({ urlMatch: 'docs.google.com/presentation' });
try {
  await page.send('Page.bringToFront');
  await page.goto('https://docs.google.com/presentation/u/0/');
  await page.sleep(2500);
  console.log('URL', await page.url());
  console.log('BODY', (await page.bodyText()).slice(0, 900).replace(/\s+/g, ' '));
} finally {
  page.close();
}
