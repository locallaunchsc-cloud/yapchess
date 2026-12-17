import { FOUNDER_TITLE, sanitizeRank } from '../shared/wins';
import { t } from '../shared/i18n';
import { clampClipUsed } from '../shared/clips';
import { BOARD_THEMES, type BoardThemeId } from './board-theme';
import { readBoard } from './chess-ui';
import { DEFAULT_PIECE_SET, pieceSvgDocument, type PieceSetId } from './pieces';

const WINDOW_MS = 30_000;
const LETTERS: Record<string, string> = { k: 'K', q: 'Q', r: 'R', b: 'B', n: 'N', p: 'P' };

export type ClipChunk = { at: number; blob: Blob };

export function pickClipMime(supported: (mime: string) => boolean): { mime: string; ext: 'mp4' | 'webm' } | null {
  const mp4 = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4'];
  for (const mime of mp4) {
    if (supported(mime)) return { mime, ext: 'mp4' };
  }
  const webm = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'];
  for (const mime of webm) {
    if (supported(mime)) return { mime, ext: 'webm' };
  }
  return null;
}

export function clipsCapability():
  | { ok: true; mime: string; ext: 'mp4' | 'webm' }
  | { ok: false; reason: 'clip.noBoard' | 'clip.noVideo' | 'clip.noEncode' } {
  if (typeof HTMLCanvasElement === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') {
    return { ok: false, reason: 'clip.noBoard' };
  }
  if (typeof MediaRecorder === 'undefined') return { ok: false, reason: 'clip.noVideo' };
  const picked = pickClipMime((mime) => MediaRecorder.isTypeSupported(mime));
  if (!picked) return { ok: false, reason: 'clip.noEncode' };
  return { ok: true, ...picked };
}

/** Keep the first chunk (the file header) plus about the last 30 seconds. */
export function clipParts(chunks: ClipChunk[], now: number, windowMs = WINDOW_MS): Blob[] {
  if (chunks.length === 0) return [];
  const header = chunks[0]!;
  const recent = chunks.filter((chunk, index) => index > 0 && now - chunk.at <= windowMs);
  return [header.blob, ...recent.map((chunk) => chunk.blob)];
}

export const CLIP_WIDTH = 1080;
export const CLIP_HEIGHT = 1920;
const BOARD_MARGIN = 72;

type PieceImages = Map<string, HTMLImageElement>;
const pieceImages: PieceImages = new Map();

/** Load the board's own piece drawings into images the canvas can paint. */
/** Decode every piece drawing for a set so the first clip frames are not letter discs. */
export function preloadClipPieces(set: PieceSetId = DEFAULT_PIECE_SET): Promise<void> {
  if (typeof Image === 'undefined') return Promise.resolve();
  const jobs: Promise<unknown>[] = [];
  for (const color of ['w', 'b'] as const) {
    for (const type of ['k', 'q', 'r', 'b', 'n', 'p']) {
      pieceImage(color, type, set);
      const img = pieceImages.get(set + color + type);
      if (!img || (img.complete && img.naturalWidth > 0)) continue;
      jobs.push(
        typeof img.decode === 'function'
          ? img.decode().catch(() => undefined)
          : new Promise((resolve) => {
              img.addEventListener('load', () => resolve(undefined), { once: true });
              img.addEventListener('error', () => resolve(undefined), { once: true });
            }),
      );
    }
  }
  return Promise.all(jobs).then(() => undefined);
}

/** Prefer the previous segment when the one just stopped is under 1.5s and the previous one is longer. */
export function pickCapturedClip<T>(
  current: T | null,
  currentAgeMs: number,
  prior: T | null,
  priorAgeMs: number,
): T | null {
  if (current && currentAgeMs >= 1500) return current;
  if (prior && (!current || priorAgeMs >= currentAgeMs)) return prior;
  return current ?? prior;
}

