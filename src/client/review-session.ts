import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import type { Color, HistoryMove } from '../shared/types';
import { evalText, labelMove, whiteCentipawns, whiteScore, whiteShare, type MoveLabel } from '../shared/review';
import { startEngine, type Analysis, type Engine } from './engine';

export type ReviewFrame = {
  fen: string;
  turn: Color;
  lastMove: { from: string; to: string } | null;
  label: MoveLabel;
  evalLabel: string;
  share: number;
  coach: { from: string; to: string } | null;
  san: string | null;
  busy: boolean;
  engineDown: boolean;
};

function uciOf(move: HistoryMove): string {
  const promotion = move.san.match(/=([QRBN])/i)?.[1]?.toLowerCase();
  return `${move.from}${move.to}${promotion ?? ''}`;
}

export function replay(history: HistoryMove[]): { fen: string; move: HistoryMove | null; uci: string | null }[] {
  const chess = new Chess();
  const frames = [{ fen: chess.fen(), move: null as HistoryMove | null, uci: null as string | null }];
  for (const move of history) {
    const promotion = move.san.match(/=([QRBN])/i)?.[1]?.toLowerCase();
    try {
      chess.move({ from: move.from, to: move.to, promotion: promotion as 'q' | 'r' | 'b' | 'n' | undefined });
    } catch {
      break;
    }
    frames.push({ fen: chess.fen(), move, uci: uciOf(move) });
  }
  return frames;
}

function coachFrom(best: string | null): { from: string; to: string } | null {
  if (!best || best.length < 4) return null;
  const from = best.slice(0, 2);
  const to = best.slice(2, 4);
  if (!/^[a-h][1-8]$/.test(from) || !/^[a-h][1-8]$/.test(to)) return null;
  return { from, to };
}

function turnOf(fen: string): Color {
  return fen.split(' ')[1] === 'b' ? 'b' : 'w';
}

export function useReview(gameId: string, history: HistoryMove[] | undefined) {
  const moves = history ?? [];
  const key = moves.map((move) => `${move.from}${move.to}${move.san}`).join('|');
  const frames = useMemo(() => replay(moves), [key]);
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [cache, setCache] = useState<Record<string, Analysis>>({});
  const [busy, setBusy] = useState(false);
  const [engineDown, setEngineDown] = useState(false);
  const cacheRef = useRef(cache);
  const engineRef = useRef<Engine | null>(null);
  cacheRef.current = cache;

  useEffect(() => {
    setOpen(false);
    setIndex(0);
    cacheRef.current = {};
    setCache({});
    setEngineDown(false);
  }, [gameId]);

  useEffect(() => () => engineRef.current?.close(), []);

  useEffect(() => {
    if (!open) return;
    const wanted = [frames[index]?.fen, index > 0 ? frames[index - 1]?.fen : null].filter((fen): fen is string => Boolean(fen));
    const missing = wanted.filter((fen) => !cacheRef.current[fen]);
    if (missing.length === 0) return;
    let cancel = false;
    setBusy(true);
    if (!engineRef.current) engineRef.current = startEngine();
    const engine = engineRef.current;
    void (async () => {
      try {
        for (const fen of missing) {
          if (cacheRef.current[fen]) continue;
          const analysis = await engine.analyze(fen);
          if (cancel) return;
          cacheRef.current = { ...cacheRef.current, [fen]: analysis };
          setCache(cacheRef.current);
        }
        if (!cancel) setEngineDown(false);
      } catch {
        if (!cancel) setEngineDown(true);
      } finally {
        if (!cancel) setBusy(false);
      }
    })();
    return () => {
      cancel = true;
    };
  }, [open, index, frames]);

  const current = frames[Math.min(index, frames.length - 1)] ?? frames[0];
  const previous = index > 0 ? frames[index - 1] : null;
  const after = current ? cache[current.fen] : undefined;
  const before = previous ? cache[previous.fen] : undefined;
  let label: MoveLabel = null;
  if (current?.move && current.uci && before && after) {
    const beforeWhite = whiteCentipawns(whiteScore(before, turnOf(previous!.fen)));
    const afterWhite = whiteCentipawns(whiteScore(after, turnOf(current.fen)));
    label = labelMove(current.move.color, beforeWhite, afterWhite, current.uci, before.best);
  }
  const score = after ? whiteScore(after, turnOf(current.fen)) : null;
  const view: ReviewFrame | null = open && current
    ? {
        fen: current.fen,
        turn: turnOf(current.fen),
        lastMove: current.move ? { from: current.move.from, to: current.move.to } : null,
        label,
        evalLabel: engineDown ? 'No engine' : evalText(score),
        share: score ? whiteShare(whiteCentipawns(score)) : 50,
        coach: after ? coachFrom(after.best) : null,
        san: current.move?.san ?? null,
        busy,
        engineDown,
      }
    : null;

  return {
    open,
    setOpen: (next: boolean) => {
      if (next) setIndex(Math.max(0, frames.length - 1));
      setOpen(next);
    },
    index,
    count: frames.length,
    setIndex: (next: number) => setIndex(Math.max(0, Math.min(frames.length - 1, next))),
    view,
  };
}
