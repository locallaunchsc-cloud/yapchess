import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import fs from 'node:fs';

const ARTIFACTS = '/opt/cursor/artifacts';

async function installMic(context: BrowserContext, clipboard: boolean) {
  await context.addInitScript(() => {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    const dest = ctx.createMediaStreamDestination();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0.2;
    osc.frequency.value = 440;
    osc.connect(gain);
    gain.connect(dest);
    let started = false;
    const fake = async () => {
      if (ctx.state !== 'running') {
        try {
          await ctx.resume();
        } catch {
          /* the tap-to-hear button covers a suspended context */
        }
      }
      if (!started) {
        osc.start();
        started = true;
      }
      return dest.stream.clone();
    };
    const media = navigator.mediaDevices;
    if (media) {
      try {
        Object.defineProperty(media, 'getUserMedia', { configurable: true, value: fake });
      } catch {
        media.getUserMedia = fake;
      }
    } else {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: fake },
      });
    }
  });
  try {
    await context.grantPermissions(clipboard ? ['microphone', 'clipboard-read', 'clipboard-write'] : ['microphone']);
  } catch {
    /* WebKit does not expose the Chromium permission grant. */
  }
}

async function ready(page: Page) {
  await page.goto('/');
  await page.getByTestId('age-checkbox').click();
  await page.getByTestId('age-continue').click();
  await expect(page.getByTestId('explainer')).toContainText('Mic on, random opponent, talk while you play.');
  await page.getByTestId('explainer-skip').click();
  await expect(page.getByTestId('lobby')).toBeVisible();
}

async function queueUp(page: Page) {
  await page.getByTestId('find-match').click();
  await expect(page.getByTestId('mic-gate')).toBeVisible();
  await expect(page.getByTestId('enable-mic')).toHaveText('Allow');
  await page.getByTestId('enable-mic').click();
  await expect(page.getByTestId('mic-gate')).toBeHidden();
  await expect(page.getByTestId('queue-screen').or(page.getByTestId('board'))).toBeVisible();
}

async function passGate(page: Page) {
  const gate = page.getByTestId('mic-gate');
  await gate.waitFor({ timeout: 15_000 });
  await page.getByTestId('enable-mic').click();
  await expect(gate).toBeHidden();
}

function colorOf(page: Page) {
  return page.getByTestId('board').getAttribute('data-your-color');
}

async function drag(page: Page, from: string, to: string) {
  const start = await page.getByTestId(`square-${from}`).boundingBox();
  const end = await page.getByTestId(`square-${to}`).boundingBox();
  if (!start || !end) throw new Error(`missing square ${from} or ${to}`);
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 12 });
  await page.mouse.up();
}

async function touchDrag(page: Page, from: string, to: string) {
  await page.evaluate(
    ({ fromSquare, toSquare }) => {
      const source = document.querySelector(`[data-testid="square-${fromSquare}"]`);
      const target = document.querySelector(`[data-testid="square-${toSquare}"]`);
      if (!(source instanceof HTMLElement) || !(target instanceof HTMLElement)) throw new Error('square missing');
      const sr = source.getBoundingClientRect();
      const tr = target.getBoundingClientRect();
      const fire = (type: string, x: number, y: number) => {
        source.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: 7,
            pointerType: 'touch',
            clientX: x,
            clientY: y,
            isPrimary: true,
            button: 0,
            buttons: type === 'pointerup' ? 0 : 1,
          }),
        );
      };
      const x0 = sr.x + sr.width / 2;
      const y0 = sr.y + sr.height / 2;
      const x1 = tr.x + tr.width / 2;
      const y1 = tr.y + tr.height / 2;
      fire('pointerdown', x0, y0);
      fire('pointermove', (x0 + x1) / 2, (y0 + y1) / 2);
      fire('pointermove', x1, y1);
      fire('pointerup', x1, y1);
    },
    { fromSquare: from, toSquare: to },
  );
}

async function expectUniformSquares(page: Page, minSide: number) {
  const delta = await page.locator('.sq').evaluateAll((nodes) => {
    const boxes = nodes.map((node) => {
      const rect = node.getBoundingClientRect();
      return { w: rect.width, h: rect.height };
    });
    if (boxes.length !== 64) return { count: boxes.length, max: 999, side: 0 };
    const width = boxes[0]?.w ?? 0;
    const height = boxes[0]?.h ?? 0;
    let max = Math.abs(width - height);
    for (const box of boxes) {
      max = Math.max(max, Math.abs(box.w - width), Math.abs(box.h - height), Math.abs(box.w - box.h));
    }
    return { count: boxes.length, max, side: width };
  });
  expect(delta.count).toBe(64);
  expect(delta.max).toBeLessThanOrEqual(1);
  expect(delta.side).toBeGreaterThanOrEqual(minSide);
}

