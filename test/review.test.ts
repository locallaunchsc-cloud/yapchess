import { describe, expect, it } from 'vitest';
import { labelMove, whiteCentipawns, whiteScore, whiteShare } from '../src/shared/review';
import { replay } from '../src/client/review-session';

describe('review labels', () => {
  it('turns engine scores into white centipawns', () => {
    expect(whiteCentipawns({ cp: 35, mate: null })).toBe(35);
    expect(whiteCentipawns({ cp: null, mate: 1 })).toBe(99999);
    expect(whiteCentipawns({ cp: null, mate: -2 })).toBe(-99998);
    expect(whiteCentipawns(whiteScore({ cp: 40, mate: null }, 'b'))).toBe(-40);
  });

  it('labels only real swings, not quiet book moves', () => {
    expect(labelMove('w', 100, -150, 'e2e4', 'd2d4')).toBe('blunder');
    expect(labelMove('w', 100, 0, 'e2e4', 'd2d4')).toBe('mistake');
    expect(labelMove('w', 20, 30, 'e2e4', 'e2e4')).toBeNull();
    expect(labelMove('w', 0, 120, 'e2e4', 'e2e4')).toBe('great');
    expect(labelMove('b', 100, 300, 'e7e5', 'd7d5')).toBe('blunder');
    expect(labelMove('w', 0, 100000, 'h7h8q', 'h7h8q')).toBe('great');
    expect(whiteShare(0)).toBe(50);
    expect(whiteShare(800)).toBe(100);
  });

  it('replays a promotion into the review frames', () => {
    const frames = replay([
      { san: 'e4', from: 'e2', to: 'e4', color: 'w', flags: 'b' },
      { san: 'e5', from: 'e7', to: 'e5', color: 'b', flags: 'b' },
    ]);
    expect(frames).toHaveLength(3);
    expect(frames[2]?.fen.startsWith('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR')).toBe(true);
    expect(frames[1]?.uci).toBe('e2e4');
  });
});
