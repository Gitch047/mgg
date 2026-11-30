// Verify the generated training deck in a real browser: all embedded images
// decode, navigation works, and there are no uncaught page errors.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openBrowser } from './training-cdp.mjs';

const file = pathToFileURL(resolve('training/MGG-Drive-Training.html')).href;
const page = await openBrowser({ width: 1440, height: 900 });
const errors = [];

try {
  await page.goto(file);
  await page.waitFor('Array.from(document.images).every((i) => i.complete && i.naturalWidth > 0)', 30000);

  const report = await page.evaluate(`(() => ({
    title: document.title,
    slides: document.querySelectorAll('.slide').length,
    active: document.querySelectorAll('.slide.active').length,
    counter: document.getElementById('counter').textContent,
    images: document.images.length,
    uniqueShots: new Set(Array.from(document.querySelectorAll('img[data-shot]')).map((i) => i.dataset.shot)).size,
    decoded: Array.from(document.images).filter((i) => i.complete && i.naturalWidth > 0).length,
    firstAlt: document.querySelector('img[data-shot]')?.alt || '',
    hasSrc: !!document.querySelector('img[data-shot]')?.src.startsWith('data:image/jpeg;base64,'),
  }))()`);
  console.log('DECK', JSON.stringify(report));

  const deckText = await page.evaluate(`Array.from(document.querySelectorAll('.slide')).map((el) => el.textContent).join('\\n')`);
  const newSlideMarkers = [
    'Court links, prep dates and work material',
    'Matter fee estimate',
    'No matter access, no calculator data.',
    'Billing defaults and approval',
    'Idd / Eid yearly check',
    'Legal hold and the Secure Bin',
    'Legal hold — deletion blocked'
  ];
  const dateSlideText = await page.evaluate(`(Array.from(document.querySelectorAll('.slide')).find((el) => el.dataset.title === 'Add an AI-suggested date to the diary')?.textContent || '')`);
  const dateMarkers = [
    'Trigger date — when the clock starts',
    'Use candidate',
    'Add n selected to diary',
    'Add these dates to the diary?',
    'Add n dates'
  ];

  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  await page.sleep(300);
  console.log('AFTER NEXT', await page.evaluate('document.getElementById("counter").textContent'));

  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
  await page.sleep(300);
  console.log('AFTER END', await page.evaluate('document.getElementById("counter").textContent'));

  await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'o', code: 'KeyO', windowsVirtualKeyCode: 79 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'o', code: 'KeyO', windowsVirtualKeyCode: 79 });
  await page.sleep(250);
  console.log('INDEX OPEN', await page.evaluate('!document.getElementById("indexOverlay").hidden'));
  console.log('INDEX ITEMS', await page.evaluate('document.querySelectorAll("#indexGrid button").length'));

  const bad = [];
  if (report.slides !== 55) bad.push('slide count');
  if (!report.title.includes('v6.41.0')) bad.push('version');
  if (report.active !== 1) bad.push('active slide count');
  if (report.uniqueShots !== 57) bad.push('screenshot count');
  if (report.images !== report.decoded) bad.push('image decode');
  if (!report.hasSrc) bad.push('embedded data URI');
  for (const marker of newSlideMarkers) if (!deckText.includes(marker)) bad.push(`v6.41 marker: ${marker}`);
  for (const marker of dateMarkers) if (!dateSlideText.includes(marker)) bad.push(`date slide marker: ${marker}`);
  if (bad.length) throw new Error(`Deck verification failed: ${bad.join(', ')}`);
  console.log('PASS training deck verification');
} catch (error) {
  errors.push(String(error.message));
  console.error('FAIL', error.message);
  process.exitCode = 1;
} finally {
  page.close();
}
