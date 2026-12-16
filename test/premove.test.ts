import { describe, expect, it } from 'vitest';
import { premovePromotion, pseudoTargets, releasePremove, shouldCancelPremove } from '../src/shared/premove';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('premoves', () => {
  it('uses empty-board geometry, pawn steps, and castling squares', () => {
    expect(pseudoTargets(START, 'e2', 'w').sort()).toEqual(['d3', 'e3', 'e4', 'f3']);
    const pushed = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    expect(pseudoTargets(pushed, 'e4', 'w').sort()).toEqual(['d5', 'e5', 'f5']);
    expect(pseudoTargets(START, 'e7', 'b').sort()).toEqual(['d6', 'e5', 'e6', 'f6']);
    expect(pseudoTargets(START, 'b1', 'w')).toEqual(expect.arrayContaining(['a3', 'c3']));
    expect(pseudoTargets(START, 'b1', 'w')).not.toContain('d2');
    const open = '4k3/8/8/8/8/8/8/4K3 w - - 0 1';
    expect(pseudoTargets(open, 'e1', 'w')).toEqual(expect.arrayContaining(['d1', 'd2', 'e2', 'f1', 'f2', 'c1', 'g1']));
    expect(pseudoTargets(open, 'e1', 'w')).not.toContain('c2');
    expect(pseudoTargets(START, 'd1', 'w')).toEqual(expect.arrayContaining(['a4', 'h5']));
    expect(pseudoTargets(START, 'd1', 'w')).not.toContain('d2');
  });

  it('marks a pawn premove to the last rank as a promotion', () => {
    const fen = 'k7/4P3/8/8/8/8/8/4K3 w - - 0 1';
    expect(premovePromotion(fen, 'e7', 'e8', 'w')).toBe(true);
    expect(premovePromotion(fen, 'e7', 'd8', 'w')).toBe(true);
    expect(premovePromotion(START, 'e2', 'e4', 'w')).toBe(false);
  });

  it('plays a legal premove and auto-queens when no piece was chosen', () => {
    expect(releasePremove(START, { from: 'e2', to: 'e4' })).toEqual({ from: 'e2', to: 'e4' });
    const fen = 'k7/4P3/8/8/8/8/8/4K3 w - - 0 1';
    expect(releasePremove(fen, { from: 'e7', to: 'e8' })).toEqual({ from: 'e7', to: 'e8', promotion: 'q' });
    expect(releasePremove(fen, { from: 'e7', to: 'e8', promotion: 'n' })?.promotion).toBe('n');
  });

  it('clears an illegal premove with no move', () => {
    expect(releasePremove(START, { from: 'e2', to: 'e5' })).toBeNull();
    expect(releasePremove(START, { from: 'e1', to: 'g1' })).toBeNull();
    const blocked = '4k3/8/8/8/3P4/8/8/B3K3 w - - 0 1';
    expect(pseudoTargets(blocked, 'a1', 'w')).toContain('h8');
    expect(releasePremove(blocked, { from: 'a1', to: 'h8' })).toBeNull();
    const captured = '4k3/8/8/8/8/8/8/4K3 w - - 0 1';
    expect(releasePremove(captured, { from: 'e2', to: 'e4' })).toBeNull();
  });

  it('cancels on escape, right-click, an empty square, or an illegal drop', () => {
    expect(shouldCancelPremove('escape', true)).toBe(true);
    expect(shouldCancelPremove('right', true)).toBe(true);
    expect(shouldCancelPremove('empty', true)).toBe(true);
    expect(shouldCancelPremove('illegal', true)).toBe(true);
    expect(shouldCancelPremove('right', false)).toBe(false);
    expect(shouldCancelPremove('empty', false)).toBe(false);
  });
});
