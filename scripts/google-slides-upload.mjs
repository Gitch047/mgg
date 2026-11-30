import { resolve } from 'node:path';
import { connectBrowser } from './cdp-connect.mjs';

const file = resolve('training/MGG-Drive-Training.pptx');
const page = await connectBrowser({ urlMatch: 'docs.google.com/presentation' });

const frameEval = (expression) => page.evaluate(`
  (() => {
    const f = Array.from(document.querySelectorAll('iframe')).find((x) => x.src.includes('/picker/'));
    if (!f) throw new Error('picker iframe not found');
    const d = f.contentDocument;
    if (!d) throw new Error('picker contentDocument unavailable');
    return (${expression});
  })()`);

try {
  // The picker may be closed, or the signed-in tab may still be on the old
  // presentation. Get back to Slides home, then open the real file picker.
  const selector = `!!Array.from(document.querySelectorAll('iframe')).find((x) => x.src.includes('/picker/'))`;
  let hasPicker = await page.evaluate(selector);
  if (!hasPicker && (await page.url()).includes('/edit')) {
    await page.clickText('Slides home');
    await page.waitFor(`location.href.includes('/presentation/u/0/')`, 30000);
  }
  if (!hasPicker) {
    await page.clickText('Open file picker');
    await page.sleep(3000);
    hasPicker = await page.evaluate(selector);
  }
  if (!hasPicker) throw new Error('file picker did not open');

  const tab = await frameEval(`
    (() => {
      const el = Array.from(d.querySelectorAll('div,span,button,[role="tab"]')).find((n) => (n.innerText || '').trim() === 'Upload');
      if (!el) return null;
      el.click();
      return true;
    })()`);
  console.log('UPLOAD_TAB', tab);
  await page.sleep(1500);
  console.log('AFTER_TAB', (await frameEval(`d.body.innerText.slice(0,1500)`)).replace(/\n+/g, ' | '));
  console.log('FRAME_INPUTS', await frameEval(`
    Array.from(d.querySelectorAll('input')).map((el) => ({ type: el.type, id: el.id, cls: String(el.className).slice(0,100), accept: el.accept, multiple: el.multiple }))`));

  const { result } = await page.send('Runtime.evaluate', {
    expression: `(() => {
      const f = Array.from(document.querySelectorAll('iframe')).find((x) => x.src.includes('/picker/'));
      return f?.contentDocument?.querySelector('input[type="file"]') ?? null;
    })()`,
    returnByValue: false,
    userGesture: true,
  });
  const objectId = result?.objectId;
  console.log('FILE_INPUT_OBJECT', objectId ? 'found' : 'missing');
  if (!objectId) throw new Error('no file input available after opening Upload tab');

  await page.send('DOM.setFileInputFiles', { files: [file], objectId });
  console.log('SET_FILE', file);
  await page.sleep(9000);

  // Google often closes the picker as soon as the upload is selected. Only
  // press Open when the picker is still there; otherwise open the newest
  // MGG-Drive-Training card from Slides home.
  if (await page.evaluate(selector)) {
    console.log('AFTER_UPLOAD', (await frameEval(`d.body.innerText.slice(0,2500)`)).replace(/\n+/g, ' | '));
    const opened = await frameEval(`
      (() => {
        const buttons = Array.from(d.querySelectorAll('button,[role="button"],div'));
        const el = buttons.find((n) => (n.innerText || '').trim() === 'Open' && n.getBoundingClientRect().width > 2);
        if (!el) return null;
        el.click();
        return true;
      })()`);
    console.log('OPEN_CLICKED', opened);
  } else {
    console.log('PICKER_CLOSED', 'upload selected; opening the uploaded presentation');
  }
  await page.sleep(12000);
  if ((await page.url()).includes('/presentation/u/0/')) {
    await page.clickText('MGG-Drive-Training');
    await page.sleep(12000);
  }
  console.log('URL', await page.url());
  console.log('TITLE', await page.title());
  console.log('BODY', (await page.bodyText()).slice(0, 2200).replace(/\n+/g, ' | '));
} finally {
  page.close();
}
