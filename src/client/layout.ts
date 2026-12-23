/**
 * Optional game-screen layouts. "classic" is the original look and stays the default.
 * The other four are the layout concepts: Across the Table, Midnight Glass, Park Bench, Broadcast.
 */
export const LAYOUTS = [
  { id: 'classic', swatch: ['#0e0b12', '#b58863'] },
  { id: 'table', swatch: ['#14100c', '#9a6236'] },
  { id: 'midnight', swatch: ['#050507', '#4a4f60'] },
  { id: 'park', swatch: ['#f4efe4', '#6f8f4e'] },
  { id: 'broadcast', swatch: ['#0e0e10', '#5b5b66'] },
] as const;

export type LayoutId = (typeof LAYOUTS)[number]['id'];

const KEY = 'yapchess-layout';

export function isLayout(value: string | null | undefined): value is LayoutId {
  return LAYOUTS.some((layout) => layout.id === value);
}

export function loadLayout(): LayoutId {
  try {
    const saved = localStorage.getItem(KEY);
    return isLayout(saved) ? saved : 'classic';
  } catch {
    return 'classic';
  }
}

export function applyLayout(id: LayoutId) {
  if (id === 'classic') delete document.documentElement.dataset.layout;
  else document.documentElement.dataset.layout = id;
}

export function saveLayout(id: LayoutId) {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* private mode can block storage; the attribute still updates this visit */
  }
  applyLayout(id);
}
