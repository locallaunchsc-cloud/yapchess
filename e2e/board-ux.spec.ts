import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';

const ARTIFACTS = '/opt/cursor/artifacts';

const whiteFen = '4k3/8/r7/2p1n3/Q2P3p/5N2/3nB3/4K2R w - - 0 1';
const blackFen = '4k2r/3nbN2/5n2/q2p3P/2P1N3/R7/8/4K3 b - - 0 1';

async function listenOnly(context: BrowserContext) {
  await context.addInitScript(() => {
    localStorage.setItem('yapchess-ack', '1');
    localStorage.setItem('yapchess-intro', '1');
    localStorage.setItem('yapchess-prefs', JSON.stringify({ timeControl: '5', voice: 'voice' }));
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    const dest = ctx.createMediaStreamDestination();
    const osc = ctx.createOscillator();
    osc.connect(dest);
    let started = false;
    const fake = async () => {
      if (!started) {
        osc.start();
        started = true;
      }
      return dest.stream.clone();
    };
    const media = navigator.mediaDevices;
    if (media) media.getUserMedia = fake;
  });
}

async function pair(browser: import('@playwright/test').Browser) {
  const contextA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const contextB = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await listenOnly(contextA);
  await listenOnly(contextB);
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();
  await pageA.goto('/');
  await pageB.goto('/');
  await pageA.getByTestId('find-match').click();
  await pageB.getByTestId('find-match').click();
  await pageA.getByTestId('enable-mic').click();
  await pageB.getByTestId('enable-mic').click();
  await expect(pageA.getByTestId('board')).toBeVisible({ timeout: 20_000 });
  await expect(pageB.getByTestId('board')).toBeVisible({ timeout: 20_000 });
  const colorA = await pageA.getByTestId('board').getAttribute('data-your-color');
  const white = colorA === 'w' ? pageA : pageB;
  const black = colorA === 'w' ? pageB : pageA;
  return { contextA, contextB, white, black };
}

async function setFen(page: Page, fen: string) {
  await page.evaluate((next) => window.__yap?.setFen(next), fen);
  await expect(page.getByTestId('board')).toHaveAttribute('data-fen', new RegExp(fen.split(' ')[0]!.replace(/\//g, '\\/')));
}

async function pieceFit(page: Page, square: string) {
  return page.getByTestId(`square-${square}`).evaluate((el) => {
    const piece = el.querySelector('.piece-svg');
    const squareBox = el.getBoundingClientRect();
    if (!(piece instanceof SVGElement)) return { ratio: 0, heightRatio: 0, capture: false, piece: '' };
    const pieceBox = piece.getBoundingClientRect();
    const overlapX = Math.max(0, Math.min(squareBox.right, pieceBox.right) - Math.max(squareBox.left, pieceBox.left));
    const overlapY = Math.max(0, Math.min(squareBox.bottom, pieceBox.bottom) - Math.max(squareBox.top, pieceBox.top));
    const area = pieceBox.width * pieceBox.height || 1;
    return {
      ratio: (overlapX * overlapY) / area,
      heightRatio: pieceBox.height / squareBox.height,
      capture: el.getAttribute('data-capture'),
      piece: el.getAttribute('data-piece'),
    };
  });
}

async function drag(page: Page, from: string, to: string, button: 'left' | 'right' = 'left') {
  const start = await page.getByTestId(`square-${from}`).boundingBox();
  const end = await page.getByTestId(`square-${to}`).boundingBox();
  if (!start || !end) throw new Error(`missing square ${from} or ${to}`);
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down({ button });
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 12 });
  await page.mouse.up({ button });
}

async function touchDrag(page: Page, from: string, to: string) {
  await page.evaluate(
    ({ fromSquare, toSquare }) => {
      const source = document.querySelector(`[data-testid="square-${fromSquare}"]`);
      const target = document.querySelector(`[data-testid="square-${toSquare}"]`);
      if (!(source instanceof HTMLElement) || !(target instanceof HTMLElement)) throw new Error('square missing');
      const sourceBox = source.getBoundingClientRect();
      const targetBox = target.getBoundingClientRect();
      const fire = (type: string, x: number, y: number) => {
        source.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: 7,
            pointerType: 'touch',
            clientX: x,
            clientY: y,
            button: 0,
            buttons: type === 'pointerup' ? 0 : 1,
          }),
        );
      };
      fire('pointerdown', sourceBox.x + sourceBox.width / 2, sourceBox.y + sourceBox.height / 2);
      fire('pointermove', (sourceBox.x + targetBox.x) / 2, (sourceBox.y + targetBox.y) / 2);
      fire('pointerup', targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2);
    },
    { fromSquare: from, toSquare: to },
  );
}

