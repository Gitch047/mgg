// v6.38 — the advocate decides how much room the document and AI rail get.
//
// This is a browser presentation preference, not matter data. It is loaded
// after hydration for the same reason as page setup: the server must render
// the default width so the first client render matches it exactly.

export const RAIL_MIN_WIDTH = 320;
export const RAIL_MAX_WIDTH = 900;
export const RAIL_DEFAULT_WIDTH = 350;
export const RAIL_WIDE_WIDTH = 620;

const STORAGE_KEY = 'mmg:ai-rail-layout';

export type RailLayout = {
  width: number;
  wide: boolean;
};

export const DEFAULT_RAIL_LAYOUT: RailLayout = {
  width: RAIL_DEFAULT_WIDTH,
  wide: false,
};

export function clampRailWidth(width: number, viewportWidth?: number): number {
  // Leave the writing surface usable. On a 1280px screen the rail can still
  // grow to 800px; on a very wide screen it stops at 900px.
  const room = viewportWidth ? viewportWidth - 460 : RAIL_MAX_WIDTH;
  const max = Math.max(RAIL_MIN_WIDTH, Math.min(RAIL_MAX_WIDTH, room));
  if (!Number.isFinite(width)) return RAIL_DEFAULT_WIDTH;
  return Math.min(max, Math.max(RAIL_MIN_WIDTH, Math.round(width)));
}

export function loadRailLayout(): RailLayout {
  if (typeof window === 'undefined') return { ...DEFAULT_RAIL_LAYOUT };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_RAIL_LAYOUT };
    const parsed = JSON.parse(raw) as Partial<RailLayout>;
    return {
      width: clampRailWidth(Number(parsed.width), window.innerWidth),
      wide: parsed.wide === true,
    };
  } catch {
    return { ...DEFAULT_RAIL_LAYOUT };
  }
}

export function saveRailLayout(layout: RailLayout): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
  } catch {
    // Private browsing or a full storage quota must not break the editor.
  }
}