function pieceImage(color: string, type: string, set: PieceSetId): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  const key = `${set}${color}${type}`;
  let img = pieceImages.get(key);
  if (!img) {
    img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(pieceSvgDocument(color === 'b' ? 'b' : 'w', type, set))}`;
    pieceImages.set(key, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, weight: number, size: number): string {
  let current = size;
  ctx.font = `${weight} ${current}px sans-serif`;
  while (current > 28 && ctx.measureText(text).width > maxWidth) {
    current -= 2;
    ctx.font = `${weight} ${current}px sans-serif`;
  }
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
  return `${cut}…`;
}

export type ClipPaintInput = {
  fen: string;
  lastMove: { from: string; to: string } | null;
  theme: BoardThemeId;
  host: string;
  now: number;
  animStart: number;
  whiteName?: string;
  blackName?: string;
  pieceSet?: PieceSetId;
  /** Plus custom watermark name. Empty keeps the default watermark. */
  clipMark?: string;
  /** Plus clip: add the HoodChess supporter mark to the watermark. */
  supporter?: boolean;
  whiteRank?: string;
  blackRank?: string;
};

function drawNameRow(ctx: CanvasRenderingContext2D, color: 'w' | 'b', name: string, y: number, left: number, right: number, rankRaw = '') {
  const rank = sanitizeRank(rankRaw);
  if (rank) return drawRankedNameRow(ctx, color, name, y, left, right, rank);
  const dot = 22;
  ctx.font = '700 58px sans-serif';
  const label = fitText(ctx, name || (color === 'w' ? 'White' : 'Black'), right - left - dot * 2 - 28, 700, 58);
  const width = ctx.measureText(label).width;
  const total = dot * 2 + 28 + width;
  const x = (CLIP_WIDTH - total) / 2;
  ctx.beginPath();
  ctx.arc(x + dot, y, dot, 0, Math.PI * 2);
  ctx.fillStyle = color === 'w' ? '#fffaf3' : '#1a1224';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#f7f1e8';
  ctx.stroke();
  ctx.fillStyle = '#f7f1e8';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + dot * 2 + 28, y + 2);
}

export function paintClip(canvas: HTMLCanvasElement, input: ClipPaintInput) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = CLIP_WIDTH;
  const H = CLIP_HEIGHT;
  if (canvas.width !== W) canvas.width = W;
  if (canvas.height !== H) canvas.height = H;
  const theme = BOARD_THEMES.find((entry) => entry.id === input.theme) ?? BOARD_THEMES[0]!;
  const set = input.pieceSet ?? DEFAULT_PIECE_SET;
  const board = W - BOARD_MARGIN * 2;
  const sq = board / 8;
  const boardX = BOARD_MARGIN;
  // Names sit at the top; the board is centered in the space left between them and the watermark.
  const namesBottom = 400;
  const watermarkY = H - 150;
  const boardTop = Math.round(namesBottom + (watermarkY - 90 - namesBottom - board) / 2);

  ctx.fillStyle = '#1a1224';
  ctx.fillRect(0, 0, W, H);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#b9a9c9';
  ctx.font = '600 34px sans-serif';
  ctx.fillText('BLACK', W / 2, 120);
  drawNameRow(ctx, 'b', input.blackName ?? '', 190, BOARD_MARGIN, W - BOARD_MARGIN, input.blackRank ?? '');
  ctx.textAlign = 'center';
  ctx.fillStyle = '#b9a9c9';
  ctx.font = '600 34px sans-serif';
  ctx.fillText('WHITE', W / 2, 270);
  drawNameRow(ctx, 'w', input.whiteName ?? '', 340, BOARD_MARGIN, W - BOARD_MARGIN, input.whiteRank ?? '');

  for (let rank = 8; rank >= 1; rank -= 1) {
    for (let file = 0; file < 8; file += 1) {
      const light = (file + rank) % 2 === 1;
      ctx.fillStyle = light ? theme.light : theme.dark;
      ctx.fillRect(boardX + file * sq, boardTop + (8 - rank) * sq, sq, sq);
    }
  }
  const pieces = readBoard(input.fen);
  let moving: { color: string; type: string; x: number; y: number } | null = null;
  if (input.lastMove) {
    const piece = pieces.get(input.lastMove.to);
    if (piece) {
      pieces.delete(input.lastMove.to);
      const from = squareOrigin(input.lastMove.from, sq);
      const to = squareOrigin(input.lastMove.to, sq);
      const t = Math.max(0, Math.min(1, (input.now - input.animStart) / 280));
      const ease = t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2;
      moving = { color: piece.color, type: piece.type, x: from.x + (to.x - from.x) * ease, y: from.y + (to.y - from.y) * ease };
    }
  }
  for (const [square, piece] of pieces) {
    const origin = squareOrigin(square, sq);
    drawPiece(ctx, piece.color, piece.type, boardX + origin.x, boardTop + origin.y, sq, set);
  }
  if (moving) drawPiece(ctx, moving.color, moving.type, boardX + moving.x, boardTop + moving.y, sq, set);

  ctx.fillStyle = '#d6ff4a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const custom = (input.clipMark ?? '').trim();
  // Plus clips carry the HoodChess supporter mark.
  const mark = input.supporter
    ? custom
      ? `${custom} · HoodChess supporter · YapChess · ${input.host}`
      : `HoodChess supporter · YapChess · ${input.host}`
    : custom
      ? `${custom} · YapChess · ${input.host}`
      : `YapChess · ${input.host}`;
  fitText(ctx, mark, W - BOARD_MARGIN * 2, 600, 44);
  ctx.fillText(mark, W / 2, watermarkY);
}

function squareOrigin(square: string, sq: number) {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]);
  return { x: file * sq, y: (8 - rank) * sq };
}

function drawPiece(
  ctx: CanvasRenderingContext2D,
  color: string,
  type: string,
  x: number,
  y: number,
  sq: number,
  set: PieceSetId,
) {
  const img = pieceImage(color, type, set);
  if (img) {
    ctx.drawImage(img, x, y, sq, sq);
    return;
  }
  // Fallback while the drawing loads: the old letter disc.
  ctx.fillStyle = color === 'w' ? '#fffaf3' : '#1a1224';
  ctx.beginPath();
  ctx.arc(x + sq / 2, y + sq / 2, sq * 0.32, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = color === 'w' ? '#24182f' : '#f7f1e8';
  ctx.font = `700 ${Math.round(sq * 0.42)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(LETTERS[type] ?? '?', x + sq / 2, y + sq / 2 + 1);
}

