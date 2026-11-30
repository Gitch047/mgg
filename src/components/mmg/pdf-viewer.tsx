'use client';

// INLINE PDF READER — Version 6.24. PDF.js renders the actual page to a canvas
// and lays a transparent text layer over it, so the reader gets page navigation,
// zoom and selectable/searchable text without downloading the file. TipTap is
// deliberately NOT involved: it edits HTML documents, not fixed-layout PDFs.
//
// Bytes arrive from /api/documents/[id]/view, which reuses the download route's
// full ACL check but answers with Content-Disposition: inline. The worker is a
// same-origin static asset published by scripts/copy-pdf-worker.mjs.

import { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { AlertTriangle, ChevronLeft, ChevronRight, Loader2, Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { Button } from '@/components/ui/button';
import styles from './pdf-viewer.module.css';

pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

const MIN_SCALE = 0.35;
const MAX_SCALE = 3;
const clamp = (value: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, value));

export function PdfViewer({ url, title }: { url: string; title: string }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(1.2);
  // The real zoom after "fit width" is computed from the pane size; keep it in
  // state so the toolbar can display it without reading a ref during render.
  const [displayScale, setDisplayScale] = useState(1.2);
  const [fitWidth, setFitWidth] = useState(true);
  const [containerWidth, setContainerWidth] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const viewportRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const loadingTaskRef = useRef<PDFDocumentLoadingTask | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const textLayerRef = useRef<InstanceType<typeof pdfjsLib.TextLayer> | null>(null);

  // Load the bytes once per document. The fetch carries the session cookie, so
  // the URL is useless to anyone the ACL would refuse. The parent remounts this
  // component with key={url} when the document changes, so every state value is
  // already fresh here — no synchronous setState in the effect body.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      const res = await fetch(url, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`The PDF could not be loaded (${res.status}).`);
      const bytes = await res.arrayBuffer();
      // PDF.js does not bundle these data files. Without standardFontDataUrl a
      // normal PDF using Helvetica/Times/Courier loads but paints no text;
      // cmaps/wasm cover CJK and modern image codecs. All four are copied from
      // the pinned pdfjs-dist package into public/ by predev/prebuild.
      const task = pdfjsLib.getDocument({
        data: new Uint8Array(bytes),
        standardFontDataUrl: '/standard_fonts/',
        cMapUrl: '/cmaps/',
        cMapPacked: true,
        wasmUrl: '/wasm/',
      });
      loadingTaskRef.current = task;
      const doc = await task.promise;
      // The effect cleanup already called task.destroy() when the document or
      // route changed; just drop this stale result.
      if (cancelled) return;
      setPdf(doc);
      setNumPages(doc.numPages);
    })()
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'The PDF could not be opened.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      loadingTaskRef.current?.destroy();
      loadingTaskRef.current = null;
    };
  }, [url]);

  // "Fit width" follows the pane, including when the sidebar collapses.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => setContainerWidth(entries[0].contentRect.width));
    observer.observe(el);
    setContainerWidth(el.clientWidth);
    return () => observer.disconnect();
  }, []);

  // Render the current page. A new page/zoom cancels the previous render so a
  // slow page cannot paint over a newer one.
  useEffect(() => {
    if (!pdf || !canvasRef.current || !textRef.current || !pageRef.current) return;
    let cancelled = false;

    (async () => {
      try {
        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const fitted =
          fitWidth && containerWidth > 0 ? clamp((containerWidth - 32) / base.width) : scale;
        setDisplayScale(fitted);
        const viewport = page.getViewport({ scale: fitted });

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const canvas = canvasRef.current!;
        const text = textRef.current!;
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        pageRef.current!.style.width = `${viewport.width}px`;
        pageRef.current!.style.height = `${viewport.height}px`;
        text.style.width = `${viewport.width}px`;
        text.style.height = `${viewport.height}px`;
        text.replaceChildren();

        const renderTask = page.render({
          canvas,
          viewport,
          transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0],
        });
        renderTaskRef.current = renderTask;
        await renderTask.promise;
        if (cancelled) return;

        const textContent = await page.getTextContent();
        if (cancelled) return;
        const layer = new pdfjsLib.TextLayer({ textContentSource: textContent, container: text, viewport });
        textLayerRef.current = layer;
        await layer.render();
      } catch (err) {
        if (cancelled) return;
        if (err instanceof Error && err.name === 'RenderingCancelledException') return;
        setError(err instanceof Error ? err.message : 'This page could not be rendered.');
      }
    })();

    return () => {
      cancelled = true;
      try {
        renderTaskRef.current?.cancel();
      } catch {
        // A task that already finished has nothing to cancel.
      }
      try {
        textLayerRef.current?.cancel();
      } catch {
        // Same here.
      }
      renderTaskRef.current = null;
      textLayerRef.current = null;
    };
  }, [pdf, pageNumber, scale, fitWidth, containerWidth]);

  const goTo = useCallback(
    (next: number) => {
      setError(null);
      setPageNumber(Math.min(numPages, Math.max(1, next)));
    },
    [numPages]
  );
  const zoomBy = useCallback((delta: number) => {
    setError(null);
    setFitWidth(false);
    const next = clamp(displayScale + delta);
    setScale(next);
    setDisplayScale(next);
  }, [displayScale]);
  const toggleFitWidth = useCallback(() => {
    setError(null);
    setFitWidth((value) => !value);
  }, []);

  if (error) {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <span>{error} The original file is still available through Download above.</span>
      </div>
    );
  }

  if (loading || !pdf) {
    return (
      <div className="flex items-center justify-center rounded-lg border border-dashed p-10 text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Opening PDF…
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-3 py-2 print:hidden">
        <div className="flex items-center gap-1">
          <Button size="sm" variant="outline" onClick={() => goTo(pageNumber - 1)} disabled={pageNumber <= 1} aria-label="Previous page">
            <ChevronLeft />
          </Button>
          <span className="min-w-28 text-center text-xs text-muted-foreground">
            Page {pageNumber} of {numPages}
          </span>
          <Button size="sm" variant="outline" onClick={() => goTo(pageNumber + 1)} disabled={pageNumber >= numPages} aria-label="Next page">
            <ChevronRight />
          </Button>
        </div>
        <div className="flex items-center gap-1">
          <Button size="sm" variant="outline" onClick={() => zoomBy(-0.2)} disabled={fitWidth} aria-label="Zoom out">
            <ZoomOut />
          </Button>
          <span className="w-12 text-center text-xs tabular-nums text-muted-foreground">
            {Math.round(displayScale * 100)}%
          </span>
          <Button size="sm" variant="outline" onClick={() => zoomBy(0.2)} disabled={fitWidth} aria-label="Zoom in">
            <ZoomIn />
          </Button>
          <Button size="sm" variant={fitWidth ? 'secondary' : 'outline'} onClick={toggleFitWidth} aria-label="Toggle fit width">
            <Maximize2 />
            <span className="hidden sm:inline">Fit width</span>
          </Button>
        </div>
      </div>
      <div ref={viewportRef} className={styles.viewport} aria-label={`PDF pages of ${title}`}>
        <div ref={pageRef} className={styles.page}>
          <canvas ref={canvasRef} className={styles.canvas} />
          <div ref={textRef} className={styles.textLayer} />
        </div>
      </div>
    </div>
  );
}