async function shot(page: Page, name: string) {
  fs.mkdirSync(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: `${ARTIFACTS}/${name}.png` });
}

test('two strangers play a voiced game', async ({ browser }, info) => {
  const shots = info.project.name === 'chromium';
  if (shots) fs.mkdirSync(ARTIFACTS, { recursive: true });
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  await installMic(contextA, shots);
  await installMic(contextB, shots);
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();

  await ready(pageA);
  await ready(pageB);
  await expect(pageA.getByTestId('online-count')).not.toHaveText('0');
  if (shots) await shot(pageA, 'landing-desktop');

  await queueUp(pageA);
  await queueUp(pageB);
  await expect(pageA.getByTestId('board')).toBeVisible({ timeout: 20_000 });
  await expect(pageB.getByTestId('board')).toBeVisible({ timeout: 20_000 });

  const colorA = await colorOf(pageA);
  const white = colorA === 'w' ? pageA : pageB;
  const black = colorA === 'w' ? pageB : pageA;
  await expect(white.getByTestId('board')).toHaveAttribute('data-orientation', 'w');
  await expect(black.getByTestId('board')).toHaveAttribute('data-orientation', 'b');
  await expect(white.locator('.sq').first()).toHaveAttribute('data-square', 'a8');
  await expect(black.locator('.sq').first()).toHaveAttribute('data-square', 'h1');
  await expect(white.getByTestId('square-a1')).toContainText('a');
  await expect(white.getByTestId('square-a1')).toContainText('1');
  await expect(white.getByTestId('player-you').getByTestId('clock-white')).toBeVisible();
  await expect(black.getByTestId('player-you').getByTestId('clock-black')).toBeVisible();
  await expect(white.getByTestId('clock-white')).toHaveAttribute('data-active', '1');
  await expect(black.getByTestId('clock-white')).toHaveAttribute('data-active', '1');

  const opening = await white.getByTestId('board').getAttribute('data-fen');
  await white.getByTestId('square-e2').click();
  await white.getByTestId('square-e5').click();
  await expect(white.getByTestId('board')).toHaveAttribute('data-fen', opening ?? '');

  await black.getByTestId('square-e7').click();
  await black.getByTestId('square-e5').click();
  await expect(black.getByTestId('premove-banner')).toBeVisible();
  await white.getByTestId('square-e2').click();
  await expect(white.getByTestId('square-e4')).toHaveAttribute('data-target', '1');
  await white.getByTestId('square-e4').click();
  await expect(white.getByTestId('board')).toHaveAttribute('data-fen', /4P3/);
  await expect(black.getByTestId('board')).toHaveAttribute('data-fen', /4p3/, { timeout: 10_000 });
  await expect(white.getByTestId('board')).toHaveAttribute('data-fen', /4p3/);
  await expect(white.getByTestId('board')).toHaveAttribute('data-turn', 'w');
  await expect.poll(async () => white.evaluate(() => window.__lastSound)).toBe('move');

  const viewports = [
    { width: 1280, height: 800, minSide: 60, desktop: true, mobile: false },
    { width: 1440, height: 900, minSide: 70, desktop: false, mobile: false },
    { width: 390, height: 844, minSide: 36, desktop: false, mobile: true },
    { width: 768, height: 1024, minSide: 70, desktop: false, mobile: false },
  ];
  for (const viewport of viewports) {
    await white.setViewportSize({ width: viewport.width, height: viewport.height });
    await black.setViewportSize({ width: viewport.width, height: viewport.height });
    await expectUniformSquares(white, viewport.minSide);
    await expectUniformSquares(black, viewport.minSide);
    if (!shots) continue;
    if (viewport.desktop) {
      await shot(white, 'midgame-desktop');
      await shot(black, 'midgame-black');
    }
    if (viewport.mobile) await shot(white, 'midgame-mobile');
  }
  await white.setViewportSize({ width: 1280, height: 800 });
  await black.setViewportSize({ width: 1280, height: 800 });

  await drag(white, 'd2', 'd4');
  await expect(black.getByTestId('board')).toHaveAttribute('data-fen', /3PP3/);
  await expect(black.getByTestId('board')).toHaveAttribute('data-turn', 'b');
  await touchDrag(black, 'b7', 'b6');
  await expect(white.getByTestId('board')).toHaveAttribute('data-fen', /1p6/);

  await expect
    .poll(
      async () =>
        white.evaluate(async () => {
          const peer = window.__voicePc;
          if (!peer) return 'missing';
          if (peer.connectionState !== 'connected' && peer.iceConnectionState !== 'connected') return peer.connectionState;
          const stats = await peer.getStats();
          let bytes = 0;
          stats.forEach((report) => {
            const row = report as { type?: string; kind?: string; bytesReceived?: number };
            if (row.type === 'inbound-rtp' && row.kind === 'audio') bytes += Number(row.bytesReceived ?? 0);
          });
          return bytes > 0 ? 'heard' : `silent:${peer.connectionState}`;
        }),
      { timeout: 15_000 },
    )
    .toBe('heard');

  const fen = await white.getByTestId('board').getAttribute('data-fen');
  await white.reload();
  await expect(white.getByTestId('board')).toBeVisible({ timeout: 15_000 });
  await expect(white.getByTestId('mic-restore')).toBeVisible();
  await white.getByTestId('mic-restore-allow').click();
  await expect(white.getByTestId('mic-restore')).toBeHidden();
  await expect(white.getByTestId('board')).toHaveAttribute('data-fen', fen ?? '');

  await expect.poll(() => white.evaluate(() => Boolean(window.__yap))).toBe(true);
  await white.evaluate(() => window.__yap?.setFen('8/P7/8/8/4k3/8/8/4K3 w - - 0 1'));
  await expect(white.getByTestId('board')).toHaveAttribute('data-fen', /P7/);
  await white.getByTestId('square-a7').click();
  await white.getByTestId('square-a8').click();
  await expect(white.getByTestId('promotion')).toBeVisible();
  if (shots) await white.getByTestId('promotion').screenshot({ path: `${ARTIFACTS}/promotion-picker.png` });
  await white.getByTestId('promo-n').click();
  await expect(black.getByTestId('board')).toHaveAttribute('data-fen', /^N7/);

  await expect.poll(() => white.evaluate(() => Boolean(window.__yap))).toBe(true);
  await white.evaluate(() => window.__yap?.setFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'));
  await expect(white.getByTestId('board')).toHaveAttribute('data-fen', /rnbqkbnr\/pppppppp/);
  await expect(white.getByTestId('board')).toHaveAttribute('data-turn', 'w');
  await white.getByTestId('square-f2').click();
  await white.getByTestId('square-f3').click();
  await black.getByTestId('square-e7').click();
  await black.getByTestId('square-e5').click();
  await white.getByTestId('square-g2').click();
  await white.getByTestId('square-g4').click();
  await black.getByTestId('square-d8').click();
  await black.getByTestId('square-h4').click();
  await expect(white.getByTestId('game-result')).toHaveAttribute('data-reason', 'checkmate');
  await expect(white.getByTestId('game-result')).toHaveAttribute('data-winner', 'black');
  await expect(white.getByTestId('lichess-link')).toHaveAttribute('href', /lichess\.org\/analysis/);
  await white.getByTestId('copy-pgn').click();
  await expect(white.getByTestId('copy-pgn')).toHaveAttribute('data-copied', '1');
  if (shots) {
    await white.getByTestId('share-card').screenshot({ path: `${ARTIFACTS}/share-card.png` });
    await shot(white, 'share-card-page');
  }

  await contextA.close();
  await contextB.close();
});

test('an invite link seats one friend', async ({ browser }) => {
  const hostContext = await browser.newContext();
  const guestContext = await browser.newContext();
  await installMic(hostContext, false);
  await installMic(guestContext, false);
  await listenOnly(hostContext);
  await listenOnly(guestContext);
  const host = await hostContext.newPage();
  await host.goto('/');
  await expect(host.getByTestId('lobby')).toBeVisible();
  await host.getByTestId('tc-1').click();
  await host.getByTestId('invite-friend').click();
  await passGate(host);
  await expect(host.getByTestId('invite-code')).toHaveText(/^[A-Z0-9]{6}$/);
  const code = (await host.getByTestId('invite-code').innerText()).trim();

  const guest = await guestContext.newPage();
  await guest.goto(`/?play=${code}`);
  await passGate(guest);
  await expect(host.getByTestId('board')).toBeVisible({ timeout: 20_000 });
  await expect(guest.getByTestId('board')).toBeVisible({ timeout: 20_000 });
  await expect(host.getByTestId('board')).toHaveAttribute('data-fen', /w KQkq/);
  await expect(host.getByText('1+0')).toBeVisible();
  const colors = [await colorOf(host), await colorOf(guest)].sort();
  expect(colors).toEqual(['b', 'w']);
  await expect(host.getByTestId('voice-status')).toHaveText(/Connecting|Live|Failed/);

  await hostContext.close();
  await guestContext.close();
});

test('a board theme updates the squares and survives reload', async ({ browser }, info) => {
  const shots = info.project.name === 'chromium';
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  await installMic(contextA, false);
  await installMic(contextB, false);
  await listenOnly(contextA);
  await listenOnly(contextB);
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();
  await pageA.goto('/');
  await pageB.goto('/');
  await expect(pageA.getByTestId('lobby')).toBeVisible();

  await pageA.getByTestId('btn-settings').click();
  await expect(pageA.getByTestId('settings-panel')).toBeVisible();
  await expect(pageA.getByTestId('btn-sound')).toBeVisible();
  if (shots) {
    await pageA.getByTestId('settings-panel').scrollIntoViewIfNeeded();
    await shot(pageA, 'settings-panel');
  }
  await pageA.getByTestId('theme-green').click();
  await pageA.keyboard.press('Escape');
  await expect(pageA.locator('html')).toHaveAttribute('data-board', 'green');
  await expect.poll(() => paint(pageA, '.mini-sq.light')).toBe(GREEN_LIGHT);
  await expect.poll(() => paint(pageA, '.mini-sq.dark')).toBe(GREEN_DARK);

  await pageA.getByTestId('find-match').click();
  await pageB.getByTestId('find-match').click();
  await passGate(pageA);
  await passGate(pageB);
  await expect(pageA.getByTestId('board')).toBeVisible({ timeout: 20_000 });
  await expect(pageB.getByTestId('board')).toBeVisible({ timeout: 20_000 });
  const white = (await colorOf(pageA)) === 'w' ? pageA : pageB;
  const black = white === pageA ? pageB : pageA;
  if (white !== pageA) {
    await white.getByTestId('btn-settings').click();
    await white.getByTestId('theme-green').click();
    await white.keyboard.press('Escape');
  }
  await expect(white.locator('html')).toHaveAttribute('data-board', 'green');
  await expect.poll(() => squarePaint(white, 'a8')).toBe(GREEN_LIGHT);
  await expect.poll(() => squarePaint(white, 'b8')).toBe(GREEN_DARK);
  if (shots) await shot(white, 'theme-green-desktop');

  await white.setViewportSize({ width: 390, height: 844 });
  await white.getByTestId('btn-settings').click();
  await expect(white.getByTestId('settings-panel')).toBeVisible();
  const boardBox = await white.getByTestId('board').boundingBox();
  const panelBox = await white.getByTestId('settings-panel').boundingBox();
  expect(boardBox).toBeTruthy();
  expect(panelBox).toBeTruthy();
  expect(overlaps(boardBox!, panelBox!)).toBe(false);
  await white.getByTestId('theme-midnight').click();
  await expect.poll(() => squarePaint(white, 'a8')).toBe(MIDNIGHT_LIGHT);
  await expect.poll(() => squarePaint(white, 'b8')).toBe(MIDNIGHT_DARK);
  await white.keyboard.press('Escape');
  if (shots) await shot(white, 'theme-midnight-mobile');

  await white.reload();
  await expect(white.locator('html')).toHaveAttribute('data-board', 'midnight');
  await expect(white.getByTestId('board')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => squarePaint(white, 'a8')).toBe(MIDNIGHT_LIGHT);
  await expect.poll(() => squarePaint(white, 'b8')).toBe(MIDNIGHT_DARK);
  await expectUniformSquares(white, 36);
  await expectUniformSquares(black, 36);

  await contextA.close();
  await contextB.close();
});

const GREEN_LIGHT = 'rgb(238, 238, 210)';
const GREEN_DARK = 'rgb(118, 150, 86)';
const MIDNIGHT_LIGHT = 'rgb(77, 90, 110)';
const MIDNIGHT_DARK = 'rgb(35, 42, 54)';

function paint(page: Page, selector: string) {
  return page.locator(selector).first().evaluate((el) => getComputedStyle(el).backgroundColor);
}

function squarePaint(page: Page, square: string) {
  return page.getByTestId(`square-${square}`).evaluate((el) => getComputedStyle(el).backgroundColor);
}

function overlaps(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

async function listenOnly(context: BrowserContext) {
  await context.addInitScript(() => {
    localStorage.setItem('yapchess-ack', '1');
    localStorage.setItem('yapchess-intro', '1');
    localStorage.setItem('yapchess-prefs', JSON.stringify({ timeControl: '5', voice: 'listen' }));
  });
}
