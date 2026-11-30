// scripts/copy-pdf-worker.mjs — publish PDF.js's static assets.
// Runs automatically before `npm run dev` and `npm run build` (predev/prebuild).
//
// The viewer sets GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs" and
// passes /standard_fonts/, /cmaps/ and /wasm/ to getDocument(). Putting all of
// them in public/ keeps them same-origin with the session cookie and means
// Next.js never has to bundle megabytes of worker/font data into the page
// chunk. Generated files are gitignored: they come from the pinned pdfjs-dist
// dependency, not from hand-edited source.

import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const pdfjs = join(process.cwd(), "node_modules", "pdfjs-dist");
const publicDir = join(process.cwd(), "public");

if (!existsSync(join(pdfjs, "build", "pdf.worker.min.mjs"))) {
  console.error("[copy-pdf-worker] pdfjs-dist not found. Run npm install first.");
  process.exit(1);
}

mkdirSync(publicDir, { recursive: true });

const assets = [
  [join(pdfjs, "build", "pdf.worker.min.mjs"), join(publicDir, "pdf.worker.min.mjs")],
  [join(pdfjs, "standard_fonts"), join(publicDir, "standard_fonts")],
  [join(pdfjs, "cmaps"), join(publicDir, "cmaps")],
  [join(pdfjs, "wasm"), join(publicDir, "wasm")],
];

for (const [source, dest] of assets) {
  if (!existsSync(source)) {
    console.error(`[copy-pdf-worker] Missing ${source}. Run npm install first.`);
    process.exit(1);
  }
  // Replace, never merge, so an upgraded pdfjs-dist cannot leave stale files.
  rmSync(dest, { recursive: true, force: true });
  cpSync(source, dest, { recursive: true });
}

console.log("[copy-pdf-worker] Published worker, standard fonts, cmaps and wasm to public/ for the inline PDF reader.");
