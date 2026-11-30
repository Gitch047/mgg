// SERVER-AUTHORITATIVE UPLOAD SAFETY — v6.36 (production hardening).
//
// The old rule was "extension OR MIME" and the browser's declared
// file.type was written straight onto the Document row. That meant a file
// named brief.pdf with type text/html was served INLINE from /view with
// Content-Type: text/html — stored XSS on the app origin. Never again.
//
// One exact map is the source of truth. A file is accepted only when its
// extension is known, its declared type (when present) agrees, and its
// leading bytes match the format the extension claims. What we STORE is
// the canonical MIME from this map, never a browser-supplied string.
//
// A document's stored fileType is treated as untrusted on the read side
// too: safeServingMime() re-derives it from the filename and the bytes.

const MIME_BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  rtf: 'application/rtf',
  txt: 'text/plain',
  csv: 'text/csv',
  md: 'text/markdown',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

// Types that can execute script in a browser when opened inline. They are
// never accepted, whatever the filename says.
const ACTIVE_MIME_PREFIXES = [
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'text/xml',
  'application/xml',
  'application/javascript',
  'text/javascript',
];

export const UPLOAD_EXTENSIONS = Object.keys(MIME_BY_EXTENSION);

export function extensionOf(name: string): string {
  const lower = name.toLowerCase();
  const dot = lower.lastIndexOf('.');
  return dot >= 0 ? lower.slice(dot + 1) : '';
}

function canonicalMime(ext: string): string | null {
  return MIME_BY_EXTENSION[ext] ?? null;
}

function hasMagic(bytes: Uint8Array, magic: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + magic.length) return false;
  return magic.every((byte, i) => bytes[offset + i] === byte);
}

const OLE2 = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;
const ZIP = [0x50, 0x4b, 0x03, 0x04] as const;
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const JPEG = [0xff, 0xd8, 0xff] as const;
const GIF = [0x47, 0x49, 0x46, 0x38] as const;

function bytesMatchFormat(ext: string, bytes: Uint8Array): boolean {
  switch (ext) {
    case 'pdf':
      return hasMagic(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
    case 'doc':
    case 'xls':
      return hasMagic(bytes, OLE2);
    case 'docx':
    case 'xlsx':
      return hasMagic(bytes, ZIP);
    case 'png':
      return hasMagic(bytes, PNG);
    case 'jpg':
    case 'jpeg':
      return hasMagic(bytes, JPEG);
    case 'gif':
      return hasMagic(bytes, GIF);
    case 'webp':
      return hasMagic(bytes, [0x52, 0x49, 0x46, 0x46]) && hasMagic(bytes, [0x57, 0x45, 0x42, 0x50], 8);
    case 'rtf':
      return hasMagic(bytes, [0x7b, 0x5c, 0x72, 0x74, 0x66]); // {\rtf
    case 'txt':
    case 'csv':
    case 'md':
      // Plain text: reject embedded NULs (a binary masquerading as text).
      return !bytes.includes(0);
    default:
      return false;
  }
}

function declaredTypeAgrees(declared: string, mime: string, ext: string): boolean {
  const type = declared.trim().toLowerCase();
  if (!type) return true; // Honest old uploads can leave the type empty.
  if (ACTIVE_MIME_PREFIXES.some((p) => type.startsWith(p))) return false;
  if (type === 'application/octet-stream') return true; // Browser didn't know.
  if (type === mime) return true;
  // A few harmless, widely-sent aliases.
  if (ext === 'txt' && (type === 'text/plain' || type === 'application/txt')) return true;
  if (ext === 'csv' && (type === 'text/csv' || type === 'text/plain')) return true;
  if (ext === 'md' && (type === 'text/markdown' || type === 'text/plain')) return true;
  if (ext === 'jpg' || ext === 'jpeg') return type === 'image/jpeg' || type === 'image/pjpeg';
  return false;
}

export type ClassifiedUpload =
  | { ok: true; mime: string; extension: string }
  | { ok: false; reason: 'type' | 'mismatch' };

/** Authoritative upload check. Call only on the server, with the real bytes. */
export function classifyUpload(file: { name: string; type?: string }, bytes: Uint8Array): ClassifiedUpload {
  const ext = extensionOf(file.name);
  const mime = canonicalMime(ext);
  if (!mime) return { ok: false, reason: 'type' };
  const declared = file.type ?? '';
  if (ACTIVE_MIME_PREFIXES.some((p) => declared.toLowerCase().startsWith(p))) return { ok: false, reason: 'type' };
  if (!declaredTypeAgrees(declared, mime, ext)) return { ok: false, reason: 'mismatch' };
  if (!bytesMatchFormat(ext, bytes)) return { ok: false, reason: 'mismatch' };
  return { ok: true, mime, extension: ext };
}

/** Browser-friendly pre-check: extension + declared type, no bytes yet. */
export function uploadPrecheckFails(file: { name: string; type?: string }): boolean {
  const ext = extensionOf(file.name);
  const mime = canonicalMime(ext);
  if (!mime) return true;
  const declared = file.type ?? '';
  if (ACTIVE_MIME_PREFIXES.some((p) => declared.toLowerCase().startsWith(p))) return true;
  return !declaredTypeAgrees(declared, mime, ext);
}

export function isPdfBytes(bytes: Uint8Array): boolean {
  return hasMagic(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]);
}

/**
 * Re-derive a safe MIME for a stored upload. Never trust doc.fileType: it
 * came from a browser in an older version. If the name/bytes disagree, the
 * caller must force download rather than inline rendering.
 */
export function safeServingMime(fileName: string, bytes: Uint8Array): string {
  const mime = canonicalMime(extensionOf(fileName));
  if (!mime) return 'application/octet-stream';
  if (mime === 'application/pdf' && !isPdfBytes(bytes)) return 'application/octet-stream';
  if (mime === 'image/png' && !hasMagic(bytes, PNG)) return 'application/octet-stream';
  if ((mime === 'image/jpeg') && !hasMagic(bytes, JPEG)) return 'application/octet-stream';
  if (mime === 'image/gif' && !hasMagic(bytes, GIF)) return 'application/octet-stream';
  if (mime === 'image/webp' && !(hasMagic(bytes, [0x52, 0x49, 0x46, 0x46]) && hasMagic(bytes, [0x57, 0x45, 0x42, 0x50], 8))) {
    return 'application/octet-stream';
  }
  return mime;
}
