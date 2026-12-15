import { describe, expect, it } from 'vitest';
import { formatClock } from '../src/shared/clock-format';
import { randomNickname, sanitizeNickname } from '../src/shared/names';
import { soundFor } from '../src/shared/sounds';
import { nextStreak } from '../src/shared/streak';
import { shorterTime } from '../src/shared/time';

describe('shared helpers', () => {
  it('formats clocks with tenths under 20 seconds', () => {
    expect(formatClock(300_000)).toBe('5:00');
    expect(formatClock(61_000)).toBe('1:01');
    expect(formatClock(9_900)).toBe('0:09.9');
    expect(formatClock(0)).toBe('0:00.0');
  });

  it('sanitizes nicknames and always generates a usable one', () => {
    expect(sanitizeNickname('  Ada   Lovelace  ', 'Fallback')).toBe('Ada Lovelace');
    expect(sanitizeNickname('<script>', 'Fallback')).toBe('script');
    expect(sanitizeNickname('<b>', 'Fallback')).toBe('Fallback');
    expect(sanitizeNickname('A', 'Fallback')).toBe('Fallback');
    expect(sanitizeNickname(12, 'Fallback')).toBe('Fallback');
    const name = randomNickname(() => 0);
    expect(name.length).toBeGreaterThan(3);
    expect(sanitizeNickname(name, 'Fallback')).toBe(name);
  });

  it('picks the shorter time control and updates streaks', () => {
    expect(shorterTime('10', '1')).toBe('1');
    expect(shorterTime('3', '5')).toBe('3');
    expect(nextStreak(2, 'win')).toBe(3);
    expect(nextStreak(4, 'loss')).toBe(0);
    expect(nextStreak(4, 'draw')).toBe(4);
    expect(nextStreak(4, 'none')).toBe(4);
  });

  it('classifies move sounds', () => {
    expect(soundFor({ san: 'e4', flags: 'b' })).toBe('move');
    expect(soundFor({ san: 'exd5', flags: 'c' })).toBe('capture');
    expect(soundFor({ san: 'O-O', flags: 'k' })).toBe('castle');
    expect(soundFor({ san: 'Qh4+', flags: 'n' })).toBe('check');
    expect(soundFor({ san: 'a8=N', flags: 'p' })).toBe('promote');
  });
});
