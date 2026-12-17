import { Chess, type Square } from 'chess.js';
import type { Color, GameResult, GameView, HistoryMove, TimeControlId, VoiceMode } from '../shared/types';
import { canPossiblyCheckmate } from './material';

const PROMOTIONS = new Set(['q', 'r', 'b', 'n']);

export type Slot = { id: string; nickname: string; voice: VoiceMode; badge?: string; rank?: string; plus?: boolean; founding?: boolean; style?: string };

export class GameRoom {
  readonly id: string;
  readonly mode: 'random' | 'invite';
  readonly timeControl: TimeControlId;
  readonly initialMs: number;
  readonly createdAt: number;
  whiteId: string;
  blackId: string;
  whiteName: string;
  blackName: string;
  whiteBadge = '';
  blackBadge = '';
  whiteRank = '';
  blackRank = '';
  whitePlus = false;
  blackPlus = false;
  whiteFounding = false;
  blackFounding = false;
  whiteStyle = '';
  blackStyle = '';
  whiteVoice: VoiceMode;
  blackVoice: VoiceMode;
  whiteMs: number;
  blackMs: number;
  clockRunning: boolean;
  lastTick: number;
  lastClockBroadcast: number;
  chess: Chess;
  result: GameResult | null = null;
  drawOffer: 'white' | 'black' | null = null;
  rematchWhite = false;
  rematchBlack = false;
  rematchStarted = false;
  whiteLeft = false;
  blackLeft = false;
  whiteConnected: boolean;
  blackConnected: boolean;
  lastMove: { from: string; to: string } | null = null;
  endNotified = false;
  /** Successful client move ids. A retry returns the same ply and is not applied again. */
  private readonly appliedMoves = new Map<string, { san: string; flags: string; color: Color; ply: number; fen: string }>();
  /** Keeps a replaced test position ahead of the ply the clients already have. */
  private plyBase = 0;
  /**
   * Moves already played, in order. chess.js `history()` and `pgn()` undo the
   * whole game and regenerate legal moves for every ply, so calling them on the
   * clock (once a second per player) pegs the CPU as games get longer.
   */
  private readonly trail: HistoryMove[] = [];
  private movetext = '';
  private pgnMoveNumber = 1;
  private pgnBlackFirst = false;
  roomCode: string | null = null;
  /** True for a game started from a private link (not a friend challenge). Private games cannot be spectated. */
  privateLink = false;
  whiteClips = false;
  blackClips = false;

  constructor(opts: {
    id: string;
    mode: 'random' | 'invite';
    timeControl: TimeControlId;
    initialMs: number;
    now: number;
    white: Slot;
    black: Slot;
    fen?: string;
  }) {
    this.id = opts.id;
    this.mode = opts.mode;
    this.timeControl = opts.timeControl;
    this.initialMs = opts.initialMs;
    this.createdAt = opts.now;
    this.whiteId = opts.white.id;
    this.blackId = opts.black.id;
    this.whiteName = opts.white.nickname;
    this.blackName = opts.black.nickname;
    this.whiteBadge = opts.white.badge ?? '';
    this.blackBadge = opts.black.badge ?? '';
    this.whiteRank = opts.white.rank ?? '';
    this.blackRank = opts.black.rank ?? '';
    this.whitePlus = opts.white.plus === true;
    this.blackPlus = opts.black.plus === true;
    this.whiteFounding = opts.white.plus === true && opts.white.founding === true;
    this.blackFounding = opts.black.plus === true && opts.black.founding === true;
    this.whiteStyle = opts.white.plus === true ? (opts.white.style ?? '') : '';
    this.blackStyle = opts.black.plus === true ? (opts.black.style ?? '') : '';
    this.whiteVoice = opts.white.voice;
    this.blackVoice = opts.black.voice;
    this.whiteMs = opts.initialMs;
    this.blackMs = opts.initialMs;
    this.clockRunning = true;
    this.lastTick = opts.now;
    this.lastClockBroadcast = opts.now;
    this.whiteConnected = true;
    this.blackConnected = true;
    this.chess = new Chess();
    if (opts.fen) this.chess.load(opts.fen, { preserveHeaders: true });
    this.stampHeaders();
    this.captureAnchor();
    this.evaluateEnd();
    if (this.result) this.clockRunning = false;
  }

  colorOf(playerId: string): Color | null {
    if (playerId === this.whiteId) return 'w';
    if (playerId === this.blackId) return 'b';
    return null;
  }

  opponentId(playerId: string): string | null {
    if (playerId === this.whiteId) return this.blackId;
    if (playerId === this.blackId) return this.whiteId;
    return null;
  }

  bothConnected(): boolean {
    return this.whiteConnected && this.blackConnected;
  }

