import { readFileSync } from 'node:fs';
import { connectBrowser } from './cdp-connect.mjs';

const copyId = '1WtTHEJk8ofGoiCdcU7L8Dy-lx1lm3uKmTqjnDXmtzQU';
const notes = JSON.parse(readFileSync('training/MGG-Drive-Training.notes.json', 'utf8'));
const current = notes.find((n) => n.number === 6) ?? notes[5];

const page = await connectBrowser({ urlMatch: copyId });
try {
  await page.send('Page.bringToFront');
  await page.goto(`https://docs.google.com/presentation/d/${copyId}/edit?slide=id.p6#slide=id.p6`);
  await page.sleep(3500);
  console.log('URL', await page.url());
  console.log('TITLE', await page.title());

  const body = (await page.bodyText()).replace(/\s+/g, ' ');
  console.log('HAS_55_SLIDES', body.includes('55'));
  console.log('ACCOUNT_VISIBLE', /mgicharu047@gmail.com/.test(await page.evaluate('document.body.innerText')));

  const viewClicked = await page.evaluate(`
    (() => {
      const el = Array.from(document.querySelectorAll('[role="menuitem"]'))
        .find((x) => (x.innerText || '').trim() === 'View' && x.getBoundingClientRect().width > 2);
      if (!el) return false;
      el.click();
      return true;
    })()`);
  console.log('VIEW_CLICKED', viewClicked);
  await page.sleep(1000);

  const notesClicked = await page.evaluate(`
    (() => {
      const el = Array.from(document.querySelectorAll('[role="menuitem"]'))
        .find((x) => /go to speaker notes/i.test((x.innerText || '')));
      if (!el) return false;
      el.click();
      return true;
    })()`);
  console.log('GO_TO_NOTES_CLICKED', notesClicked);
  await page.sleep(2500);

  const text = (await page.evaluate('document.body.innerText')).replace(/\s+/g, ' ');
  const visible = current.paragraphs.every((p) => text.includes(p.replace(/\s+/g, ' ')));
  console.log('SLIDE', current.number, current.title);
  console.log('ALL_NOTES_PARAGRAPHS_VISIBLE', visible);
  if (!visible) console.log('BODY_TAIL', text.slice(-2400));
} finally {
  page.close();
}
