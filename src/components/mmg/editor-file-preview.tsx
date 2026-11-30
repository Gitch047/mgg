'use client';

// FILE PREVIEW — Version 6.6: uploaded documents open INSIDE the editor
// instead of dead-ending on a download card. One component, five honest
// shapes, decided by the file's own type:
//   PDF  -> PDF.js renders real pages inside the app (page navigation, zoom,
//           selectable text) from the ACL-protected /view route; the original
//           file still downloads from /file and an "Open PDF" link opens the
//           same inline reader in a new tab.
//   IMAGE -> a plain <img>, full width of the page.
//   TEXT (.txt/.csv/.md) -> fetched and shown as readable text.
//   DOCX -> mammoth.js converts it to HTML in the browser (the file never
//           leaves the machine) and "Edit as document" turns that HTML into
//           a real editable LexDrive document — the original upload stays
//           stored and downloadable, and the server writes a
//           CONVERTED_TO_DOCUMENT audit row (see PATCH /api/documents/[id]).
//   anything else -> the honest download card (we do not pretend to render
//           formats we cannot).
import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import DOMPurify from 'dompurify';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { AlertTriangle, ExternalLink, FileDown, FileText, Loader2, PenLine } from 'lucide-react';
import { toast } from 'sonner';
import { canEditDocument } from '@/lib/acl';
import { MmgApiError, patchDocument } from '@/lib/mmg-api';
import type { FullDocument, LexUser } from '@/lib/mmg-types';

// PDF.js is ~1 MB and browser-only: never ship it in the editor's first chunk.
// The reader fetches its bytes from the ACL-protected /view route (not /file,
// which deliberately forces a download).
const PdfViewer = dynamic(() => import('./pdf-viewer').then((m) => m.PdfViewer), {
  ssr: false,
  loading: () => (
    <div className="flex items-center justify-center rounded-lg border border-dashed p-10 text-sm text-muted-foreground">
      <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Opening PDF reader…
    </div>
  ),
});

export type UploadKind = 'pdf' | 'image' | 'text' | 'docx' | 'card';

