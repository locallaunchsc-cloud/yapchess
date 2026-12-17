import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import { legalTargets } from '../src/client/chess-ui';
import {
  clearPremoveQueue,
  interpretBoardPointer,
  normalizePremoveTarget,
  premovePromotion,
  pseudoTargets,
  queuedFromDrop,
  releasePremove,
  settlePremove,
  shouldCancelPremove,
  type BoardPointer,
  type QueuedPremove,
} from '../src/shared/premove';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('premoves', () => {
  it('uses empty-board geometry, pawn steps, and castling squares', () => {
    expect(pseudoTargets(START, 'e2', 'w').sort()).toEqual(['d3', 'e3', 'e4', 'f3']);
    const pushed = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    expect(pseudoTargets(pushed, 'e4', 'w').sort()).toEqual(['d5', 'e5', 'f5']);
    expect(pseudoTargets(START, 'e7', 'b').sort()).toEqual(['d6', 'e5', 'e6', 'f6']);
    expect(pseudoTargets(START, 'b1', 'w')).toEqual(expect.arrayContaining(['a3', 'c3', 'd2']));
    const open = '4k3/8/8/8/8/8/8/4K3 w - - 0 1';
    expect(pseudoTargets(open, 'e1', 'w')).toEqual(expect.arrayContaining(['d1', 'd2', 'e2', 'f1', 'f2', 'c1', 'g1']));
    expect(pseudoTargets(open, 'e1', 'w')).not.toContain('c2');
    expect(pseudoTargets(START, 'd1', 'w')).toEqual(expect.arrayContaining(['a4', 'h5', 'd2', 'd8']));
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

  it('keeps a queued premove when a drop misses', () => {
    expect(shouldCancelPremove('escape', true)).toBe(true);
    expect(shouldCancelPremove('right', true)).toBe(true);
    expect(shouldCancelPremove('empty', true)).toBe(true);
    expect(shouldCancelPremove('illegal', true)).toBe(false);
    expect(shouldCancelPremove('right', false)).toBe(false);
    expect(shouldCancelPremove('empty', false)).toBe(false);
  });

  it('allows a diagonal pawn capture onto an empty square and a recapture onto your own piece', () => {
    expect(pseudoTargets(START, 'e2', 'w')).toEqual(expect.arrayContaining(['d3', 'f3']));
    const crowded = 'rnbqkbnr/ppp1pppp/8/3p4/4P3/2N5/PPPP1PPP/R1BQKBNR b KQkq - 1 2';
    expect(pseudoTargets(crowded, 'c3', 'w')).toContain('e4');
    expect(pseudoTargets(START, 'e1', 'w')).toEqual(expect.arrayContaining(['c1', 'g1', 'a1', 'h1']));
    expect(pseudoTargets(START, 'e8', 'b')).toEqual(expect.arrayContaining(['c8', 'g8', 'a8', 'h8']));
  });

  it('still offers premove geometry while the side to move is in check', () => {
    const checked = 'k3r3/8/8/8/8/8/8/1N2K3 w - - 0 1';
    expect(legalTargets(checked, 'b1')).not.toContain('a3');
    expect(pseudoTargets(checked, 'b1', 'w')).toEqual(expect.arrayContaining(['a3', 'c3', 'd2']));
    const castle = '1k2r3/8/8/8/8/8/8/R3K2R w KQ - 0 1';
    expect(pseudoTargets(castle, 'e1', 'w')).toEqual(expect.arrayContaining(['c1', 'g1', 'a1', 'h1']));
    expect(releasePremove(castle, { from: 'e1', to: 'g1' })).toBeNull();
  });

  it('turns a king dropped on a rook into the castling square and queens a pawn premove', () => {
    expect(normalizePremoveTarget('e1', 'h1', 'k')).toBe('g1');
    expect(normalizePremoveTarget('e1', 'a1', 'k')).toBe('c1');
    expect(normalizePremoveTarget('e8', 'h8', 'k')).toBe('g8');
    expect(normalizePremoveTarget('e8', 'a8', 'k')).toBe('c8');
    expect(normalizePremoveTarget('e1', 'h1', 'r')).toBe('h1');
    expect(normalizePremoveTarget('e2', 'e4', 'p')).toBe('e4');
    expect(queuedFromDrop(START, 'e1', 'h1', 'w', 0)).toEqual({ from: 'e1', to: 'g1', ply: 0 });
    expect(queuedFromDrop(START, 'a1', 'h1', 'w', 0)).toEqual({ from: 'a1', to: 'h1', ply: 0 });
    const seventh = 'k7/4P3/8/8/8/8/8/4K3 w - - 0 1';
    expect(queuedFromDrop(seventh, 'e7', 'e8', 'w', 3)).toEqual({ from: 'e7', to: 'e8', promotion: 'q', ply: 3 });
    expect(queuedFromDrop(seventh, 'e7', 'd8', 'w', 3).promotion).toBe('q');
    const first = queuedFromDrop(START, 'e2', 'e4', 'w', 1);
    const replaced = queuedFromDrop(START, 'd2', 'd4', 'w', 1);
    expect(first).toEqual({ from: 'e2', to: 'e4', ply: 1 });
    expect(replaced).toEqual({ from: 'd2', to: 'd4', ply: 1 });
  });

  it('keeps the queue on a clock tick, a same-ply sync, and while it is still the opponent turn', () => {
    const queued: QueuedPremove = { from: 'e2', to: 'e4', ply: 0 };
    expect(
      settlePremove({ queued, fen: START, ply: 0, turn: 'w', yourColor: 'w', over: false }),
    ).toEqual({ queued, play: null });
    const after = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    expect(
      settlePremove({ queued, fen: after, ply: 1, turn: 'b', yourColor: 'w', over: false }),
    ).toEqual({ queued, play: null });
    expect(
      settlePremove({ queued: null, fen: START, ply: 1, turn: 'w', yourColor: 'w', over: false }),
    ).toEqual({ queued: null, play: null });
  });

  it('fires a premove when the opponent move makes it our turn, including castling and promotion', () => {
    const chess = new Chess();
    chess.move('e4');
    const pushed = settlePremove({
      queued: { from: 'e7', to: 'e5', ply: 0 },
      fen: chess.fen(),
      ply: 1,
      turn: 'b',
      yourColor: 'b',
      over: false,
    });
    expect(pushed.play).toEqual({ from: 'e7', to: 'e5' });
    expect(pushed.queued).toBeNull();

    const castle = new Chess('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1');
    castle.move({ from: 'e8', to: 'f8' });
    const castled = settlePremove({
      queued: { from: 'e1', to: 'g1', ply: 0 },
      fen: castle.fen(),
      ply: 1,
      turn: 'w',
      yourColor: 'w',
      over: false,
    });
    expect(castled.play).toEqual({ from: 'e1', to: 'g1' });

    const race = new Chess('rnbqkbnr/ppp1pppp/8/3p4/4P3/2N5/PPPP1PPP/R1BQKBNR b KQkq - 1 2');
    race.move({ from: 'd5', to: 'e4' });
    const recapture = settlePremove({
      queued: { from: 'c3', to: 'e4', ply: 2 },
      fen: race.fen(),
      ply: 3,
      turn: 'w',
      yourColor: 'w',
      over: false,
    });
    expect(recapture.play).toEqual({ from: 'c3', to: 'e4' });

    const promo = new Chess('4k3/8/8/8/8/8/4p3/4K3 w - - 0 1');
    promo.move({ from: 'e1', to: 'd2' });
    const queened = settlePremove({
      queued: { from: 'e2', to: 'e1', ply: 0 },
      fen: promo.fen(),
      ply: 1,
      turn: 'b',
      yourColor: 'b',
      over: false,
    });
    expect(queened.play).toEqual({ from: 'e2', to: 'e1', promotion: 'q' });
    expect(queened.queued).toBeNull();
  });

  it('clears an illegal premove with no move and no throw when the opponent has moved', () => {
    const captured = new Chess('4k3/8/8/8/8/8/4p3/4K3 w - - 0 1');
    captured.move({ from: 'e1', to: 'e2' });
    expect(() =>
      settlePremove({
        queued: { from: 'e2', to: 'e1', ply: 0 },
        fen: captured.fen(),
        ply: 1,
        turn: 'b',
        yourColor: 'b',
        over: false,
      }),
    ).not.toThrow();
    expect(
      settlePremove({
        queued: { from: 'e2', to: 'e1', ply: 0 },
        fen: captured.fen(),
        ply: 1,
        turn: 'b',
        yourColor: 'b',
        over: false,
      }),
    ).toEqual({ queued: null, play: null });
    expect(
      settlePremove({
        queued: { from: 'e2', to: 'e4', ply: 0 },
        fen: START,
        ply: 1,
        turn: 'w',
        yourColor: 'w',
        over: true,
      }),
    ).toEqual({ queued: null, play: null });
  });

  it('cancels from a right-click, Escape, a tap, or the cancel button, and a new drop replaces the old premove', () => {
    const queued = { from: 'e2', to: 'e4' };
    const pointer = (patch: Partial<Parameters<typeof interpretBoardPointer>[0]>): BoardPointer =>
      interpretBoardPointer({
        ourTurn: false,
        queued,
        selected: null,
        square: 'e2',
        button: 'primary',
        phase: 'down',
        dragFrom: null,
        allowed: [],
        ...patch,
      });

    expect(pointer({ button: 'secondary', square: 'h4' })).toEqual({ type: 'cancel' });
    expect(pointer({ button: 'secondary', queued: null })).toEqual({ type: 'annotate' });
    expect(shouldCancelPremove('escape', true)).toBe(true);
    expect(clearPremoveQueue()).toBeNull();

    expect(pointer({ phase: 'tap', square: 'e2', dragFrom: 'e2' })).toEqual({ type: 'cancel' });
    expect(pointer({ phase: 'down', square: 'e4' })).toEqual({ type: 'cancel' });
    expect(pointer({ phase: 'tap', square: 'e4', dragFrom: 'e4', queued: { from: 'f3', to: 'e4' } })).toEqual({
      type: 'cancel',
    });
    expect(pointer({ phase: 'down', square: 'a5' })).toEqual({ type: 'cancel' });
    expect(pointer({ phase: 'down', square: 'a5', selected: 'b1', allowed: ['a3', 'c3'] })).toEqual({
      type: 'deselect',
    });

    expect(pointer({ phase: 'drop', dragFrom: 'e2', square: 'f3', allowed: ['d3', 'e3', 'e4', 'f3'] })).toEqual({
      type: 'move',
      from: 'e2',
      to: 'f3',
    });
    expect(pointer({ phase: 'down', selected: 'e2', square: 'f3', allowed: ['f3'] })).toEqual({
      type: 'move',
      from: 'e2',
      to: 'f3',
    });
    expect(pointer({ phase: 'drop', dragFrom: 'b1', square: 'd2', allowed: ['a3', 'c3', 'd2'] })).toEqual({
      type: 'move',
      from: 'b1',
      to: 'd2',
    });
    expect(pointer({ phase: 'tap', selected: 'b1', square: 'd2', dragFrom: 'd2', allowed: ['d2'] })).toEqual({
      type: 'move',
      from: 'b1',
      to: 'd2',
    });
    expect(pointer({ phase: 'drop', dragFrom: 'e1', square: 'h1', allowed: ['g1', 'h1', 'd1'] })).toEqual({
      type: 'move',
      from: 'e1',
      to: 'h1',
    });
    expect(pointer({ phase: 'drop', dragFrom: 'e2', square: 'e5', allowed: ['e3', 'e4'] })).toEqual({
      type: 'deselect',
    });
    expect(pointer({ ourTurn: true, queued: null, phase: 'drop', dragFrom: 'e2', square: 'e4', allowed: ['e4'] })).toEqual({
      type: 'move',
      from: 'e2',
      to: 'e4',
    });
    expect(pointer({ ourTurn: true, queued: null, phase: 'tap', square: 'e2', dragFrom: 'e2' })).toEqual({
      type: 'select',
    });
    expect(clearPremoveQueue()).toBeNull();
  });

  it('does not let the clock handler clear a queued premove', () => {
    const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/client/App.tsx'), 'utf8');
    const start = source.indexOf("socket.on('clock'");
    const end = source.indexOf("socket.on('game_over'");
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    expect(source.slice(start, end)).not.toContain('premove');
  });

  it('queues a premove while the previous move is still waiting on the server', () => {
    const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/client/App.tsx'), 'utf8');
    const start = source.indexOf('function requestMove');
    const end = source.indexOf('function commitMove');
    const body = source.slice(start, end);
    expect(body).not.toContain('overrideRef.current) return');
    expect(body).toContain('overrideRef.current != null || current.turn !== current.yourColor');
  });
});
