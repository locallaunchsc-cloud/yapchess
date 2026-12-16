import { describe, expect, it } from 'vitest';
import { arrowPoints, squareCenter, toggleArrow, toggleMark } from '../src/client/arrows';

describe('board arrows', () => {
  it('draws a straight move and an L for a knight move', () => {
    const straight = arrowPoints('e2', 'e4', 'w');
    expect(straight).toHaveLength(2);
    expect(straight[0]).toEqual(squareCenter('e2', 'w'));
    expect(straight[1]).not.toEqual(squareCenter('e4', 'w'));

    const knight = arrowPoints('g1', 'f3', 'w');
    expect(knight).toHaveLength(3);
    expect(knight[0]).toEqual(squareCenter('g1', 'w'));
    expect(knight[1]).toEqual(squareCenter('g3', 'w'));
    expect(knight[2]).not.toEqual(squareCenter('f3', 'w'));

    const flipped = arrowPoints('g1', 'f3', 'b');
    expect(flipped[1]).toEqual(squareCenter('g3', 'b'));
    expect(flipped[0]).toEqual({ x: 1.5, y: 0.5 });
  });

  it('toggles the same mark or arrow off', () => {
    expect(toggleMark(['e4'], 'e4')).toEqual([]);
    expect(toggleMark(['d4'], 'e4')).toEqual(['d4', 'e4']);
    expect(toggleArrow([{ from: 'g1', to: 'f3' }], 'g1', 'f3')).toEqual([]);
    expect(toggleArrow([{ from: 'e2', to: 'e4' }], 'g1', 'f3')).toEqual([
      { from: 'e2', to: 'e4' },
      { from: 'g1', to: 'f3' },
    ]);
  });
});