import { t, type MessageKey } from '../shared/i18n';
import type { GameResult } from '../shared/types';
import { readBoard } from './chess-ui';

export function lichessAnalysisUrl(fen: string): string {
  return `https://lichess.org/analysis/standard/${fen.trim().replace(/ /g, '_')}`;
}

export function siteHost(): string {
  return window.location.host || 'yapchess';
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', 'true');
      area.style.position = 'fixed';
      area.style.left = '-9999px';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export function resultLine(result: GameResult): string {
  if (result.reason === 'abandoned') return t('result.abandoned');
  if (result.winner === 'white') return t('result.white');
  if (result.winner === 'black') return t('result.black');
  return t('result.draw');
}

const REASONS: Record<string, MessageKey> = {
  checkmate: 'reason.checkmate',
  resignation: 'reason.resignation',
  timeout: 'reason.timeout',
  disconnect: 'reason.disconnect',
  skip: 'reason.skip',
  stalemate: 'reason.stalemate',
  threefold: 'reason.threefold',
  'fifty-move': 'reason.fifty',
  insufficient: 'reason.insufficient',
  agreement: 'reason.agreement',
  'timeout-insufficient': 'reason.timeoutInsufficient',
  abandoned: 'reason.abandoned',
};

export function reasonLabel(reason: string): string {
  const key = REASONS[reason];
  return key ? t(key) : reason;
}

export async function downloadShareCard(input: {
  result: GameResult;
  whiteName: string;
  blackName: string;
  fen: string;
  host: string;
}) {
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 630;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  drawCard(ctx, input);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'yapchess.png';
  link.click();
  URL.revokeObjectURL(url);
}

function boardPaint(): { light: string; dark: string } {
  const style = getComputedStyle(document.documentElement);
  const light = style.getPropertyValue('--board-light').trim();
  const dark = style.getPropertyValue('--board-dark').trim();
  return { light: light || '#f0d9b5', dark: dark || '#b58863' };
}

function drawCard(
  ctx: CanvasRenderingContext2D,
  input: { result: GameResult; whiteName: string; blackName: string; fen: string; host: string },
) {
  const gradient = ctx.createLinearGradient(0, 0, 1200, 630);
  gradient.addColorStop(0, '#1a1224');
  gradient.addColorStop(1, '#0e0b12');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 1200, 630);
  ctx.fillStyle = '#d6ff4a';
  ctx.beginPath();
  ctx.arc(1080, 80, 140, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ff4d8d';
  ctx.beginPath();
  ctx.arc(80, 560, 90, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#f6f1ea';
  ctx.font = '700 42px Outfit, sans-serif';
  ctx.fillText('YapChess', 72, 96);
  ctx.fillStyle = '#d6ff4a';
  ctx.font = '800 78px Syne, Outfit, sans-serif';
  ctx.fillText(resultLine(input.result), 72, 200);
  ctx.fillStyle = '#f6f1ea';
  ctx.font = '500 32px Outfit, sans-serif';
  ctx.fillText(reasonLabel(input.result.reason), 72, 252);
  ctx.font = '500 28px Outfit, sans-serif';
  ctx.fillText(`${t('card.white')}  ${input.whiteName}`, 72, 360);
  ctx.fillText(`${t('card.black')}  ${input.blackName}`, 72, 408);
  ctx.fillStyle = '#d6ff4a';
  ctx.font = '700 30px Outfit, sans-serif';
  ctx.fillText(input.host, 72, 540);

  const board = 440;
  const originX = 700;
  const originY = 96;
  const square = board / 8;
  const pieces = readBoard(input.fen);
  for (let rank = 0; rank < 8; rank += 1) {
    for (let file = 0; file < 8; file += 1) {
      const light = (file + rank) % 2 === 0;
      const colors = boardPaint();
      ctx.fillStyle = light ? colors.light : colors.dark;
      ctx.fillRect(originX + file * square, originY + rank * square, square, square);
      const name = `${'abcdefgh'[file]}${8 - rank}`;
      const piece = pieces.get(name);
      if (piece) drawGlyph(ctx, originX + file * square, originY + rank * square, square, piece.color, piece.type);
    }
  }
}

function drawGlyph(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: 'w' | 'b',
  type: string,
) {
  ctx.save();
  ctx.translate(x + size * 0.5, y + size * 0.54);
  ctx.fillStyle = color === 'w' ? '#fffaf3' : '#1a1224';
  ctx.strokeStyle = color === 'w' ? '#24182f' : '#f7f1e8';
  ctx.lineWidth = size * 0.045;
  const r = size * 0.16;
  if (type === 'p') {
    ctx.beginPath();
    ctx.arc(0, -size * 0.16, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (type === 'k') {
    ctx.fillRect(-size * 0.04, -size * 0.28, size * 0.08, size * 0.22);
    ctx.fillRect(-size * 0.11, -size * 0.21, size * 0.22, size * 0.08);
  } else if (type === 'q' || type === 'b' || type === 'r' || type === 'n') {
    ctx.beginPath();
    ctx.moveTo(-size * 0.2, size * 0.08);
    ctx.lineTo(-size * 0.12, -size * 0.16);
    ctx.lineTo(0, -size * 0.02);
    ctx.lineTo(size * 0.12, -size * 0.18);
    ctx.lineTo(size * 0.2, size * 0.08);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.ellipse(0, size * 0.16, size * 0.2, size * 0.08, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}