const CLIP_SEEN = 'yapchess-clip-seen';
const CLIP_USED = 'yapchess-clips-used';

/** The count is stored with the device id so a new browser does not inherit it. */
export function readClipUsed(raw: string | null, deviceId: string): number {
  if (!deviceId) return 0;
  try {
    const parsed = JSON.parse(raw ?? '') as { id?: unknown; used?: unknown };
    if (parsed.id !== deviceId) return 0;
    return clampClipUsed(parsed.used);
  } catch {
    return 0;
  }
}

export function loadClipUsed(deviceId: string): number {
  try {
    return readClipUsed(localStorage.getItem(CLIP_USED), deviceId);
  } catch {
    return 0;
  }
}

export function saveClipUsed(deviceId: string, used: number): number {
  const next = clampClipUsed(used);
  try {
    localStorage.setItem(CLIP_USED, JSON.stringify({ id: deviceId, used: next }));
  } catch {
    /* private mode keeps the count in memory */
  }
  return next;
}

export function clipIntroFresh(): boolean {
  try {
    return localStorage.getItem(CLIP_SEEN) !== '1';
  } catch {
    return false;
  }
}

export function markClipIntroSeen() {
  try {
    localStorage.setItem(CLIP_SEEN, '1');
  } catch {
    /* private mode */
  }
}

export async function shareClip(blob: Blob, mime: string, ext: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = new File([blob], `yapchess-clip.${ext}`, { type: mime });
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  try {
    if (nav.share && nav.canShare?.({ files: [file] })) {
      await nav.share({ files: [file], title: t('clip.shareTitle') });
      return 'shared';
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
  }
  try {
    if (nav.share) {
      await nav.share({ title: 'YapChess', text: t('clip.shareText'), url: location.href });
      return 'shared';
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
  }
  return downloadClip([blob], mime, ext) ? 'downloaded' : 'cancelled';
}

export function downloadClip(parts: Blob[], mime: string, ext: string) {
  if (parts.length === 0 || typeof document === 'undefined') return false;
  const blob = new Blob(parts, { type: mime });
  if (blob.size === 0) return false;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `yapchess-clip.${ext}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return true;
}

const RANK_COLORS: Record<string, { bg: string; fg: string }> = {
  YC: { bg: '#4fb36b', fg: '#06140a' },
  YJ: { bg: '#3f8cff', fg: '#ffffff' },
  ITT: { bg: '#b05cff', fg: '#ffffff' },
  HGM: { bg: '#c8342b', fg: '#ffffff' },
  SHGM: { bg: '#f2c230', fg: '#2a1d00' },
};

/** Same name row as drawNameRow, with a colored rank chip in front of the color dot. */
function drawRankedNameRow(
  ctx: CanvasRenderingContext2D,
  color: 'w' | 'b',
  name: string,
  y: number,
  left: number,
  right: number,
  rank: string,
) {
  const dot = 22;
  const founder = rank === 'SHGM';
  const text = founder ? FOUNDER_TITLE : rank;
  ctx.font = '800 34px sans-serif';
  const chipW = ctx.measureText(text).width + 28;
  const chipH = 50;
  const gap = 18;
  ctx.font = '700 58px sans-serif';
  const label = fitText(ctx, name || (color === 'w' ? 'White' : 'Black'), right - left - dot * 2 - 28 - chipW - gap, 700, 58);
  const width = ctx.measureText(label).width;
  const total = chipW + gap + dot * 2 + 28 + width;
  let x = (CLIP_WIDTH - total) / 2;
  const colors = RANK_COLORS[rank] ?? RANK_COLORS.YC!;
  ctx.fillStyle = colors.bg;
  ctx.beginPath();
  ctx.roundRect(x, y - chipH / 2, chipW, chipH, 10);
  ctx.fill();
  ctx.fillStyle = colors.fg;
  ctx.font = '800 34px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + chipW / 2, y + 2);
  x += chipW + gap;
  ctx.beginPath();
  ctx.arc(x + dot, y, dot, 0, Math.PI * 2);
  ctx.fillStyle = color === 'w' ? '#fffaf3' : '#1a1224';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#f7f1e8';
  ctx.stroke();
  ctx.fillStyle = '#f7f1e8';
  ctx.font = '700 58px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(label, x + dot * 2 + 28, y + 2);
}
