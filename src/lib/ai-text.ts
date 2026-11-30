// Pure text helpers for the Gemini assistant — safe on BOTH the server and
// the browser (no environment access, no Node APIs), which is why they live
// apart from lib/ai-gemini.ts (the server-only half of Version 6.8).

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Turn a Gemini reply (plain text, possibly with "- " / "• " bullet lines)
// into the small HTML shape the editor accepts from insertContent. Blank
// lines become paragraph breaks, consecutive bullet lines become one list —
// so a summary lands in the document looking written, not pasted.
export function textToHtml(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let bullets: string[] = [];

  const flushBullets = () => {
    if (bullets.length === 0) return;
    out.push(`<ul>${bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>`);
    bullets = [];
  };

  for (const raw of lines) {
    const line = raw.trim();
    const bullet = /^[-•*]\s+(.*)$/.exec(line);
    if (bullet) {
      bullets.push(bullet[1]);
      continue;
    }
    flushBullets();
    if (line === '') continue;
    out.push(`<p>${escapeHtml(line)}</p>`);
  }
  flushBullets();
  return out.join('') || '<p></p>';
}
