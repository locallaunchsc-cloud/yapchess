/**
 * Rebuild public/og.png and public/og-v2.png.
 * Link previews use /og-v2.png so a new image URL bypasses cached copies of /og.png.
 *
 * The previous file was a screenshot of a CSS grid whose rows were content-sized.
 * Piece art on the back ranks and pawn ranks stretched those rows, and the four
 * empty middle ranks collapsed, so the 360px frame looked square while the
 * squares did not. This page paints eight explicit 45px rows and columns.
 */
import { chromium } from '@playwright/test';
import { copyFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(root, 'public/og.png');
const preview = resolve(root, 'public/og-v2.png');
const htmlPath = '/tmp/yapchess-og.html';
const font = (path) => `file://${resolve(root, path)}`;

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function pieces(fen) {
  const map = new Map();
  fen
    .split(' ')[0]
    .split('/')
    .forEach((row, rankIndex) => {
      let file = 0;
      for (const ch of row) {
        if (/\d/.test(ch)) file += Number(ch);
        else {
          map.set(`${'abcdefgh'[file]}${8 - rankIndex}`, {
            color: ch === ch.toUpperCase() ? 'w' : 'b',
            type: ch.toLowerCase(),
          });
          file += 1;
        }
      }
    });
  return map;
}

function shape(type, stroke) {
  if (type === 'p') {
    return `<circle cx="22.5" cy="13" r="6.5"/><path d="M14.5 37.5h16l-2.2-11a9 9 0 0 0-11.6 0z"/><rect x="13" y="37" width="19" height="4" rx="1.2"/>`;
  }
  if (type === 'r') {
    return `<path d="M11 13h6.5v5.5h4V13h4v5.5h4V13H36v9.5l-3.2 3.2V33H14.2v-7.3L11 22.5z"/><rect x="12" y="33.5" width="21" height="3.2" rx="1"/><rect x="11" y="37.2" width="23" height="3.4" rx="1"/>`;
  }
  if (type === 'n') {
    return `<path d="M12 38.5h20.5v-3.2l-1.6-1.4 1.2-6.2 5.2-3.6c2.6-1.8 3.6-5.2 2.2-8.2-1.2-2.6-4-4.2-7-3.4-1.6.4-2.8 1.4-3.4 1.6l-2.4-3.4-4.6 2.4 1.4 4.2-5.6 6.4-1.2 7.2-4.1 4.2z"/><circle cx="24.5" cy="14.5" r="1.3" fill="${stroke}" stroke="none"/>`;
  }
  if (type === 'b') {
    return `<circle cx="22.5" cy="9" r="3.1"/><path d="M22.5 13.2c7 4.2 10 10.4 7.6 17.3H14.9c-2.4-6.9.6-13.1 7.6-17.3z"/><path d="M22.5 16.5v8.5"/><path d="M18.8 20.6h7.4"/><rect x="13" y="32.2" width="19" height="3.2" rx="1"/><rect x="12" y="36.4" width="21" height="3.6" rx="1"/>`;
  }
  if (type === 'q') {
    return `<circle cx="9.5" cy="15" r="2.3"/><circle cx="16" cy="11.2" r="2.3"/><circle cx="22.5" cy="8.8" r="2.5"/><circle cx="29" cy="11.2" r="2.3"/><circle cx="35.5" cy="15" r="2.3"/><path d="M10 17.2 14.2 31h16.6l4.2-13.8-6.2 5.6-6.3-7.2-6.3 7.2z"/><rect x="13" y="32" width="19" height="3" rx="1"/><rect x="12" y="36.2" width="21" height="3.6" rx="1"/>`;
  }
  return `<path d="M20.6 4.2h3.8V8h3.6v3.8h-3.6v3.6h-3.8v-3.6H17V8h3.6z"/><path d="M13 20.5h19l-2.4 11.2H15.4z"/><rect x="12.5" y="32.2" width="20" height="3.2" rx="1"/><rect x="11.5" y="36.4" width="22" height="3.6" rx="1"/>`;
}

function glyph(color, type) {
  const fill = color === 'w' ? '#fffaf3' : '#1a1224';
  const stroke = color === 'w' ? '#24182f' : '#f7f1e8';
  return `<svg viewBox="0 0 45 45" aria-hidden="true"><g fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">${shape(type, stroke)}</g></svg>`;
}

function boardHtml() {
  const placed = pieces(START);
  let html = '';
  for (const rank of [8, 7, 6, 5, 4, 3, 2, 1]) {
    for (const file of 'abcdefgh') {
      const square = `${file}${rank}`;
      const light = (file.charCodeAt(0) + rank) % 2 === 1;
      const piece = placed.get(square);
      html += `<div class="sq ${light ? 'light' : 'dark'}" data-square="${square}">${piece ? glyph(piece.color, piece.type) : ''}</div>`;
    }
  }
  return html;
}

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <style>
    @font-face { font-family: Syne; src: url("${font('node_modules/@fontsource/syne/files/syne-latin-800-normal.woff2')}") format("woff2"); font-weight: 800; font-display: block; }
    @font-face { font-family: Outfit; src: url("${font('node_modules/@fontsource/outfit/files/outfit-latin-400-normal.woff2')}") format("woff2"); font-weight: 400; font-display: block; }
    @font-face { font-family: Outfit; src: url("${font('node_modules/@fontsource/outfit/files/outfit-latin-500-normal.woff2')}") format("woff2"); font-weight: 500; font-display: block; }
    @font-face { font-family: Outfit; src: url("${font('node_modules/@fontsource/outfit/files/outfit-latin-700-normal.woff2')}") format("woff2"); font-weight: 700; font-display: block; }
    * { box-sizing: border-box; }
    html, body { margin: 0; width: 1200px; height: 630px; overflow: hidden; }
    body {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 64px;
      color: #f6f1ea;
      font-family: Outfit, sans-serif;
      background:
        radial-gradient(900px 480px at 0% -10%, rgba(255, 77, 141, 0.22), transparent 55%),
        radial-gradient(800px 420px at 100% 0%, rgba(139, 124, 255, 0.28), transparent 50%),
        radial-gradient(700px 420px at 50% 120%, rgba(214, 255, 74, 0.08), transparent 45%),
        #0e0b12;
    }
    .copy { display: grid; gap: 18px; width: 640px; }
    .kicker {
      margin: 0;
      color: #d6ff4a;
      font-weight: 700;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      font-size: 15px;
    }
    h1 {
      margin: 0;
      font-family: Syne, sans-serif;
      font-weight: 800;
      font-size: 78px;
      line-height: 0.9;
      letter-spacing: -0.045em;
      white-space: nowrap;
    }
    h1 span { color: #d6ff4a; }
    .lede { margin: 0; font-size: 30px; font-weight: 500; line-height: 1.25; max-width: 20em; }
    .pills { display: flex; gap: 12px; margin-top: 10px; }
    .pills span {
      border: 1px solid rgba(246, 241, 234, 0.28);
      border-radius: 999px;
      padding: 10px 16px;
      font-size: 16px;
      font-weight: 500;
    }
    .board {
      width: 360px;
      height: 360px;
      display: grid;
      grid-template-columns: repeat(8, 45px);
      grid-template-rows: repeat(8, 45px);
      border-radius: 28px;
      overflow: hidden;
      flex: none;
    }
    .sq {
      width: 45px;
      height: 45px;
      display: grid;
      place-items: center;
      overflow: hidden;
    }
    .sq.light { background: #f3e6d0; }
    .sq.dark { background: #6b4c7a; }
    .sq svg { width: 88%; height: 88%; display: block; }
  </style>
</head>
<body>
  <div class="copy">
    <p class="kicker">Voice chess</p>
    <h1>Yap<span>Chess</span></h1>
    <p class="lede">Mic on, random opponent, talk while you<br>play.</p>
    <div class="pills"><span>No accounts</span><span>No elo</span><span>1·3·5·10</span></div>
  </div>
  <div class="board">${boardHtml()}</div>
</body>
</html>`;

writeFileSync(htmlPath, html);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.goto(`file://${htmlPath}`);
await page.evaluate(() => document.fonts.ready);
const geometry = await page.locator('.sq').evaluateAll((nodes) => {
  const boxes = nodes.map((node) => {
    const rect = node.getBoundingClientRect();
    return { square: node.getAttribute('data-square'), w: rect.width, h: rect.height, x: rect.x, y: rect.y };
  });
  const a1 = boxes.find((box) => box.square === 'a1');
  const h1 = boxes.find((box) => box.square === 'h1');
  const a8 = boxes.find((box) => box.square === 'a8');
  let max = 0;
  const side = boxes[0]?.w ?? 0;
  for (const box of boxes) {
    max = Math.max(max, Math.abs(box.w - side), Math.abs(box.h - side), Math.abs(box.w - box.h));
  }
  return { count: boxes.length, max, side, a1, h1, a8 };
});
if (geometry.count !== 64 || geometry.max > 0.5 || geometry.side !== 45) {
  throw new Error(`board geometry failed ${JSON.stringify(geometry)}`);
}
const a1Color = await page.locator('[data-square="a1"]').evaluate((node) => getComputedStyle(node).backgroundColor);
const h1Color = await page.locator('[data-square="h1"]').evaluate((node) => getComputedStyle(node).backgroundColor);
if (a1Color !== 'rgb(107, 76, 122)' || h1Color !== 'rgb(243, 230, 208)') {
  throw new Error(`square colors a1=${a1Color} h1=${h1Color}`);
}
const titleHitsBoard = await page.evaluate(() => {
  const title = document.querySelector('h1')?.getBoundingClientRect();
  const board = document.querySelector('.board')?.getBoundingClientRect();
  if (!title || !board) return true;
  return title.right > board.left - 24;
});
if (titleHitsBoard) throw new Error('the wordmark runs into the board');
await page.screenshot({ path: out, type: 'png' });
copyFileSync(out, preview);
await browser.close();
console.log(JSON.stringify({ out, preview, ...geometry, a1Color, h1Color }));
