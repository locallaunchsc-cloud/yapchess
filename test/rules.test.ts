import { describe, expect, it } from 'vitest';
import { GameRoom } from '../src/server/game-room';
import { canPossiblyCheckmate } from '../src/server/material';
import { Chess } from 'chess.js';

function fresh(fen?: string, ms = 300_000) {
  return new GameRoom({
    id: 'g',
    mode: 'random',
    timeControl: '5',
    initialMs: ms,
    now: 0,
    white: { id: 'W', nickname: 'White', voice: 'voice' },
    black: { id: 'B', nickname: 'Black', voice: 'voice' },
    fen,
  });
}

describe('special chess rules', () => {
  it('castles both sides and refuses illegal castling', () => {
    const kingside = fresh('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    expect(kingside.move('W', 'e1', 'g1', undefined, 0).ok).toBe(true);
    expect(kingside.chess.get('g1')?.type).toBe('k');
    expect(kingside.chess.get('f1')?.type).toBe('r');

    const queenside = fresh('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    expect(queenside.move('W', 'e1', 'c1', undefined, 0).ok).toBe(true);
    expect(queenside.chess.get('c1')?.type).toBe('k');
    expect(queenside.chess.get('d1')?.type).toBe('r');

    const through = fresh('5rk1/8/8/8/8/8/8/4K2R w K - 0 1');
    expect(through.move('W', 'e1', 'g1', undefined, 0)).toMatchObject({ ok: false, reason: 'illegal' });

    const outOfCheck = fresh('4r1k1/8/8/8/8/8/8/4K2R w K - 0 1');
    expect(outOfCheck.chess.inCheck()).toBe(true);
    expect(outOfCheck.move('W', 'e1', 'g1', undefined, 0)).toMatchObject({ ok: false, reason: 'illegal' });

    const into = fresh('6rk/8/8/8/8/8/8/4K2R w K - 0 1');
    expect(into.move('W', 'e1', 'g1', undefined, 0)).toMatchObject({ ok: false, reason: 'illegal' });

    const blocked = fresh('4k3/8/8/8/8/8/8/4K1NR w K - 0 1');
    expect(blocked.move('W', 'e1', 'g1', undefined, 0)).toMatchObject({ ok: false, reason: 'illegal' });
  });

  it('drops castling rights after the king moves and returns', () => {
    const game = fresh('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    expect(game.move('W', 'e1', 'f1', undefined, 0).ok).toBe(true);
    expect(game.move('B', 'e8', 'f8', undefined, 0).ok).toBe(true);
    expect(game.move('W', 'f1', 'e1', undefined, 0).ok).toBe(true);
    expect(game.move('B', 'f8', 'e8', undefined, 0).ok).toBe(true);
    expect(game.move('W', 'e1', 'g1', undefined, 0)).toMatchObject({ ok: false, reason: 'illegal' });
  });

  it('plays a legal en passant and rejects the discovered-check en passant', () => {
    const game = fresh();
    expect(game.move('W', 'e2', 'e4', undefined, 0).ok).toBe(true);
    expect(game.move('B', 'a7', 'a6', undefined, 0).ok).toBe(true);
    expect(game.move('W', 'e4', 'e5', undefined, 0).ok).toBe(true);
    expect(game.move('B', 'd7', 'd5', undefined, 0).ok).toBe(true);
    const ep = game.move('W', 'e5', 'd6', undefined, 0);
    expect(ep.ok).toBe(true);
    if (ep.ok) expect(ep.flags.includes('e') || ep.san.includes('x')).toBe(true);
    expect(game.chess.get('d6')?.type).toBe('p');
    expect(game.chess.get('d5')).toBeUndefined();

    const missed = fresh();
    missed.move('W', 'e2', 'e4', undefined, 0);
    missed.move('B', 'a7', 'a6', undefined, 0);
    missed.move('W', 'e4', 'e5', undefined, 0);
    missed.move('B', 'd7', 'd5', undefined, 0);
    missed.move('W', 'g1', 'f3', undefined, 0);
    expect(missed.move('B', 'h7', 'h6', undefined, 0).ok).toBe(true);
    expect(missed.move('W', 'e5', 'd6', undefined, 0)).toMatchObject({ ok: false, reason: 'illegal' });

    const pinned = fresh('8/8/8/8/1k1pP2R/8/8/4K3 b - e3 0 1');
    expect(pinned.move('B', 'd4', 'e3', undefined, 0)).toMatchObject({ ok: false, reason: 'illegal' });
    expect(pinned.move('B', 'd4', 'd3', undefined, 0).ok).toBe(true);
  });

  it('underpromotes to every piece and requires a promotion choice', () => {
    for (const piece of ['q', 'r', 'b', 'n'] as const) {
      const game = fresh('8/P7/8/8/4k3/8/8/4K3 w - - 0 1');
      const played = game.move('W', 'a7', 'a8', piece, 0);
      expect(played.ok).toBe(true);
      expect(game.chess.get('a8')?.type).toBe(piece);
      expect(game.chess.get('a8')?.color).toBe('w');
    }
    const missing = fresh('8/P7/8/8/4k3/8/8/4K3 w - - 0 1');
    expect(missing.move('W', 'a7', 'a8', undefined, 0)).toMatchObject({ ok: false, reason: 'promotion_required' });
    expect(missing.chess.get('a7')?.type).toBe('p');
  });

  it('distinguishes stalemate from checkmate', () => {
    const stale = fresh('k7/2K5/2Q5/8/8/8/8/8 w - - 0 1');
    expect(stale.move('W', 'c6', 'b6', undefined, 0).ok).toBe(true);
    expect(stale.result).toEqual({ winner: null, reason: 'stalemate' });

    const mate = fresh('k7/2K5/8/1Q6/8/8/8/8 w - - 0 1');
    expect(mate.move('W', 'b5', 'b7', undefined, 0).ok).toBe(true);
    expect(mate.result).toEqual({ winner: 'white', reason: 'checkmate' });
  });

  it('draws by threefold repetition', () => {
    const game = fresh();
    const sequence: [string, string, string][] = [
      ['W', 'g1', 'f3'],
      ['B', 'g8', 'f6'],
      ['W', 'f3', 'g1'],
      ['B', 'f6', 'g8'],
      ['W', 'g1', 'f3'],
      ['B', 'g8', 'f6'],
      ['W', 'f3', 'g1'],
      ['B', 'f6', 'g8'],
    ];
    for (const [id, from, to] of sequence) {
      expect(game.move(id, from, to, undefined, 0).ok).toBe(true);
    }
    expect(game.result).toEqual({ winner: null, reason: 'threefold' });
  });

  it('draws by the fifty-move rule', () => {
    const game = fresh('8/8/4k3/8/8/8/8/Q3K3 w - - 99 80');
    expect(game.result).toBeNull();
    expect(game.move('W', 'a1', 'a2', undefined, 0).ok).toBe(true);
    expect(game.result).toEqual({ winner: null, reason: 'fifty-move' });
  });

  it('draws immediately on insufficient material', () => {
    expect(fresh('8/8/4k3/8/8/8/8/4K3 w - - 0 1').result?.reason).toBe('insufficient');
    expect(fresh('8/8/4k3/8/8/8/8/4K1N1 w - - 0 1').result?.reason).toBe('insufficient');
    expect(fresh('8/8/4k3/8/8/8/8/4K2B w - - 0 1').result?.reason).toBe('insufficient');
    expect(fresh().result).toBeNull();
  });

  it('flags as a loss, or a draw when the opponent cannot mate', () => {
    const lost = fresh();
    lost.whiteMs = 40;
    lost.lastTick = 0;
    expect(lost.tick(80)).toBe(true);
    expect(lost.result).toEqual({ winner: 'black', reason: 'timeout' });
    expect(lost.whiteMs).toBe(0);

    const queenFlags = fresh('k7/8/8/8/8/8/8/Q6K w - - 0 1');
    expect(queenFlags.result).toBeNull();
    queenFlags.whiteMs = 10;
    queenFlags.lastTick = 0;
    queenFlags.tick(30);
    expect(queenFlags.result).toEqual({ winner: null, reason: 'timeout-insufficient' });

    const kingFlagsToQueen = fresh('k7/8/8/8/8/8/8/Q6K b - - 0 1');
    kingFlagsToQueen.blackMs = 10;
    kingFlagsToQueen.lastTick = 0;
    kingFlagsToQueen.tick(30);
    expect(kingFlagsToQueen.result).toEqual({ winner: 'white', reason: 'timeout' });

    const loneKingFlagsToKnights = fresh('k7/2n5/1n6/8/8/8/8/7K w - - 0 1');
    expect(canPossiblyCheckmate(loneKingFlagsToKnights.chess, 'b')).toBe(true);
    loneKingFlagsToKnights.whiteMs = 5;
    loneKingFlagsToKnights.lastTick = 0;
    loneKingFlagsToKnights.tick(20);
    expect(loneKingFlagsToKnights.result).toEqual({ winner: 'black', reason: 'timeout' });

    const knightsFlag = fresh('k7/2n5/1n6/8/8/8/8/7K b - - 0 1');
    expect(canPossiblyCheckmate(knightsFlag.chess, 'w')).toBe(false);
    knightsFlag.blackMs = 5;
    knightsFlag.lastTick = 0;
    knightsFlag.tick(20);
    expect(knightsFlag.result).toEqual({ winner: null, reason: 'timeout-insufficient' });
  });

  it('rejects illegal and out-of-turn moves without changing the position', () => {
    const game = fresh();
    const fen = game.chess.fen();
    expect(game.move('B', 'e7', 'e5', undefined, 0)).toMatchObject({ ok: false, reason: 'out_of_turn' });
    expect(game.move('W', 'e2', 'e5', undefined, 0)).toMatchObject({ ok: false, reason: 'illegal' });
    expect(game.move('W', 'e2', 'd4', undefined, 0)).toMatchObject({ ok: false, reason: 'illegal' });
    expect(game.chess.fen()).toBe(fen);
    expect(game.move('W', 'e2', 'e4', undefined, 0).ok).toBe(true);
    expect(game.chess.fen()).not.toBe(fen);
  });

  it('pauses the clock while a player is gone and rejects moves', () => {
    const game = fresh(undefined, 60_000);
    game.setPresence('b', false, 0);
    expect(game.clockRunning).toBe(false);
    expect(game.move('W', 'e2', 'e4', undefined, 1_000)).toMatchObject({ ok: false, reason: 'opponent_disconnected' });
    game.tick(5_000);
    expect(game.whiteMs).toBe(60_000);
    expect(game.blackMs).toBe(60_000);
    game.setPresence('b', true, 5_000);
    expect(game.clockRunning).toBe(true);
    game.tick(6_500);
    expect(game.whiteMs).toBe(58_500);
    expect(game.blackMs).toBe(60_000);
  });

  it('records resignation, agreed draws, and a PGN', () => {
    const game = fresh();
    expect(game.move('W', 'e2', 'e4', undefined, 10).ok).toBe(true);
    expect(game.offerDraw('W', 20)).toMatchObject({ ok: true, agreed: false });
    expect(game.respondDraw('B', false, 30)).toMatchObject({ agreed: false });
    expect(game.offerDraw('W', 40)).toMatchObject({ agreed: false });
    expect(game.respondDraw('B', true, 50)).toMatchObject({ agreed: true });
    expect(game.result).toEqual({ winner: null, reason: 'agreement' });
    expect(game.view('W', 50).pgn).toContain('1/2-1/2');
    expect(game.view('W', 50).pgn).toContain('e4');

    const resigned = fresh();
    resigned.move('W', 'e2', 'e4', undefined, 0);
    expect(resigned.resign('W', 10, 'resignation')).toMatchObject({ ok: true, already: false });
    expect(resigned.result).toEqual({ winner: 'black', reason: 'resignation' });
    expect(resigned.move('B', 'e7', 'e5', undefined, 20)).toMatchObject({ ok: false, reason: 'finished' });
  });

  it('knows which side can possibly checkmate', () => {
    expect(canPossiblyCheckmate(new Chess('8/8/8/4k3/8/8/8/4K3 w - - 0 1'), 'w')).toBe(false);
    expect(canPossiblyCheckmate(new Chess('8/8/8/4k3/8/8/8/4K1N1 w - - 0 1'), 'w')).toBe(false);
    expect(canPossiblyCheckmate(new Chess('8/8/8/4k3/8/8/8/4K2B w - - 0 1'), 'w')).toBe(false);
    expect(canPossiblyCheckmate(new Chess('k7/2n5/1n6/8/8/8/8/7K w - - 0 1'), 'b')).toBe(true);
    expect(canPossiblyCheckmate(new Chess('k7/8/8/8/8/8/8/Q6K w - - 0 1'), 'w')).toBe(true);
    expect(canPossiblyCheckmate(new Chess('k7/8/8/8/8/8/8/Q6K w - - 0 1'), 'b')).toBe(false);
  });
});
