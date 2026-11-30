// GET /api/documents/[id]/file — DOWNLOAD an uploaded file document.
// Version 6.24: the access checks live in lib/document-file-access.ts so this
// route and the inline /view route used by the PDF reader enforce one ruleset.
// The only difference between the two doors is the Content-Disposition header.
import { NextResponse } from 'next/server';
import { readUploadedFile, safeFileName } from '@/lib/document-file-access';
import { safeServingMime } from '@/lib/upload-safety';

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const result = await readUploadedFile(request, id);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  const { doc, bytes } = result;
  // Copy into a plain Uint8Array: NextResponse's BodyInit type rejects Node's
  // generic Buffer type even though the runtime accepts it.
  const body = new Uint8Array(bytes.length);
  body.set(bytes);
  // v6.36 — derive the served type from the filename + bytes, never from the
  // browser-supplied value stored on the row. Downloads are always attachment.
  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': safeServingMime(doc.fileName, bytes),
      'Content-Length': String(bytes.length),
      'Content-Disposition': `attachment; filename="${safeFileName(doc.fileName)}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store, must-revalidate',
    },
  });
}
