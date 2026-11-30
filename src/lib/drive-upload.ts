// Version 6.15 — the DRIVE UPLOAD limits, one source of truth for both doors:
//   - the browser (the destination dialog pre-checks every dropped file so
//     surprises happen BEFORE the upload, not after), and
//   - the server route POST /api/drive/upload (the authoritative re-check).
// The file-type allowlist itself still lives in intake-files.ts — the drive
// accepts exactly what a law firm actually files (PDF, Word, rich/plain text,
// spreadsheets and images), which is the same list the public intake form
// trusts. One allowlist, two doors, zero drift.
import { INTAKE_TYPE_MESSAGE, isAllowedIntakeFile } from '@/lib/intake-files';

// Per-file cap. The bytes are stored as base64 inside the SQLite document row
// (a 10 MB file becomes ~13.3 MB of text), which keeps the demo simple while
// still leaving plenty of headroom for the PDFs, scans and photos a firm
// exchanges day to day.
// Module-internal on purpose (v6.15.1 audit): the cap travels in the messages
// (driveUploadProblem / driveUploadProblemMessage), so nobody needs to import
// the raw number — and the raw number must stay one source of truth.
const MAX_DRIVE_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB per file

export function humanBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

// The client-side pre-check: WHY would this file be refused? Returns null for
// a file that will be accepted. The server route repeats the same two checks —
// the browser pre-check is a kindness, never the security boundary.
// Module-internal on purpose (v6.15.1 audit): callers receive it via
// inference from driveUploadProblem() and never need to name the type.
type DriveUploadProblem = 'too-large' | 'type';

export function driveUploadProblem(file: { name: string; size: number; type?: string }): DriveUploadProblem | null {
  if (file.size > MAX_DRIVE_UPLOAD_BYTES) return 'too-large';
  if (!isAllowedIntakeFile(file)) return 'type';
  return null;
}

// The human sentence the progress list shows for each refusal.
export function driveUploadProblemMessage(problem: DriveUploadProblem): string {
  if (problem === 'too-large') {
    return `Larger than ${humanBytes(MAX_DRIVE_UPLOAD_BYTES)} — skipped`;
  }
  return `Skipped: ${INTAKE_TYPE_MESSAGE}`;
}
