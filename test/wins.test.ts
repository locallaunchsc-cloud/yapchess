import { describe, expect, it } from 'vitest';
import { rankForWins, sanitizeRank, unlockedTier, winProgress } from '../src/shared/wins';
import { isFounderSecret, FOUNDER_SECRET_SHA256 } from '../src/server/founder';

describe('win badges', () => {
  it('maps wins to tiers', () => {
    expect(rankForWins(0)).toBe('');
    expect(rankForWins(24)).toBe('');
    expect(rankForWins(25)).toBe('YC');
    expect(rankForWins(99)).toBe('YC');
    expect(rankForWins(100)).toBe('YJ');
    expect(rankForWins(500)).toBe('ITT');
    expect(rankForWins(999)).toBe('ITT');
    expect(rankForWins(1000)).toBe('HGM');
  });
  it('reports progress toward the next badge', () => {
    expect(winProgress(10)).toMatchObject({ wins: 10, next: 25, nextCode: 'YC', from: 0 });
    expect(winProgress(10).ratio).toBeCloseTo(0.4);
    expect(winProgress(60)).toMatchObject({ next: 100, nextCode: 'YJ', from: 25 });
    expect(winProgress(1200)).toMatchObject({ next: null, current: 'HGM', ratio: 1 });
  });
  it('detects unlocks', () => {
    expect(unlockedTier(24, 25)?.code).toBe('YC');
    expect(unlockedTier(25, 26)).toBeNull();
    expect(unlockedTier(499, 500)?.code).toBe('ITT');
  });
  it('only accepts known rank codes', () => {
    expect(sanitizeRank('HGM')).toBe('HGM');
    expect(sanitizeRank('SHGM')).toBe('SHGM');
    expect(sanitizeRank('<b>')).toBe('');
    expect(sanitizeRank(5)).toBe('');
  });
});

describe('founder secret', () => {
  it('rejects wrong or missing secrets and stores only a hash', () => {
    expect(isFounderSecret(undefined)).toBe(false);
    expect(isFounderSecret('')).toBe(false);
    expect(isFounderSecret('HoodChess')).toBe(false);
    expect(isFounderSecret(FOUNDER_SECRET_SHA256)).toBe(false);
  });
});