  setClips(playerId: string, on: boolean) {
    if (playerId === this.whiteId) this.whiteClips = on;
    else if (playerId === this.blackId) this.blackClips = on;
  }

  setRank(playerId: string, rank: string) {
    if (playerId === this.whiteId) this.whiteRank = rank;
    else if (playerId === this.blackId) this.blackRank = rank;
  }

  setPlusMark(playerId: string, plus: boolean) {
    if (playerId === this.whiteId) this.whitePlus = plus;
    else if (playerId === this.blackId) this.blackPlus = plus;
  }

  setPlusStyle(playerId: string, style: string, founding: boolean) {
    if (playerId === this.whiteId) {
      this.whiteStyle = style;
      this.whiteFounding = founding;
    } else if (playerId === this.blackId) {
      this.blackStyle = style;
      this.blackFounding = founding;
    }
  }

  setNickname(playerId: string, nickname: string, badge?: string) {
    if (playerId === this.whiteId) {
      this.whiteName = nickname;
      if (badge != null) this.whiteBadge = badge;
    } else if (playerId === this.blackId) {
      this.blackName = nickname;
      if (badge != null) this.blackBadge = badge;
    }
    this.stampHeaders();
  }

  private stampHeaders() {
    this.chess.setHeader('Event', 'YapChess casual');
    this.chess.setHeader('Site', 'YapChess');
    this.chess.setHeader('White', this.whiteName);
    this.chess.setHeader('Black', this.blackName);
    this.chess.setHeader('TimeControl', `${Math.round(this.initialMs / 1000)}+0`);
    if (!this.result) this.chess.setHeader('Result', '*');
  }

  /** Commit time since lastTick onto the side to move. Flags if that side hits zero. */
  applyElapsed(now: number) {
    if (!this.clockRunning || this.result) return;
    const elapsed = Math.max(0, now - this.lastTick);
    this.lastTick = now;
    if (elapsed === 0) return;
    if (this.chess.turn() === 'w') this.whiteMs -= elapsed;
    else this.blackMs -= elapsed;
    if (this.whiteMs <= 0 || this.blackMs <= 0) {
      this.whiteMs = Math.max(0, this.whiteMs);
      this.blackMs = Math.max(0, this.blackMs);
      this.clockRunning = false;
      this.flag();
    }
  }

  tick(now: number): boolean {
    const before = this.result;
    this.applyElapsed(now);
    return before == null && this.result != null;
  }

  private flag() {
    const flagged: Color = this.whiteMs <= 0 ? 'w' : 'b';
    const opponent: Color = flagged === 'w' ? 'b' : 'w';
    if (!canPossiblyCheckmate(this.chess, opponent)) {
      this.finish({ winner: null, reason: 'timeout-insufficient' });
    } else {
      this.finish({ winner: opponent === 'w' ? 'white' : 'black', reason: 'timeout' });
    }
  }

  private finish(result: GameResult) {
    if (this.result) return;
    this.result = result;
    this.clockRunning = false;
    this.drawOffer = null;
    if (result.reason === 'abandoned') this.chess.setHeader('Result', '*');
    else if (result.winner === 'white') this.chess.setHeader('Result', '1-0');
    else if (result.winner === 'black') this.chess.setHeader('Result', '0-1');
    else this.chess.setHeader('Result', '1/2-1/2');
  }

  private evaluateEnd() {
    if (this.result) return;
    if (this.chess.isCheckmate()) {
      const winner = this.chess.turn() === 'w' ? 'black' : 'white';
      this.finish({ winner, reason: 'checkmate' });
      return;
    }
    if (this.chess.isStalemate()) {
      this.finish({ winner: null, reason: 'stalemate' });
      return;
    }
    if (this.chess.isThreefoldRepetition()) {
      this.finish({ winner: null, reason: 'threefold' });
      return;
    }
    if (this.chess.isInsufficientMaterial()) {
      this.finish({ winner: null, reason: 'insufficient' });
      return;
    }
    if (this.chess.isDrawByFiftyMoves()) {
      this.finish({ winner: null, reason: 'fifty-move' });
    }
  }

  setPresence(color: Color, connected: boolean, now: number) {
    if (color === 'w') this.whiteConnected = connected;
    else this.blackConnected = connected;
    if (this.result) return;
    if (this.whiteConnected && this.blackConnected) {
      if (!this.clockRunning) {
        this.lastTick = now;
        this.clockRunning = true;
      }
    } else if (this.clockRunning) {
      this.applyElapsed(now);
      this.clockRunning = false;
    }
  }

