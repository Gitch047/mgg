// LexDrive page setup — Version 6.7.
//
// File > Page setup holds the print answers: paper size, orientation and
// margin. They are a preference of the WRITER'S browser, not a property of
// the document — two people can print the same paper differently — so they
// live in localStorage, not in the database. The editor applies them to the
// on-screen page and to the @page rule the browser print dialog obeys.
export interface PageSetup {
  paper: 'A4' | 'Letter';
  orientation: 'portrait' | 'landscape';
  margin: 'narrow' | 'normal' | 'wide';
}

export const DEFAULT_PAGE_SETUP: PageSetup = { paper: 'A4', orientation: 'portrait', margin: 'normal' };

const STORAGE_KEY = 'lexdrive-page-setup';

export function loadPageSetup(): PageSetup {
  if (typeof window === 'undefined') return DEFAULT_PAGE_SETUP;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PAGE_SETUP;
    const parsed = JSON.parse(raw) as Partial<PageSetup>;
    const paper = parsed.paper === 'Letter' ? 'Letter' : 'A4';
    const orientation = parsed.orientation === 'landscape' ? 'landscape' : 'portrait';
    const margin = parsed.margin === 'narrow' || parsed.margin === 'wide' ? parsed.margin : 'normal';
    return { paper, orientation, margin };
  } catch {
    return DEFAULT_PAGE_SETUP;
  }
}

export function savePageSetup(setup: PageSetup): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(setup));
  } catch {
    // Private-mode browsers refuse localStorage — page setup just stops
    // remembering itself; nothing else is affected.
  }
}

// The on-screen page is the real paper at 96 dpi: A4 is 210×297 mm
// (≈794×1123 px), US Letter is 216×279 mm (≈816×1056 px). Landscape swaps.
export function pageWidthPx(setup: PageSetup): number {
  const portrait = setup.orientation === 'portrait';
  if (setup.paper === 'A4') return portrait ? 794 : 1123;
  return portrait ? 816 : 1056;
}

// Screen padding and the print margin both follow the same three names.
const MARGIN_MM: Record<PageSetup['margin'], string> = { narrow: '12mm', normal: '20mm', wide: '28mm' };
const MARGIN_PX: Record<PageSetup['margin'], number> = { narrow: 34, normal: 56, wide: 84 };

export const printMargin = (setup: PageSetup): string => MARGIN_MM[setup.margin];
export const pagePaddingPx = (setup: PageSetup): number => MARGIN_PX[setup.margin];
