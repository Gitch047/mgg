// The PUBLIC intake form's file allowlist — one source of truth for both
// doors that touch an upload (Version 6.13 production review, hardened in
// v6.36). The exact extension → MIME map now lives in upload-safety.ts:
//   - the browser input (accept attribute + a friendly pre-check), and
//   - the server route POST /api/intake (the authoritative re-check).
//
// v6.36: "extension OR MIME" is gone. A file whose name says .pdf but whose
// declared type is text/html is refused before it can ever be stored, and
// the server additionally verifies the real bytes with classifyUpload().

import { UPLOAD_EXTENSIONS, uploadPrecheckFails } from '@/lib/upload-safety';

export const INTAKE_ACCEPT_ATTRIBUTE = UPLOAD_EXTENSIONS.map((e) => `.${e}`).join(',');

// The human sentence both doors show when a file is refused.
export const INTAKE_TYPE_MESSAGE =
  'is not a file type the firm accepts here. Allowed: PDF, Word, rich text, plain text, spreadsheets and images.';

export function isAllowedIntakeFile(file: { name: string; type?: string }): boolean {
  return !uploadPrecheckFails(file);
}