test('capturable pieces stay visible on both orientations', async ({ browser }, info) => {
  const shots = info.project.name === 'chromium';
  if (shots) fs.mkdirSync(ARTIFACTS, { recursive: true });
  const { contextA, contextB, white, black } = await pair(browser);
  await setFen(white, whiteFen);

  const attacks = [
    ['a4', 'a6', 'br'],
    ['d4', 'c5', 'bp'],
    ['f3', 'e5', 'bn'],
    ['e2', 'a6', 'br'],
    ['h1', 'h4', 'bp'],
    ['e1', 'd2', 'bn'],
  ] as const;
  for (const [from, to, piece] of attacks) {
    await white.getByTestId(`square-${from}`).click();
    await expect(white.getByTestId(`square-${to}`)).toHaveAttribute('data-capture', '1');
    await expect(white.getByTestId(`square-${to}`)).toHaveAttribute('data-piece', piece);
    const fit = await pieceFit(white, to);
    expect(fit.ratio).toBeGreaterThan(0.9);
    expect(fit.heightRatio).toBeGreaterThan(0.8);
  }
  await white.getByTestId('square-f3').click();
  await expect(white.getByTestId('square-g5')).toHaveAttribute('data-target', '1');
  await expect(white.getByTestId('square-g5')).toHaveAttribute('data-capture', '0');
  await expect(white.getByTestId('square-g5')).toHaveAttribute('data-piece', '');
  const dot = await white.getByTestId('square-g5').evaluate((el) => {
    const before = getComputedStyle(el, '::before');
    const box = el.getBoundingClientRect();
    return { width: Number.parseFloat(before.width), square: box.width, position: before.position };
  });
  expect(dot.position).toBe('absolute');
  expect(dot.width / dot.square).toBeGreaterThan(0.2);
  expect(dot.width / dot.square).toBeLessThan(0.4);
  if (shots) await white.getByTestId('board').screenshot({ path: `${ARTIFACTS}/capture-after-knight.png` });

  await white.setViewportSize({ width: 390, height: 844 });
  const mobile = await pieceFit(white, 'e5');
  expect(mobile.ratio).toBeGreaterThan(0.9);
  expect(mobile.heightRatio).toBeGreaterThan(0.8);
  if (shots) await white.getByTestId('board').screenshot({ path: `${ARTIFACTS}/capture-after-knight-mobile.png` });

  await setFen(black, blackFen);
  await expect(black.getByTestId('board')).toHaveAttribute('data-orientation', 'b');
  const blackAttacks = [
    ['a5', 'a3', 'wr'],
    ['d5', 'e4', 'wn'],
    ['f6', 'h5', 'wp'],
    ['e7', 'a3', 'wr'],
    ['h8', 'h5', 'wp'],
    ['e8', 'f7', 'wn'],
  ] as const;
  for (const [from, to, piece] of blackAttacks) {
    await black.getByTestId(`square-${from}`).click();
    await expect(black.getByTestId(`square-${to}`)).toHaveAttribute('data-capture', '1');
    await expect(black.getByTestId(`square-${to}`)).toHaveAttribute('data-piece', piece);
    const fit = await pieceFit(black, to);
    expect(fit.ratio).toBeGreaterThan(0.9);
    expect(fit.heightRatio).toBeGreaterThan(0.8);
  }
  if (shots) {
    await black.setViewportSize({ width: 1280, height: 800 });
    await black.getByTestId('square-f6').click();
    await black.getByTestId('board').screenshot({ path: `${ARTIFACTS}/capture-after-black.png` });
  }

  await contextA.close();
  await contextB.close();
});

test('right-click arrows and highlights are local and do not block moves', async ({ browser }, info) => {
  const shots = info.project.name === 'chromium';
  const { contextA, contextB, white, black } = await pair(browser);
  await setFen(white, 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  await white.evaluate(() => {
    document.documentElement.dataset.menuPrevented = '0';
    window.addEventListener('contextmenu', (event) => {
      document.documentElement.dataset.menuPrevented = event.defaultPrevented ? '1' : '0';
    });
  });

  await white.getByTestId('square-e4').click({ button: 'right' });
  await expect(white.locator('[data-mark="e4"]')).toHaveCount(1);
  await expect(white.getByTestId('square-e4')).toHaveAttribute('data-selected', '0');
  await expect(white.getByTestId('board')).toHaveAttribute('data-fen', /pppppppp/);
  expect(await white.evaluate(() => document.documentElement.dataset.menuPrevented)).toBe('1');
  await white.getByTestId('square-e4').click({ button: 'right' });
  await expect(white.locator('[data-mark="e4"]')).toHaveCount(0);

  await drag(white, 'e2', 'e4', 'right');
  await expect(white.locator('[data-from="e2"][data-to="e4"]')).toHaveCount(1);
  const straight = await white.locator('[data-from="e2"][data-to="e4"]').getAttribute('data-points');
  expect(straight?.split(' ')).toHaveLength(2);
  await drag(white, 'e2', 'e4', 'right');
  await expect(white.locator('[data-from="e2"][data-to="e4"]')).toHaveCount(0);

  await drag(white, 'g1', 'f3', 'right');
  const knight = await white.locator('[data-from="g1"][data-to="f3"]').getAttribute('data-points');
  expect(knight?.split(' ')).toHaveLength(3);
  await white.getByTestId('square-d5').click({ button: 'right' });
  await expect(black.locator('[data-mark]')).toHaveCount(0);
  await expect(black.locator('[data-arrow]')).toHaveCount(0);
  if (shots) await white.getByTestId('board').screenshot({ path: `${ARTIFACTS}/annotations-arrow-highlight.png` });

  await white.getByTestId('square-e2').click();
  await expect(white.locator('[data-mark]')).toHaveCount(0);
  await expect(white.locator('[data-arrow]')).toHaveCount(0);
  await expect(white.getByTestId('square-e2')).toHaveAttribute('data-selected', '1');
  await white.getByTestId('square-e4').click();
  await expect(black.getByTestId('board')).toHaveAttribute('data-fen', /4P3/);

  await touchDrag(black, 'e7', 'e5');
  await expect(white.getByTestId('board')).toHaveAttribute('data-fen', /4p3/);
  await expect(black.locator('[data-arrow]')).toHaveCount(0);
  await expect(black.locator('[data-mark]')).toHaveCount(0);

  await drag(white, 'd2', 'd4', 'right');
  await expect(white.locator('[data-arrow]')).toHaveCount(1);
  await drag(white, 'g1', 'f3');
  await expect(black.getByTestId('board')).toHaveAttribute('data-fen', /5N2/);
  await expect(white.locator('[data-arrow]')).toHaveCount(0);

  await contextA.close();
  await contextB.close();
});
