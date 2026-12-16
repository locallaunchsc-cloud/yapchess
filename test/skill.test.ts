import { describe, expect, it } from 'vitest';
import { hasPlus } from '../src/shared/plus';
import { parseSkill, skillCompatible } from '../src/shared/skill';

describe('skill windows', () => {
  it('accepts a rating that sits inside its own range', () => {
    expect(parseSkill({ rating: 1500, min: 1400, max: 1600 })).toEqual({ rating: 1500, min: 1400, max: 1600 });
    expect(parseSkill({ rating: 800, min: 1400, max: 1600 })).toBeNull();
    expect(parseSkill({ rating: 1500.5, min: 1400, max: 1600 })).toBeNull();
    expect(parseSkill({ rating: 50, min: 50, max: 80 })).toBeNull();
  });

  it('matches only when each rating is inside the other window', () => {
    const mid = { rating: 1500, min: 1400, max: 1600 };
    const close = { rating: 1550, min: 1200, max: 1800 };
    const high = { rating: 2100, min: 1800, max: 2300 };
    const narrow = { rating: 1580, min: 1570, max: 1590 };
    expect(skillCompatible(mid, close)).toBe(true);
    expect(skillCompatible(mid, high)).toBe(false);
    expect(skillCompatible(mid, narrow)).toBe(false);
    expect(hasPlus('skill', true)).toBe(true);
    expect(hasPlus('rooms', false)).toBe(false);
  });
});
