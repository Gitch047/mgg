// scripts/training-cdp.mjs — minimal Chrome DevTools Protocol driver used by
// the training-deck screenshot capture. No external packages: Node's built-in
// WebSocket talks to a locally launched headless Chrome.
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function openBrowser({ port = 9222, width = 1440, height = 900 } = {}) {
  const { existsSync } = await import('node:fs');
  const exe = CHROME_CANDIDATES.find((p) => existsSync(p));
  if (!exe) throw new Error('No Chrome or Edge installation found for screenshot capture.');
  const profile = mkdtempSync(join(tmpdir(), 'mgg-training-'));
  const chrome = spawn(
    exe,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      '--remote-allow-origins=*',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      `--window-size=${width},${height}`,
      'about:blank',
    ],
    { stdio: 'ignore', windowsHide: true }
  );

  let version = null;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) {
        version = await res.json();
        break;
      }
    } catch {
      // browser is still starting
    }
    await sleep(250);
  }
  if (!version) {
    chrome.kill();
    throw new Error('Headless Chrome did not expose a debugging endpoint.');
  }

  // /json/version points at the BROWSER target; Page.* commands belong to a
  // page target. Reuse the blank tab Chrome opened, or create one if needed.
  let targets = [];
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      targets = await res.json();
      if (targets.some((t) => t.type === 'page')) break;
    } catch {
      // still starting
    }
    await sleep(200);
  }
  let target = targets.find((t) => t.type === 'page');
  if (!target) {
    const res = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
    target = await res.json();
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const logs = [];
  const pageErrors = [];
  ws.addEventListener('message', (event) => {
    let note;
    try {
      note = JSON.parse(event.data);
    } catch {
      return;
    }
    if (note.method === 'Runtime.consoleAPICalled' && Array.isArray(note.params?.args)) {
      logs.push(note.params.args.map((arg) => arg.value ?? arg.description ?? '').join(' '));
    }
    if (note.method === 'Runtime.exceptionThrown') {
      pageErrors.push(note.params?.exceptionDetails?.exception?.description ?? note.params?.exceptionDetails?.text ?? 'unknown exception');
    }
  });
  ws.addEventListener('message', (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.code}: ${msg.error.message}`));
      else resolve(msg.result);
    }
  });

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('DOM.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });

  const evaluate = async (expression, options = {}) => {
    const response = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
      ...options,
    });
    if (response.exceptionDetails) {
      const detail = response.exceptionDetails.exception?.description ?? response.exceptionDetails.text;
      throw new Error(`Browser evaluation failed: ${detail}`);
    }
    return options.returnByValue === false ? response.result : response.result?.value;
  };

  const waitFor = async (expression, timeoutMs = 15000) => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (await evaluate(`!!(${expression})`)) return true;
      await sleep(200);
    }
    throw new Error(`Timed out waiting for: ${expression}`);
  };

  const goto = async (url) => {
    await send('Page.navigate', { url });
    await waitFor('document.readyState === "complete"', 20000);
    await sleep(600);
  };

  const screenshot = async () => {
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    return Buffer.from(shot.data, 'base64');
  };

  return {
    chrome,
    send,
    evaluate,
    waitFor,
    goto,
    screenshot,
    sleep,
    logs,
    pageErrors,
    close: () => {
      try {
        ws.close();
      } catch {
        // already closed
      }
      chrome.kill();
    },
  };
}

// Click the first visible element whose trimmed text matches one of the labels.
export const clickTextScript = (labels) => `
(() => {
  const wanted = ${JSON.stringify(labels)}.map((s) => s.toLowerCase());
  const nodes = Array.from(document.querySelectorAll('button, a, [role="button"], [role="tab"], label, span, div'));
  const hit = nodes.find((el) => {
    const text = (el.innerText || el.textContent || '').trim().toLowerCase();
    if (!text || text.length > 90) return false;
    if (!wanted.some((w) => text === w || text.startsWith(w))) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  });
  if (!hit) return false;
  hit.click();
  return true;
})()
`;

export function clickText(page, labels) {
  return page.evaluate(clickTextScript(Array.isArray(labels) ? labels : [labels]));
}

// The editor has a left navigation tab and a right rail with the SAME labels
// (Access, People, AI assistant). Pick the right-hand button by position.
export async function mouseClickRail(page, label) {
  const info = await page.evaluate(`(() => {
    const wanted = ${JSON.stringify(label.toLowerCase())};
    const matches = Array.from(document.querySelectorAll('button,[role="button"]')).filter((el) => {
      const t = (el.innerText || '').trim().toLowerCase();
      const r = el.getBoundingClientRect();
      return t === wanted && r.width > 4 && r.height > 4 && r.left > 800;
    });
    const el = matches[matches.length - 1];
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), text: el.innerText.slice(0, 80) };
  })()`);
  if (!info) return null;
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: info.x, y: info.y });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: info.x, y: info.y, button: 'left', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: info.x, y: info.y, button: 'left', clickCount: 1 });
  await page.sleep(350);
  return info;
}

// Prefer a real button/link by its visible text or aria-label. This avoids
// clicking a large wrapper div that merely contains the same words.
export async function pressKey(page, key, code, modifiers = 0) {
  const vk = { Escape: 27, h: 72, H: 72 }[key] ?? key.charCodeAt(0);
  await page.send('Input.dispatchKeyEvent', {
    type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, modifiers,
  });
  await page.send('Input.dispatchKeyEvent', {
    type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers,
  });
  await page.sleep(250);
}

export async function mouseClickButton(page, labels) {
  const wanted = (Array.isArray(labels) ? labels : [labels]).map((s) => s.toLowerCase());
  const info = await page.evaluate(`(() => {
    const wanted = ${JSON.stringify(wanted)};
    const btn = Array.from(document.querySelectorAll('button,a,[role="button"]')).find((el) => {
      const t = ((el.getAttribute('aria-label') || '') + ' ' + el.innerText).trim().toLowerCase();
      if (!t) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return false;
      return wanted.some((w) => t === w || t.startsWith(w));
    });
    if (!btn) return null;
    const r = btn.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), text: btn.innerText.slice(0, 80), label: btn.getAttribute('aria-label') };
  })()`);
  if (!info) return null;
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: info.x, y: info.y });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: info.x, y: info.y, button: 'left', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: info.x, y: info.y, button: 'left', clickCount: 1 });
  await page.sleep(350);
  return info;
}

// A synthetic .click() on a text node sometimes misses the card's real
// handler. Dispatching a genuine mouse press at the element's centre behaves
// exactly like a person clicking it.
export async function mouseClickText(page, labels, { double = false } = {}) {
  const wanted = (Array.isArray(labels) ? labels : [labels]).map((s) => s.toLowerCase());
  const info = await page.evaluate(`(() => {
    const wanted = ${JSON.stringify(wanted)};
    const all = Array.from(document.querySelectorAll('button,a,[role="button"],h1,h2,h3,h4,p,span,div'));
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 4 && r.height > 4 && getComputedStyle(el).visibility !== 'hidden';
    };
    const textOf = (el) => (el.innerText || el.textContent || '').trim();
    const matches = (el) => {
      const t = textOf(el).toLowerCase();
      return wanted.some((w) => t === w || t.startsWith(w)) && t.length < 120;
    };
    const leaf = all.find((el) => el.children.length === 0 && visible(el) && matches(el));
    if (!leaf) return null;
    let node = leaf;
    for (let i = 0; i < 5 && node.parentElement; i += 1) {
      const p = node.parentElement;
      if (['BUTTON', 'A'].includes(p.tagName) || p.getAttribute('role') === 'button' || (p.className || '').includes('cursor-pointer')) {
        node = p;
        break;
      }
      node = p;
    }
    const r = node.getBoundingClientRect();
    return { x: Math.round(r.left + Math.min(r.width / 2, 160)), y: Math.round(r.top + r.height / 2), tag: node.tagName, text: textOf(node).slice(0, 80) };
  })()`);
  if (!info) return null;
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: info.x, y: info.y });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: info.x, y: info.y, button: 'left', clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: info.x, y: info.y, button: 'left', clickCount: 1 });
  if (double) {
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: info.x, y: info.y, button: 'left', clickCount: 2 });
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: info.x, y: info.y, button: 'left', clickCount: 2 });
  }
  await page.sleep(350);
  return info;
}
