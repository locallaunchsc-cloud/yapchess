export const BOARD_THEMES = [
  { id: 'classic', name: 'Classic', light: '#f0d9b5', dark: '#b58863' },
  { id: 'green', name: 'Green', light: '#eeeed2', dark: '#769656' },
  { id: 'blue', name: 'Blue', light: '#dee3e6', dark: '#8ca2ad' },
  { id: 'purple', name: 'Purple', light: '#e6dff2', dark: '#6d5490' },
  { id: 'slate', name: 'Slate', light: '#e2e6ea', dark: '#6b7380' },
  { id: 'midnight', name: 'Midnight', light: '#4d5a6e', dark: '#232a36' },
] as const;

export type BoardThemeId = (typeof BOARD_THEMES)[number]['id'];

const KEY = 'yapchess-board';

export function isBoardTheme(value: string | null | undefined): value is BoardThemeId {
  return BOARD_THEMES.some((theme) => theme.id === value);
}

export function loadBoardTheme(): BoardThemeId {
  try {
    const saved = localStorage.getItem(KEY);
    return isBoardTheme(saved) ? saved : 'classic';
  } catch {
    return 'classic';
  }
}

export function applyBoardTheme(id: BoardThemeId) {
  document.documentElement.dataset.board = id;
}

export function saveBoardTheme(id: BoardThemeId) {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* private mode can block storage; the attribute still updates this visit */
  }
  applyBoardTheme(id);
}
