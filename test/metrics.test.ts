import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DailyMetrics, tokenMatches } from '../src/server/metrics';

describe('daily metrics', () => {
  it('counts unique players, return visits, and game length without keeping the id', async () => {
    let now = Date.parse('2026-12-16T12:00:00Z');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yap-stats-'));
    const file = path.join(dir, 'stats.json');
    const metrics = new DailyMetrics(() => now, file);
    metrics.visit('player-a-11111111');
    metrics.visit('player-a-11111111');
    metrics.visit('player-b-22222222');
    metrics.gameStarted();
    metrics.gameFinished(90_000);
    metrics.use('skill');
    const first = metrics.snapshot();
    expect(first.uniquePlayers).toBe(2);
    expect(first.gamesStarted).toBe(1);
    expect(first.averageGameSec).toBe(90);
    expect(first.features.skill).toBe(1);
    await metrics.flush();
    expect(fs.readFileSync(file, 'utf8')).not.toContain('player-a');

    now = Date.parse('2026-12-17T12:00:00Z');
    const next = new DailyMetrics(() => now, file);
    next.visit('player-a-11111111');
    next.visit('player-c-33333333');
    const second = next.snapshot();
    expect(second.uniquePlayers).toBe(2);
    expect(second.returned).toBe(1);
    expect(second.returnRate).toBe(0.5);
    expect(second.history.at(-1)?.date).toBe('2026-12-16');
    expect(second.history.at(-1)?.unique).toBe(2);
    expect(tokenMatches('secret-value', 'secret-value')).toBe(true);
    expect(tokenMatches('secret-value', 'other-value')).toBe(false);
    expect(tokenMatches('', 'secret-value')).toBe(false);
  });
});