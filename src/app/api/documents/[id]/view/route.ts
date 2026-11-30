// GET /api/documents/[id]/view — INLINE bytes for the editor's PDF reader.
// Version 6.24: same session / soft-delete / marker-only / folder-share guards
// as the download route (shared helper), but Content-Disposition says "inline"
// so the browser renders the PDF instead of saving it. No key material, base64
// or file bytes ever enter the React payload: the client fetches this URL with
// its session cookie and hands the Uint8Array straight to PDF.js.
//
// v6.36 hardening: the stored file.type came from a browser and is UNTRUSTED.
// Only a real PDF (name + magic bytes) is served inline as application/pdf.
// Everything else is forced to application/octet-stream + attachment, so an
// old row with a malicious MIME can never execute script on the app origin.
import { NextResponse } from 'next/server';
import { readUploadedFile, safeFileName } from '@/lib/document-file-access';
import { isPdfBytes, safeServingMime } from '@/lib/upload-safety';

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const result = await readUploadedFile(request, id);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  const { doc, bytes } = result;
  // Plain Uint8Array keeps BodyInit happy (Node's Buffer type is too generic
  // for the DOM lib's ArrayBufferView constraint).
  const body = new Uint8Array(bytes.length);
  body.set(bytes);
  const mime = safeServingMime(doc.fileName, bytes);
  const inlinePdf = mime === 'application/pdf' && isPdfBytes(bytes);
  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': inlinePdf ? 'application/pdf' : 'application/octet-stream',
      'Content-Length': String(bytes.length),
      // A real PDF stays inline for the reader. Any other bytes are a download,
      // whatever an older row claims their content type to be.
      'Content-Disposition': `${inlinePdf ? 'inline' : 'attachment'}; filename="${safeFileName(doc.fileName)}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store, must-revalidate',
    },
  });
}
