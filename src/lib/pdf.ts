// Version 6.42 — a tiny, dependency-free PDF writer for billing statements.
//
// The app already reads PDFs with pdf.js, but reads are not writes: pdf.js
// cannot author a document. Rather than pull a heavy generator into the
// standalone build, this emits a minimal, valid PDF 1.4 file: Helvetica text
// on A4 pages, automatic pagination, and a correct cross-reference table.
// It is deliberately limited to text lines — enough for a receipt/statement.

const PAGE_WIDTH = 595; // A4 points
const PAGE_HEIGHT = 842;
const MARGIN_X = 48;
const MARGIN_TOP = 794;
const MARGIN_BOTTOM = 48;

export interface PdfLine {
  text: string;
  size?: number;
  bold?: boolean;
  // Extra vertical space after this line (points).
  gap?: number;
}

// PDF text strings are Latin-1. Strip anything the base font cannot draw so a
// stray emoji or curly quote can never corrupt the file.
function escapeText(value: string): string {
  return value
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, '...')
    .normalize('NFKD')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function paginate(lines: PdfLine[]): string[] {
  const pages: string[] = [];
  let commands: string[] = [];
  let y = MARGIN_TOP;

  const flush = () => {
    if (commands.length > 0) pages.push(commands.join('\n'));
    commands = [];
    y = MARGIN_TOP;
  };

  for (const line of lines) {
    const size = line.size ?? 10;
    const step = size + (line.gap ?? 4);
    if (y - size < MARGIN_BOTTOM) flush();
    const font = line.bold ? '/F2' : '/F1';
    commands.push(`BT ${font} ${size} Tf 1 0 0 1 ${MARGIN_X} ${y} Tm (${escapeText(line.text)}) Tj ET`);
    y -= step;
  }
  flush();
  if (pages.length === 0) pages.push('');
  return pages;
}

export function buildSimplePdf(lines: PdfLine[]): Uint8Array {
  const pages = paginate(lines);
  const pageCount = pages.length;
  const objects: string[] = [];

  const setObject = (id: number, body: string) => {
    objects[id] = body;
  };

  const pageIds = pages.map((_, index) => 3 + index * 2);
  const contentIds = pages.map((_, index) => 4 + index * 2);
  const fontRegularId = 3 + pageCount * 2;
  const fontBoldId = fontRegularId + 1;

  setObject(1, '<< /Type /Catalog /Pages 2 0 R >>');
  setObject(
    2,
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageCount} >>`
  );

  pages.forEach((content, index) => {
    const pageId = pageIds[index];
    const contentId = contentIds[index];
    const bytes = new TextEncoder().encode(content);
    setObject(
      pageId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    setObject(contentId, `<< /Length ${bytes.length} >>\nstream\n${content}\nendstream`);
  });

  setObject(fontRegularId, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  setObject(fontBoldId, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

  const header = '%PDF-1.4\n%MGG LLP billing\n';
  let body = '';
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id += 1) {
    const object = objects[id] ?? '';
    offsets[id] = header.length + body.length;
    body += `${id} 0 obj\n${object}\nendobj\n`;
  }
  const xrefStart = header.length + body.length;
  let xref = `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1) {
    xref += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  // Every byte above is ASCII by construction, so string length === byte length.
  return new TextEncoder().encode(`${header}${body}${xref}${trailer}`);
}
