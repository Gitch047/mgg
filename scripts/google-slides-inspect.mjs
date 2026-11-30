import { connectBrowser } from './cdp-connect.mjs';

const page = await connectBrowser({ urlMatch: 'docs.google.com/presentation' });
try {
  console.log('URL', await page.url());
  console.log('TITLE', await page.title());
  console.log('FILE_INPUTS', await page.evaluate('document.querySelectorAll("input[type=file]").length'));
  console.log('BODY', (await page.bodyText()).slice(0, 1500).replace(/\n+/g, ' | '));
} finally {
  page.close();
}
