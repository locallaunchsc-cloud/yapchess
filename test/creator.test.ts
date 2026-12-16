import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkoutMetadata, creatorEarnings, normalizeCreatorCode, CREATOR_COMMISSION_RATE } from '../src/shared/creator';
import { loadConfig } from '../src/server/config';
import { CreatorBook } from '../src/server/creators';
import { startServer } from '../src/server/create-server';
import { createTestLobby } from './helpers';

describe('creator codes', () => {
  it('normalizes a ref and builds checkout metadata', () => {
    expect(normalizeCreatorCode(' queen! ')).toBe('QUEEN');
    expect(normalizeCreatorCode('ab')).toBeNull();
    expect(normalizeCreatorCode('../etc')).toBe('ETC');
    expect(checkoutMetadata('queen')).toEqual({
      ref: 'QUEEN',
      commission_rate: '0.5',
      commission_recurring: 'true',
      commission_basis: 'gross',
    });
    expect(checkoutMetadata('queen', 0.25).commission_rate).toBe('0.25');
    expect(checkoutMetadata('no')).toEqual({});
    expect(checkoutMetadata(null)).toEqual({});
    expect(CREATOR_COMMISSION_RATE).toBe(0.5);
    expect(creatorEarnings(2000)).toBe(1000);
    expect(creatorEarnings(2000, 0.5)).toBe(1000);
    const previous = process.env.CREATOR_COMMISSION_RATE;
    process.env.CREATOR_COMMISSION_RATE = '0.5';
    expect(loadConfig().creatorCommissionRate).toBe(0.5);
    process.env.CREATOR_COMMISSION_RATE = '2';
    expect(loadConfig().creatorCommissionRate).toBe(0.5);
    if (previous === undefined) delete process.env.CREATOR_COMMISSION_RATE;
    else process.env.CREATOR_COMMISSION_RATE = previous;
    const grace = process.env.RECONNECT_GRACE_MS;
    delete process.env.RECONNECT_GRACE_MS;
    expect(loadConfig().graceMs).toBe(60_000);
    if (grace === undefined) delete process.env.RECONNECT_GRACE_MS;
    else process.env.RECONNECT_GRACE_MS = grace;
  });

  it('counts a browser once per day and does not store the raw id', async () => {
    let now = Date.parse('2026-12-16T12:00:00Z');
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'yap-creators-')), 'creators.json');
    const book = new CreatorBook(() => now, file);
    expect(book.create('ab', 'nope').ok).toBe(false);
    expect(book.create('queen', '<Queen>').ok).toBe(true);
    expect(book.create('QUEEN', 'again')).toEqual({ ok: true, created: false, code: 'QUEEN' });
    book.visit('QUEEN', 'player-aaaaaaaa');
    book.visit('queen', 'player-aaaaaaaa');
    book.visit('NOPE', 'player-bbbbbbbb');
    const first = book.snapshot()[0];
    expect(first?.visits).toBe(1);
    expect(first?.players).toBe(1);
    expect(first?.label).toBe('<Queen>');
    await book.flush();
    expect(fs.readFileSync(file, 'utf8')).not.toContain('player-aaaaaaaa');

    now = Date.parse('2026-12-17T12:00:00Z');
    book.visit('QUEEN', 'player-aaaaaaaa');
    book.noteCheckout('QUEEN', 2000);
    const second = book.snapshot()[0];
    expect(second?.visits).toBe(2);
    expect(second?.players).toBe(1);
    expect(second?.checkouts).toBe(1);
    expect(second?.grossCents).toBe(2000);
    expect(creatorEarnings(second?.grossCents ?? 0)).toBe(1000);
    const csv = book.csv('https://yapchess.onrender.com', 0.5);
    expect(csv).toContain('https://yapchess.onrender.com/?ref=QUEEN');
    expect(csv).toContain('20.00');
    expect(csv).toContain('10.00');
    expect(csv).toContain('0.5');
  });

  it('attributes a known code on hello and on the game', () => {
    const book = new CreatorBook(() => Date.parse('2026-12-16T12:00:00Z'));
    book.create('QUEEN', 'Queen');
    const { lobby } = createTestLobby({}, { creators: book });
    const white = lobby.hello('sock-a', { nickname: 'Ada', anon: 'player-aaaaaaaa', ref: 'queen' }).session;
    lobby.hello('sock-a', {
      playerId: white.id,
      token: white.token,
      nickname: 'Ada',
      anon: 'player-aaaaaaaa',
      ref: 'queen',
    });
    const black = lobby.hello('sock-b', { nickname: 'Bea', anon: 'player-bbbbbbbb', ref: 'nope' }).session;
    expect(book.snapshot()[0]?.visits).toBe(1);
    expect(book.snapshot()[0]?.players).toBe(1);
    lobby.queue(white.id, '5', 'listen');
    lobby.queue(black.id, '5', 'listen');
    expect(book.snapshot()[0]?.games).toBe(1);
  });

  it('creates a code from the stats token and keeps the token out of the page', async () => {
    const running = await startServer({
      port: 0,
      host: '127.0.0.1',
      statsToken: 'test-token',
      publicUrl: 'http://127.0.0.1',
      logLevel: 'error',
      meteredDomain: '',
      meteredSecretKey: '',
      turnUrls: [],
      turnUsername: '',
      turnCredential: '',
    });
    try {
      const denied = await fetch(`${running.url}/stats/creators.csv`);
      expect(denied.status).toBe(401);
      const code = `T${Date.now().toString(36).toUpperCase()}`.slice(0, 12);
      const created = await fetch(`${running.url}/stats/codes`, {
        method: 'POST',
        headers: {
          authorization: 'Bearer test-token',
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: `code=${code}&label=Queen`,
      });
      const html = await created.text();
      expect(created.status).toBe(200);
      expect(html).toContain(`Created ${code}`);
      expect(html).toContain('50% of the gross subscription');
      expect(html).toContain(`http://127.0.0.1/?ref=${code}`);
      expect(html).not.toContain('test-token');
      const cookie = created.headers.get('set-cookie') ?? '';
      expect(cookie).toContain('yap_stats=');
      expect(cookie).not.toContain('test-token');
      const csv = await fetch(`${running.url}/stats/creators.csv`, { headers: { cookie: cookie.split(';')[0] ?? '' } });
      expect(csv.status).toBe(200);
      expect(await csv.text()).toContain(`"${code}"`);
    } finally {
      await running.close();
    }
  });
});