  move(
    playerId: string,
    fromRaw: string,
    toRaw: string,
    promotion: string | undefined,
    now: number,
    moveId = '',
  ):
    | { ok: true; san: string; flags: string; color: Color; ply: number; fen: string; duplicate: boolean }
    | { ok: false; reason: string } {
    if (moveId) {
      const prior = this.appliedMoves.get(moveId);
      if (prior) return { ok: true, ...prior, duplicate: true };
    }
    if (this.result) return { ok: false, reason: 'finished' };
    const color = this.colorOf(playerId);
    if (!color) return { ok: false, reason: 'not_player' };
    if (!this.bothConnected()) return { ok: false, reason: 'opponent_disconnected' };
    this.applyElapsed(now);
    if (this.result) return { ok: false, reason: 'timeout' };
    if (this.chess.turn() !== color) return { ok: false, reason: 'out_of_turn' };

    const from = fromRaw.toLowerCase();
    const to = toRaw.toLowerCase();
    if (!/^[a-h][1-8]$/.test(from) || !/^[a-h][1-8]$/.test(to)) return { ok: false, reason: 'illegal' };

    let candidates;
    try {
      candidates = this.chess.moves({ square: from as Square, verbose: true }).filter((entry) => entry.to === to);
    } catch {
      return { ok: false, reason: 'illegal' };
    }
    if (candidates.length === 0) return { ok: false, reason: 'illegal' };
    const needsPromo = candidates.some((entry) => entry.promotion);
    if (needsPromo && (!promotion || !PROMOTIONS.has(promotion))) {
      return { ok: false, reason: 'promotion_required' };
    }

    let played;
    try {
      played = this.chess.move({
        from,
        to,
        promotion: needsPromo ? promotion : undefined,
      });
    } catch {
      return { ok: false, reason: 'illegal' };
    }

    this.lastMove = { from, to };
    this.drawOffer = null;
    this.remember({
      san: played.san,
      from: played.from,
      to: played.to,
      color: played.color,
      flags: played.flags,
    });
    this.evaluateEnd();
    if (this.result) this.clockRunning = false;
    const ply = this.plyCount();
    const fen = this.chess.fen();
    if (moveId) this.appliedMoves.set(moveId, { san: played.san, flags: played.flags, color, ply, fen });
    return { ok: true, san: played.san, flags: played.flags, color, ply, fen, duplicate: false };
  }

  resign(playerId: string, now: number, reason: 'resignation' | 'skip') {
    if (this.result) return { ok: false as const, reason: 'finished' };
    const color = this.colorOf(playerId);
    if (!color) return { ok: false as const, reason: 'not_player' };
    this.applyElapsed(now);
    if (this.result) return { ok: true as const, already: true };
    this.finish({ winner: color === 'w' ? 'black' : 'white', reason });
    return { ok: true as const, already: false };
  }

  offerDraw(playerId: string, now: number) {
    if (this.result) return { ok: false as const, reason: 'finished' };
    const color = this.colorOf(playerId);
    if (!color) return { ok: false as const, reason: 'not_player' };
    const side = color === 'w' ? 'white' : 'black';
    if (this.drawOffer && this.drawOffer !== side) {
      this.applyElapsed(now);
      if (!this.result) this.finish({ winner: null, reason: 'agreement' });
      return { ok: true as const, agreed: true };
    }
    this.drawOffer = side;
    return { ok: true as const, agreed: false };
  }

  respondDraw(playerId: string, accept: boolean, now: number) {
    if (this.result) return { ok: false as const, reason: 'finished' };
    const color = this.colorOf(playerId);
    if (!color) return { ok: false as const, reason: 'not_player' };
    const side = color === 'w' ? 'white' : 'black';
    if (!this.drawOffer || this.drawOffer === side) return { ok: false as const, reason: 'no_offer' };
    if (!accept) {
      this.drawOffer = null;
      return { ok: true as const, agreed: false };
    }
    this.applyElapsed(now);
    if (!this.result) this.finish({ winner: null, reason: 'agreement' });
    return { ok: true as const, agreed: true };
  }

  winByDisconnect(winner: Color) {
    if (this.result) return;
    this.clockRunning = false;
    this.finish({ winner: winner === 'w' ? 'white' : 'black', reason: 'disconnect' });
  }

  abandon() {
    if (this.result) return;
    this.clockRunning = false;
    this.finish({ winner: null, reason: 'abandoned' });
  }

  setFen(fen: string, now: number): boolean {
    const nextBase = this.plyCount() + 1;
    try {
      this.chess.load(fen, { preserveHeaders: true });
    } catch {
      return false;
    }
    this.plyBase = nextBase;
    this.trail.length = 0;
    this.movetext = '';
    this.captureAnchor();
    this.lastMove = null;
    this.appliedMoves.clear();
    this.result = null;
    this.endNotified = false;
    this.drawOffer = null;
    this.lastTick = now;
    this.stampHeaders();
    this.evaluateEnd();
    this.clockRunning = this.result ? false : this.bothConnected();
    return true;
  }

  /** SANs in play order. Safe to replay; does not walk chess.js history. */
  sans(): string[] {
    return this.trail.map((move) => move.san);
  }

