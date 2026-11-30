// A genuinely renderable one-page PDF for upload/viewer verification.
// The old 209-byte stub parsed as one page but had no content stream, so it
// displayed as a blank page and confused anyone reviewing the live app. This
// fixture has a real Helvetica text run and a correct xref table; PDF.js can
// extract "MGG Drive viewer check" from it.

function buildPdf() {
  const chunks = [];
  let length = 0;
  const push = (text) => {
    const bytes = Buffer.from(text, 'latin1');
    chunks.push(bytes);
    length += bytes.length;
  };

  push('%PDF-1.4\n');
  const offsets = [];
  const bodies = [
    '<</Type/Catalog/Pages 2 0 R>>',
    '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 5 0 R>>>>/Contents 4 0 R>>',
    null, // content stream, written below
    '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>',
  ];

  bodies.forEach((body, index) => {
    offsets[index + 1] = length;
    if (body === null) {
      const stream = 'BT /F1 20 Tf 72 700 Td (MGG Drive viewer check) Tj ET\n';
      push(`4 0 obj<</Length ${Buffer.byteLength(stream, 'latin1')}>>\nstream\n${stream}endstream\nendobj\n`);
    } else {
      push(`${index + 1} 0 obj${body}\nendobj\n`);
    }
  });

  const xrefOffset = length;
  push(`xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n`);
  for (let i = 1; i <= bodies.length; i++) push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  push(`trailer<</Size ${bodies.length + 1}/Root 1 0 R>>\nstartxref\n${xrefOffset}\n%%EOF\n`);
  return Buffer.concat(chunks);
}

export const PDF_BYTES = buildPdf();
