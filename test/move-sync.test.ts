import { describe, expect, it } from 'vitest';
import { classifyClock, shouldAdopt, type Snapshot } from '../src/client/move-sync';

const local: Snapshot = { id: 'g', ply: 3, fen: 'fen-3', result: null };

describe('move snapshots', () => {
  it('applies the next ply and ignores a replay', () => {
    expect(shouldAdopt(local, { ...local, ply: 4, fen: 'fen-4' }, 'moved')).toBe('apply');
    expect(shouldAdopt(local, local, 'moved')).toBe('ignore');
    expect(shouldAdopt(local, local, 'state')).toBe('ignore');
    expect(shouldAdopt(local, { ...local, ply: 2, fen: 'fen-2' }, 'moved')).toBe('ignore');
  });

  it('asks for a full state when a move skips a ply or disagrees on the position', () => {
    expect(shouldAdopt(local, { ...local, ply: 5, fen: 'fen-5' }, 'moved')).toBe('resync');
    expect(shouldAdopt(local, { ...local, fen: 'other' }, 'moved')).toBe('resync');
    expect(shouldAdopt(local, { ...local, ply: 5, fen: 'fen-5' }, 'state')).toBe('apply');
    expect(shouldAdopt(local, { ...local, fen: 'other' }, 'state')).toBe('apply');
  });

  it('applies a finished game even when the pieces did not change', () => {
    expect(shouldAdopt(local, { ...local, result: { winner: 'white', reason: 'resignation' } }, 'state')).toBe('apply');
  });

  it('does not let an older clock change the turn', () => {
    expect(classifyClock(local, { ply: 2, fen: 'fen-2' })).toBe('ignore');
    expect(classifyClock(local, { ply: 4, fen: 'fen-4' })).toBe('resync');
    expect(classifyClock(local, { ply: 3, fen: 'fen-3' })).toBe('times');
    expect(classifyClock(local, { ply: 3, fen: 'other' })).toBe('resync');
  });
});