export function detectUploadKind(fileType: string | null, fileName: string | null): UploadKind {
  const name = (fileName ?? '').toLowerCase();
  const type = (fileType ?? '').toLowerCase();
  // v6.36 — the file NAME decides the preview. A row whose stored MIME was
  // forged by an old upload must not steer us into an inline PDF/image view;
  // /view and /file also re-derive the response type from name + bytes.
  if (name.endsWith('.pdf')) return 'pdf';
  if (/\.(jpe?g|png|webp|gif)$/.test(name)) return 'image';
  // Only the MODERN Word format converts; legacy .doc honestly stays a card.
  if (name.endsWith('.docx')) return 'docx';
  if (/\.(txt|csv|md|log)$/.test(name)) return 'text';
  // Legacy rows without a usable name: accept only exact, non-active types.
  if (type === 'application/pdf') return 'pdf';
  if (['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(type)) return 'image';
  if (type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return 'docx';
  if (['text/plain', 'text/csv', 'text/markdown', 'application/rtf'].includes(type)) return 'text';
  return 'card';
}

export function fileSizeLabel(size: number | null | undefined): string | null {
  if (!size) return null;
  return size < 1024 * 1024 ? `${Math.max(1, Math.round(size / 1024))} KB` : `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

// Version 6.13 (production review) — mammoth converts whatever the uploaded
// document contains; it does NOT promise safe HTML. A crafted .docx (it only
// takes the PUBLIC intake form to land one) could carry a javascript: link or
// event-handler attributes that would run in the reader's session the moment
// this preview rendered the markup raw. Every HTML string mammoth produces is
// therefore forced through DOMPurify before it is displayed (preview) or
// stored (Edit as document): the html profile keeps the tags a legal document
// needs and strips scripts, event handlers and javascript: URLs.
function sanitizeDocxHtml(html: string): string {
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, FORBID_ATTR: ['style'] });
}

// Escape plain text into the paragraphs a TipTap document expects, so a
// .txt upload converts into a normal written document line by line.
function textToParagraphs(text: string): string {
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const lines = escaped.split(/\r?\n/);
  return lines.map((line) => `<p>${line || '<br></br>'}</p>`).join('');
}

// Fetch the upload's bytes through the same door that opened the document —
// the share rules were already checked before this component ever rendered.
async function fetchFileBytes(docId: string): Promise<ArrayBuffer> {
  const res = await fetch(`/api/documents/${docId}/file`);
  if (!res.ok) throw new MmgApiError(res.status, `The file could not be loaded (${res.status}).`);
  return res.arrayBuffer();
}

export function UploadedFileView({
  user,
  doc,
  onConverted,
}: {
  user: LexUser;
  doc: FullDocument;
  onConverted: (doc: FullDocument) => void;
}) {
  const kind = detectUploadKind(doc.fileType, doc.fileName);
  const fileUrl = `/api/documents/${doc.id}/file`;
  const viewUrl = `/api/documents/${doc.id}/view`;
  const canConvert = canEditDocument(user.role, doc.isConfidential) && (kind === 'docx' || kind === 'text');

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <p className="text-xs text-muted-foreground">
          Uploaded file <span className="font-medium text-foreground">{doc.fileName}</span>
          {fileSizeLabel(doc.fileSize) ? ` · ${fileSizeLabel(doc.fileSize)}` : ''} — attached through the intake form.
          {kind === 'card' ? ' This format opens in its own app; download it below.' : ''}
        </p>
        <div className="flex items-center gap-2">
          {canConvert && <ConvertButton user={user} doc={doc} onConverted={onConverted} isText={kind === 'text'} />}
          {kind === 'pdf' && (
            <a
              href={viewUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-2 rounded-md border bg-card px-3 text-sm font-medium shadow-sm transition-colors hover:bg-accent"
            >
              <ExternalLink className="h-4 w-4" />
              Open PDF
            </a>
          )}
          <a
            href={fileUrl}
            download={doc.fileName ?? undefined}
            className="inline-flex h-8 items-center gap-2 rounded-md border bg-card px-3 text-sm font-medium shadow-sm transition-colors hover:bg-accent"
          >
            <FileDown className="h-4 w-4" />
            Download
          </a>
        </div>
      </div>
      {kind === 'pdf' && <PdfPreview url={viewUrl} title={doc.title} />}
      {kind === 'image' && <ImagePreview url={fileUrl} title={doc.title} />}
      {kind === 'text' && <TextPreview docId={doc.id} />}
      {kind === 'docx' && <DocxPreview docId={doc.id} fileName={doc.fileName ?? 'document.docx'} />}
      {kind === 'card' && <LegacyFileCard doc={doc} />}
    </div>
  );
}

function ConvertButton({
  user,
  doc,
  onConverted,
  isText,
}: {
  user: LexUser;
  doc: FullDocument;
  onConverted: (doc: FullDocument) => void;
  isText: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const convert = async () => {
    setBusy(true);
    try {
      const bytes = await fetchFileBytes(doc.id);
      let html: string;
      if (isText) {
        html = textToParagraphs(new TextDecoder().decode(bytes));
      } else {
        // Dynamic import: mammoth only ever loads in the browser, on demand.
        const mammoth = await import('mammoth');
        const result = await mammoth.convertToHtml({ arrayBuffer: bytes });
        html = sanitizeDocxHtml(result.value && result.value.length > 0 ? result.value : '<p></p>');
        if (result.messages.length > 0) {
          toast.info('Some formatting was simplified during conversion.', {
            description: 'The original file keeps every detail and stays downloadable.',
          });
        }
      }
      const res = await patchDocument(user.id, doc.id, { content: html, convertedFromUpload: true });
      toast.success('Converted to an editable document', {
        description: `"${res.document.title}" is now editable. The original ${doc.fileName ?? 'file'} is preserved.`,
      });
      onConverted(res.document);
    } catch (err) {
      toast.error(err instanceof MmgApiError ? err.errorText : 'The conversion failed. The file was not changed.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button size="sm" className="h-8 gap-2" disabled={busy} onClick={() => void convert()}>
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <PenLine className="h-4 w-4" />}
      Edit as document
    </Button>
  );
}

function PreviewFrame({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <Card className="overflow-hidden p-0">
      <div aria-label={label}>{children}</div>
    </Card>
  );
}

function PdfPreview({ url, title }: { url: string; title: string }) {
  return (
    <PreviewFrame label="PDF preview">
      <PdfViewer key={url} url={url} title={title} />
    </PreviewFrame>
  );
}

function ImagePreview({ url, title }: { url: string; title: string }) {
  return (
    <PreviewFrame label="Image preview">
      {/* The bytes come from our own audited endpoint under the session's
          access rules — a plain img is deliberate here, not an oversight. */}
      <img src={url} alt={`Uploaded image: ${title}`} className="mx-auto max-h-[75vh] w-auto bg-white p-2" />
    </PreviewFrame>
  );
}

function TextPreview({ docId }: { docId: string }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const bytes = await fetchFileBytes(docId);
        if (!cancelled) setText(new TextDecoder().decode(bytes));
      } catch {
        if (!cancelled) setError('The file could not be read. Try downloading it instead.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [docId]);
  if (error) {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        {error}
      </div>
    );
  }
  if (text === null) {
    return (
      <div className="flex items-center justify-center rounded-lg border border-dashed p-10 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Reading the file…
      </div>
    );
  }
  return (
    <PreviewFrame label="Text preview">
      <pre className="mmg-prose max-h-[75vh] overflow-auto whitespace-pre-wrap break-words px-5 py-4 font-mono text-[13px] leading-relaxed sm:px-8 sm:py-6">
        {text}
      </pre>
    </PreviewFrame>
  );
}

function DocxPreview({ docId, fileName }: { docId: string; fileName: string }) {
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const bytes = await fetchFileBytes(docId);
        const mammoth = await import('mammoth');
        const result = await mammoth.convertToHtml({ arrayBuffer: bytes });
        if (cancelled) return;
        const clean = sanitizeDocxHtml(result.value ?? '');
        if (clean.trim().length > 0) {
          setHtml(clean);
        } else {
          setError('This document appears to be empty.');
        }
      } catch {
        if (!cancelled) setError('The Word file could not be converted for reading. It still downloads perfectly — and the original format stays untouched.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [docId]);
  if (error) {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        {error}
      </div>
    );
  }
  if (html === null) {
    return (
      <div className="flex items-center justify-center rounded-lg border border-dashed p-10 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Converting {fileName}…
      </div>
    );
  }
  return (
    <PreviewFrame label="Word document preview">
      <div className="border-b bg-muted/50 px-5 py-2 text-xs text-muted-foreground sm:px-8">
        Converted for reading with mammoth — headings, lists and emphasis survive; fonts, colours and page layout are simplified. The original file is untouched.
      </div>
      {/* mammoth's output is SANITIZED (see sanitizeDocxHtml above) before it
          reaches this read-only render — the preview can never become a
          script runner. TipTap would normalise the same markup on conversion. */}
      <div className="mmg-prose px-5 py-4 sm:px-8 sm:py-6" dangerouslySetInnerHTML={{ __html: html }} />
    </PreviewFrame>
  );
}

// The honest fallback for formats we cannot render (legacy .doc, spreadsheets,
// archives…) — the same card V6.5 showed, now with clearer wording.
function LegacyFileCard({ doc }: { doc: FullDocument }) {
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center gap-4">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <FileText className="h-6 w-6" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{doc.fileName}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {fileSizeLabel(doc.fileSize) ? `${fileSizeLabel(doc.fileSize)} · ` : ''}
            This format does not preview inside LexDrive — download it and open it in its own app.
          </p>
        </div>
        <a
          href={`/api/documents/${doc.id}/file`}
          download={doc.fileName ?? undefined}
          className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90"
        >
          <FileDown className="h-4 w-4" />
          Download
        </a>
      </div>
    </Card>
  );
}
