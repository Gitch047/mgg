import { connectBrowser } from './cdp-connect.mjs';

const page = await connectBrowser({ urlMatch: 'docs.google.com/presentation' });
const frameInfo = async (expression) => page.evaluate(`
  (() => {
    const f = Array.from(document.querySelectorAll('iframe')).find((x) => x.src.includes('/picker/'));
    if (!f) return { error: 'picker iframe not found' };
    const d = f.contentDocument;
    if (!d) return { error: 'picker contentDocument unavailable' };
    return (${expression});
  })()`);

try {
  console.log('BODY', (await frameInfo(`d.body.innerText.slice(0,5000)`)).replace(/\n+/g, ' | '));
  console.log('BUTTONS', JSON.stringify(await frameInfo(`
    Array.from(d.querySelectorAll('button,[role="button"],a,div')).map((el) => ({
      text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 80),
      id: el.id || '',
      cls: String(el.className || '').slice(0, 90),
      rect: (() => { const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; })(),
    })).filter((b) => b.text && b.rect[2] > 2 && b.rect[3] > 2).slice(-80)`), null, 2));
  console.log('INPUTS', JSON.stringify(await frameInfo(`
    Array.from(d.querySelectorAll('input')).map((el) => ({ type: el.type, name: el.name, id: el.id, cls: String(el.className).slice(0,80), multiple: el.multiple, accept: el.accept }))`)));
} finally {
  page.close();
}