  /** Ply, FEN, and side to move. Used by sync so a matching client does not rebuild the PGN. */
  stamp(): { ply: number; fen: string; turn: Color } {
    return { ply: this.plyCount(), fen: this.chess.fen(), turn: this.chess.turn() };
  }

  /** Clock broadcast. Deliberately skips history and PGN. */
  clockAt(now: number): {
    whiteMs: number;
    blackMs: number;
    clockRunning: boolean;
    turn: Color;
    ply: number;
    fen: string;
  } {
    const clocks = this.clocks(now);
    return { ...clocks, turn: this.chess.turn(), ply: this.plyCount(), fen: this.chess.fen() };
  }

  private plyCount(): number {
    return this.plyBase + this.trail.length;
  }

  private clocks(now: number): { whiteMs: number; blackMs: number; clockRunning: boolean } {
    let whiteMs = this.whiteMs;
    let blackMs = this.blackMs;
    const clockRunning = this.clockRunning && !this.result;
    if (clockRunning) {
      const elapsed = Math.max(0, now - this.lastTick);
      if (this.chess.turn() === 'w') whiteMs = Math.max(0, whiteMs - elapsed);
      else blackMs = Math.max(0, blackMs - elapsed);
    }
    return { whiteMs, blackMs, clockRunning };
  }

  private captureAnchor() {
    const parts = this.chess.fen().split(' ');
    this.pgnBlackFirst = parts[1] === 'b';
    const fullmove = Number(parts[5]);
    this.pgnMoveNumber = Number.isInteger(fullmove) && fullmove > 0 ? fullmove : 1;
  }

  private remember(move: HistoryMove) {
    this.trail.push(move);
    const index = this.trail.length - 1;
    if (move.color === 'b' && index === 0 && this.pgnBlackFirst) {
      this.movetext = `${this.pgnMoveNumber}. ... ${move.san}`;
      return;
    }
    if (move.color === 'w') {
      const number = this.pgnBlackFirst
        ? this.pgnMoveNumber + Math.floor((index + 1) / 2)
        : this.pgnMoveNumber + Math.floor(index / 2);
      this.movetext += `${this.movetext ? ' ' : ''}${number}. ${move.san}`;
      return;
    }
    this.movetext += ` ${move.san}`;
  }

  private pgnText(): string {
    const headers = this.chess.getHeaders();
    const lines: string[] = [];
    for (const key of Object.keys(headers)) {
      const value = headers[key];
      if (!value) continue;
      lines.push(`[${key} "${value}"]`);
    }
    const result = headers.Result || '*';
    const body = this.movetext ? `${this.movetext} ${result}` : ` ${result}`;
    if (lines.length === 0) return body.trimStart();
    if (this.movetext) return `${lines.join('\n')}\n\n${body}`;
    return `${lines.join('\n')}\n${body}`;
  }

  view(playerId: string, now: number): GameView {
    const yourColor = this.colorOf(playerId) ?? 'w';
    const youWhite = yourColor === 'w';
    const clocks = this.clocks(now);
    return {
      id: this.id,
      mode: this.mode,
      timeControl: this.timeControl,
      fen: this.chess.fen(),
      ply: this.plyCount(),
      turn: this.chess.turn(),
      yourColor,
      whiteName: this.whiteName,
      blackName: this.blackName,
      whiteBadge: this.whiteBadge,
      blackBadge: this.blackBadge,
      whiteRank: this.whiteRank,
      blackRank: this.blackRank,
      whitePlus: this.whitePlus,
      blackPlus: this.blackPlus,
      whiteFounding: this.whiteFounding,
      blackFounding: this.blackFounding,
      whiteStyle: this.whiteStyle,
      blackStyle: this.blackStyle,
      whiteMs: clocks.whiteMs,
      blackMs: clocks.blackMs,
      serverNow: now,
      clockRunning: clocks.clockRunning,
      initialMs: this.initialMs,
      inCheck: this.chess.inCheck(),
      lastMove: this.lastMove,
      history: this.trail.slice(),
      status: this.result ? 'finished' : 'active',
      result: this.result,
      drawOffer: this.drawOffer,
      rematchWhite: this.rematchWhite,
      rematchBlack: this.rematchBlack,
      opponentConnected: youWhite ? this.blackConnected : this.whiteConnected,
      yourVoice: youWhite ? this.whiteVoice : this.blackVoice,
      opponentVoice: youWhite ? this.blackVoice : this.whiteVoice,
      opponentLeft: youWhite ? this.blackLeft : this.whiteLeft,
      pgn: this.pgnText(),
      roomCode: this.roomCode,
      yourClips: youWhite ? this.whiteClips : this.blackClips,
      opponentClips: youWhite ? this.blackClips : this.whiteClips,
    };
  }
}
