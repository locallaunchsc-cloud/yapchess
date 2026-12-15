import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import { perftByApplyingMoves } from '../src/server/perft';

const SUITE: { name: string; fen?: string; depth: number; nodes: number; cross: number }[] = [
  { name: 'start', depth: 5, nodes: 4_865_609, cross: 3 },
  {
    name: 'kiwipete',
    fen: 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
    depth: 4,
    nodes: 4_085_603,
    cross: 3,
  },
  {
    name: 'position3',
    fen: '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
    depth: 5,
    nodes: 674_624,
    cross: 4,
  },
  {
    name: 'position4',
    fen: 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
    depth: 4,
    nodes: 422_333,
    cross: 3,
  },
  {
    name: 'position5',
    fen: 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
    depth: 4,
    nodes: 2_103_487,
    cross: 3,
  },
  {
    name: 'position6',
    fen: 'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10',
    depth: 4,
    nodes: 3_894_594,
    cross: 3,
  },
];

describe('perft', () => {
  it('matches the published suite, including the start position at depth 5', { timeout: 120_000 }, () => {
    for (const position of SUITE) {
      const chess = position.fen ? new Chess(position.fen) : new Chess();
      expect(chess.perft(position.depth), position.name).toBe(position.nodes);
    }
  });

  it('applies moves through the same from/to path the server uses', { timeout: 120_000 }, () => {
    expect(perftByApplyingMoves(undefined, 1)).toBe(20);
    for (const position of SUITE) {
      const chess = position.fen ? new Chess(position.fen) : new Chess();
      const official = chess.perft(position.cross);
      expect(perftByApplyingMoves(position.fen, position.cross), position.name).toBe(official);
    }
  });
});
