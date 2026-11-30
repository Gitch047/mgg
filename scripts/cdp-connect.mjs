// Connect to an already-running Chrome/Edge with remote debugging enabled.
// Used for the signed-in Google Slides hand-off; it never handles credentials.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function connectBrowser({ port = 9223, urlMatch = null } = {}) {
  let targets = [];
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      targets = await res.json();
      if (targets.some((t) => t.type === 'page' && (!urlMatch || t.url.includes(urlMatch)))) break;
    } catch {
      // browser still starting
    }
    await sleep(250);
  }
  const target = targets.find((t) => t.type === 'page' && (!urlMatch || t.url.includes(urlMatch)));
  if (!target) throw new Error(`No page target found on port ${port}${urlMatch ? ` matching ${urlMatch}` : ''}`);

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  ws.addEventListener('message', (event) => {
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.code}: ${msg.error.message}`));
      else resolve(msg.result);
    }
  });

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('DOM.enable');

  const evaluate = async (expression) => {
    const response = await send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true, userGesture: true,
    });
    if (response.exceptionDetails) {
      const detail = response.exceptionDetails.exception?.description ?? response.exceptionDetails.text;
      throw new Error(`Browser evaluation failed: ${detail}`);
    }
    return response.result?.value;
  };

  const waitFor = async (expression, timeoutMs = 30000) => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (await evaluate(`!!(${expression})`)) return true;
      await sleep(250);
    }
    throw new Error(`Timed out waiting for: ${expression}`);
  };

  const goto = async (url) => {
    await send('Page.navigate', { url });
    await waitFor('document.readyState === "complete"', 30000);
    await sleep(700);
  };

  const clickText = async (text, { contains = false, exact = false } = {}) => {
    const info = await evaluate(`(() => {
      const wanted = ${JSON.stringify(text)}.toLowerCase();
      const nodes = Array.from(document.querySelectorAll('button,a,[role="button"],[role="menuitem"],span,div')).filter((el) => {
        const raw = (el.innerText || el.getAttribute('aria-label') || '').trim();
        const value = raw.toLowerCase();
        if (!value || value.length > 120) return false;
        if (${exact} ? value !== wanted : ${contains} ? value.includes(wanted) : value.startsWith(wanted)) {
          const r = el.getBoundingClientRect();
          return r.width > 2 && r.height > 2 && getComputedStyle(el).visibility !== 'hidden';
        }
        return false;
      }).sort((a, b) => (a.innerText || '').length - (b.innerText || '').length);
      const el = nodes[0];
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), text: (el.innerText || '').slice(0, 100) };
    })()`);
    if (!info) throw new Error(`clickable text not found: ${text}`);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: info.x, y: info.y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: info.x, y: info.y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: info.x, y: info.y, button: 'left', clickCount: 1 });
    await sleep(500);
    return info;
  };

  const setFileInput = async (filePath) => {
    const { root } = await send('DOM.getDocument');
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type="file"]' });
    if (!nodeId) throw new Error('no file input found on the page');
    await send('DOM.setFileInputFiles', { files: [filePath], nodeId });
  };

  return {
    send,
    evaluate,
    waitFor,
    goto,
    sleep,
    clickText,
    setFileInput,
    async url() { return evaluate('location.href'); },
    async title() { return evaluate('document.title'); },
    async bodyText() { return evaluate('document.body.innerText.slice(0, 12000)'); },
    close() { ws.close(); },
  };
}
