import crypto from 'node:crypto';
import { Chess } from 'chess.js';
import { FREE_CLIPS, clampClipUsed, freeClipsLeft } from '../shared/clips';
import { sanitizeBadge, type Badge } from '../shared/flair';
import { randomNickname, sanitizeNickname } from '../shared/names';
import { hasPlus } from '../shared/plus';
import { parseSkill, skillCompatible, type SkillSeek } from '../shared/skill';
import { isTimeControl, shorterTime, timeControlMs } from '../shared/time';
import {
  isEmoji,
  type Color,
  type GameView,
  type IceServer,
  type MoveAck,
  type LobbyStats,
  type SessionInfo,
  type TimeControlId,
  type VoiceMode,
} from '../shared/types';
import { publicIceServers, staticIceServers, type AppConfig } from './config';
import { GameRoom } from './game-room';
import type { Logger } from './logger';
import { ClipAllowance } from './clip-allowance';
import { CreatorBook } from './creators';
import { normalizeCreatorCode } from '../shared/creator';
import { MIC_RESTORE_MS } from '../shared/mic-policy';
import { DailyMetrics, FEATURES, type FeatureName } from './metrics';
import type { Handle, Scheduler } from './scheduler';
import { createTurnClient, meteredIceServers, type TurnClient } from './turn';

type Session = {
  id: string;
  token: string;
  socketId: string | null;
  nickname: string;
  badge: Badge;
  featuresUsed: Set<FeatureName>;
  connected: boolean;
  blocked: Set<string>;
  skipTimes: number[];
  lastReactionAt: number;
  prefs: { timeControl: TimeControlId; voice: VoiceMode };
  skill: SkillSeek | null;
  clipsOn: boolean;
  plus: boolean;
  entitlementId: string | null;
  anon: string;
  clipsUsed: number;
  ref: string | null;
  gameId: string | null;
  color: Color | null;
  inviteCode: string | null;
  enqueuedAt: number | null;
  disconnectedAt: number | null;
  wantsQueue: boolean;
  /** True only after this client reports a live microphone track. */
  micLive: boolean;
};

type Outbound = { id: string; event: string; payload: unknown };

type Relay = { username: string | null; ice: IceServer[]; closed: boolean };

export type LobbyDeps = {
  config: AppConfig;
  now: () => number;
  random: () => number;
  schedule: Scheduler;
  log: Logger;
  emit: (playerId: string, event: string, payload: unknown) => void;
  turn?: TurnClient;
  metrics?: DailyMetrics;
  creators?: CreatorBook;
  clips?: ClipAllowance;
};

const TIME_IDS: TimeControlId[] = ['1', '3', '5', '10'];

export class Lobby {
  readonly config: AppConfig;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly schedule: Scheduler;
  private readonly log: Logger;
  private readonly emit: LobbyDeps['emit'];
  private readonly turn: TurnClient;
  private readonly daily: DailyMetrics | undefined;
  private readonly creators: CreatorBook | undefined;
  private readonly clips: ClipAllowance;
  private readonly relays = new Map<string, Relay>();
  private readonly sessions = new Map<string, Session>();
  private readonly bySocket = new Map<string, string>();
  private readonly queues: Record<TimeControlId, string[]> = { '1': [], '3': [], '5': [], '10': [] };
  private readonly skillQueues: Record<TimeControlId, string[]> = { '1': [], '3': [], '5': [], '10': [] };
  private readonly games = new Map<string, GameRoom>();
  private readonly invites = new Map<string, { hostId: string; createdAt: number }>();
  private readonly graceTimers = new Map<string, Handle>();
  private readonly micTimers = new Map<string, Handle>();
  private pending: Outbound[] = [];
  private flushing = false;
  private matching = false;
  private matchAgain = false;
  private loop: Handle | null = null;
  private lastStats = 0;
  private movesAccepted = 0;
  private movesRejected = 0;
  private matches = 0;
  private skips = 0;
  private reports = 0;

  constructor(deps: LobbyDeps) {
    this.config = deps.config;
    this.now = deps.now;
    this.random = deps.random;
    this.schedule = deps.schedule;
    this.log = deps.log;
    this.emit = deps.emit;
    this.turn = deps.turn ?? createTurnClient(deps.config);
    this.daily = deps.metrics;
    this.creators = deps.creators;
    this.clips = deps.clips ?? new ClipAllowance();
  }

  start() {
    this.loop?.cancel();
    this.loop = this.schedule.every(100, () => this.pump());
  }

  stop() {
    this.loop?.cancel();
    this.loop = null;
    for (const handle of this.graceTimers.values()) handle.cancel();
    this.graceTimers.clear();
    for (const handle of this.micTimers.values()) handle.cancel();
    this.micTimers.clear();
  }

  pump() {
    this.onTick();
    this.tryMatch();
    this.broadcastStats(false);
    this.flush();
  }

  socketIdOf(playerId: string): string | null {
    return this.sessions.get(playerId)?.socketId ?? null;
  }

  stats(): LobbyStats {
    let playersOnline = 0;
    for (const session of this.sessions.values()) if (session.connected) playersOnline += 1;
    let gamesInProgress = 0;
    for (const game of this.games.values()) if (!game.result) gamesInProgress += 1;
    let queue = 0;
    for (const ids of Object.values(this.queues)) queue += ids.length;
    for (const ids of Object.values(this.skillQueues)) queue += ids.length;
    return { playersOnline, gamesInProgress, queue };
  }

  metrics() {
    return {
      movesAccepted: this.movesAccepted,
      movesRejected: this.movesRejected,
      matches: this.matches,
      skips: this.skips,
      reports: this.reports,
    };
  }

  iceServers() {
    return publicIceServers(this.config);
  }

  inspect(playerId: string) {
    const game = this.gameOf(playerId);
    if (!game) return null;
    return {
      id: game.id,
      fen: game.chess.fen(),
      whiteMs: game.whiteMs,
      blackMs: game.blackMs,
      running: game.clockRunning,
      result: game.result,
      whiteConnected: game.whiteConnected,
      blackConnected: game.blackConnected,
      turn: game.chess.turn(),
      mode: game.mode,
      timeControl: game.timeControl,
      whiteId: game.whiteId,
      blackId: game.blackId,
    };
  }

  invariants(): string[] {
    const problems: string[] = [];
    const seated = new Map<string, string>();
    for (const session of this.sessions.values()) {
      if (session.connected && !session.socketId) problems.push(`connected without socket ${session.id}`);
      if (!session.connected && session.socketId) problems.push(`socket while disconnected ${session.id}`);
      if (session.socketId && this.bySocket.get(session.socketId) !== session.id) {
        problems.push(`socket map mismatch ${session.id}`);
      }
      if (session.gameId) {
        if (seated.has(session.id)) problems.push(`player in two games ${session.id}`);
        seated.set(session.id, session.gameId);
        const game = this.games.get(session.gameId);
        if (!game) problems.push(`dangling game ${session.id}`);
        else if (game.whiteId !== session.id && game.blackId !== session.id) {
          problems.push(`not seated ${session.id}`);
        }
      }
      if (session.enqueuedAt != null) {
        const listed = TIME_IDS.some(
          (tc) => this.queues[tc].includes(session.id) || this.skillQueues[tc].includes(session.id),
        );
        if (!listed) problems.push(`queue flag orphan ${session.id}`);
        if (session.gameId) {
          const game = this.games.get(session.gameId);
          if (game && !game.result) problems.push(`active player queued ${session.id}`);
        }
      }
    }
    const seenQueue = new Set<string>();
    for (const tc of TIME_IDS) {
      for (const id of [...this.queues[tc], ...this.skillQueues[tc]]) {
        if (seenQueue.has(id)) problems.push(`duplicate queue ${id}`);
        seenQueue.add(id);
        const session = this.sessions.get(id);
        if (!session) problems.push(`queue ghost ${id}`);
        else if (session.enqueuedAt == null) problems.push(`queued without flag ${id}`);
      }
    }
    for (const game of this.games.values()) {
      if (game.whiteId === game.blackId) problems.push(`self match ${game.id}`);
      const history = game.chess.history();
      if (history.length === 0) continue;
      try {
        const replay = new Chess();
        for (const san of history) replay.move(san);
        if (replay.fen() !== game.chess.fen()) problems.push(`replay mismatch ${game.id}`);
      } catch {
        problems.push(`replay threw ${game.id}`);
      }
    }
    return problems;
  }

  hello(socketId: string, payload: unknown, access: { plus?: boolean; entitlementId?: string | null } = {}) {
    const body = asRecord(payload);
    const wantId = typeof body.playerId === 'string' ? body.playerId : '';
    const token = typeof body.token === 'string' ? body.token : '';
    let expired = false;
    let resumed = false;
    let session: Session | undefined;
    if (wantId && token) {
      const existing = this.sessions.get(wantId);
      if (existing && existing.token === token) {
        session = existing;
        resumed = true;
      } else expired = true;
    }
    let replacedSocketId: string | null = null;
    if (!session) session = this.makeSession(body.nickname);
    if (access.plus !== undefined) session.plus = access.plus;
    if (access.entitlementId !== undefined) session.entitlementId = access.entitlementId;
    session.nickname = sanitizeNickname(body.nickname, session.nickname);
    if (hasPlus('flair', session.plus)) session.badge = sanitizeBadge(body.badge, session.badge);
    else session.badge = '';
    if (session.socketId && session.socketId !== socketId) {
      replacedSocketId = session.socketId;
      this.bySocket.delete(session.socketId);
    }
    session.socketId = socketId;
    session.connected = true;
    session.disconnectedAt = null;
    this.bySocket.set(socketId, session.id);
    this.clearGrace(session.id);
    session.anon = cleanAnon(body.anon);
    const reported = clampReported(body.clipsUsed);
    session.clipsUsed = session.anon
      ? this.clips.note(session.anon, Math.max(session.clipsUsed, reported))
      : Math.max(session.clipsUsed, reported);

    this.send(session.id, 'session', this.sessionInfo(session, expired, resumed));

    if (session.gameId) {
      const game = this.games.get(session.gameId);
      if (!game || !session.color) {
        session.gameId = null;
        session.color = null;
      } else {
        const wasGone = session.color === 'w' ? !game.whiteConnected : !game.blackConnected;
        game.setNickname(session.id, session.nickname, session.badge);
        game.setPresence(session.color, true, this.now());
        if (game.result && !game.endNotified) this.onGameEnded(game);
        else this.send(session.id, 'state', { game: game.view(session.id, this.now()), iceServers: this.iceFor(game.id) });
        const opponent = game.opponentId(session.id);
        if (opponent && wasGone) {
          this.send(opponent, 'opponent_reconnected', {});
          const iceServers = this.iceFor(game.id);
          this.send(session.id, 'voice_restart', { iceServers });
          this.send(opponent, 'voice_restart', { iceServers });
        }
      }
    } else if (session.wantsQueue) {
      this.removeFromQueue(session.id);
      session.enqueuedAt = this.now();
      this.poolFor(session).push(session.id);
      this.send(session.id, 'queued', {
        timeControl: session.prefs.timeControl,
        since: session.enqueuedAt,
        flexWaitMs: this.config.flexWaitMs,
        skill: session.skill,
      });
      this.tryMatch();
    } else if (session.inviteCode && this.invites.has(session.inviteCode)) {
      this.send(session.id, 'invite', { code: session.inviteCode });
    }

    const anon = session.anon;
    if (anon) this.daily?.visit(anon);
    const ref = normalizeCreatorCode(body.ref);
    if (ref && this.creators?.has(ref)) {
      session.ref = ref;
      if (anon) this.creators.visit(ref, anon);
    }
    this.broadcastStats(true);
    this.flush();
    return { session, replacedSocketId, expired, resumed };
  }

  disconnect(socketId: string) {
    const playerId = this.bySocket.get(socketId);
    if (!playerId) return;
    const session = this.sessions.get(playerId);
    if (!session || session.socketId !== socketId) return;
    this.clearMicTimer(playerId);
    this.bySocket.delete(socketId);
    session.socketId = null;
    session.connected = false;
    session.disconnectedAt = this.now();
    session.wantsQueue = session.enqueuedAt != null;
    this.removeFromQueue(session.id);

    if (session.gameId && session.color) {
      const game = this.games.get(session.gameId);
      if (game && !game.result) {
        game.setPresence(session.color, false, this.now());
        if (game.result) this.onGameEnded(game);
        else {
          const opponent = game.opponentId(session.id);
          if (opponent) {
            this.send(opponent, 'opponent_disconnected', {
              graceMs: this.config.graceMs,
              serverNow: this.now(),
            });
          }
          this.armGrace(session.id);
        }
      } else this.armGrace(session.id);
    } else this.armGrace(session.id);

    this.broadcastStats(true);
    this.flush();
  }

  queue(playerId: string, timeControl: TimeControlId, voice: VoiceMode, skillRaw?: unknown) {
    const session = this.sessions.get(playerId);
    if (!session) return;
    if (voice !== 'voice') {
      this.sendMicRequired(session.id);
      return;
    }
    session.micLive = true;
    const wantsSkill = skillRaw != null;
    const skill = wantsSkill ? parseSkill(skillRaw) : null;
    if (wantsSkill && !skill) {
      this.send(session.id, 'error', {
        code: 'bad_skill',
        key: 'error.badSkill',
        message: 'Use a rating from 100 to 3500, inside the min and max you want.',
      });
      this.flush();
      return;
    }
    if (skill && !hasPlus('skill', session.plus)) {
      this.send(session.id, 'error', { code: 'plus', key: 'plus.skill', message: 'Skill matching is part of YapChess+.' });
      this.flush();
      return;
    }
    if (session.gameId) {
      const game = this.games.get(session.gameId);
      if (game && !game.result) {
        this.send(session.id, 'error', { code: 'in_game', key: 'error.inGame', message: 'Finish or skip this game first.' });
        this.flush();
        return;
      }
      if (game) this.markLeft(game, session);
    }
    if (session.inviteCode) {
      this.invites.delete(session.inviteCode);
      session.inviteCode = null;
    }
    session.prefs = { timeControl, voice: 'voice' };
    session.skill = skill;
    if (skill) this.daily?.use('skill');
    this.removeFromQueue(session.id);
    session.enqueuedAt = this.now();
    session.wantsQueue = true;
    this.poolFor(session).push(session.id);
    this.send(session.id, 'queued', {
      timeControl,
      since: session.enqueuedAt,
      flexWaitMs: this.config.flexWaitMs,
      skill: session.skill,
    });
    this.tryMatch();
    this.broadcastStats(true);
    this.flush();
  }

  leaveQueue(playerId: string) {
    const session = this.sessions.get(playerId);
    if (!session) return;
    session.wantsQueue = false;
    this.removeFromQueue(session.id);
    this.send(session.id, 'queue_left', {});
    this.broadcastStats(true);
    this.flush();
  }

  createInvite(playerId: string, payload: unknown = {}) {
    const session = this.sessions.get(playerId);
    if (!session) return;
    if (!hasPlus('rooms', session.plus)) {
      this.send(session.id, 'error', { code: 'plus', key: 'plus.rooms', message: 'Private rooms are part of YapChess+.' });
      this.flush();
      return;
    }
    const body = asRecord(payload);
    if (body.micLive !== true) {
      this.sendMicRequired(session.id);
      return;
    }
    session.micLive = true;
    session.prefs.voice = 'voice';
    if (isTimeControl(body.timeControl)) session.prefs.timeControl = body.timeControl;
    if (session.gameId) {
      const game = this.games.get(session.gameId);
      if (game && !game.result) {
        this.send(session.id, 'error', { code: 'in_game', key: 'error.leaveInvite', message: 'Leave this game before inviting.' });
        this.flush();
        return;
      }
      if (game) this.markLeft(game, session);
    }
    this.removeFromQueue(session.id);
    session.wantsQueue = false;
    if (session.inviteCode) this.invites.delete(session.inviteCode);
    let code = this.makeCode();
    for (let attempt = 0; attempt < 5 && this.invites.has(code); attempt += 1) code = this.makeCode();
    session.inviteCode = code;
    this.invites.set(code, { hostId: session.id, createdAt: this.now() });
    this.daily?.use('rooms');
    this.send(session.id, 'invite', { code });
    this.flush();
  }

  cancelInvite(playerId: string) {
    const session = this.sessions.get(playerId);
    if (!session?.inviteCode) return;
    this.invites.delete(session.inviteCode);
    session.inviteCode = null;
    this.send(session.id, 'invite_cancelled', {});
    this.flush();
  }

  joinInvite(playerId: string, payload: unknown) {
    const session = this.sessions.get(playerId);
    if (!session) return;
    const body = asRecord(payload);
    if (body.micLive !== true) {
      this.sendMicRequired(session.id);
      return;
    }
    session.micLive = true;
    session.prefs = { ...session.prefs, voice: 'voice' };
    const code = typeof body.code === 'string' ? body.code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) : '';
    const invite = this.invites.get(code);
    if (!invite) {
      this.send(session.id, 'error', { code: 'invite_missing', key: 'error.inviteExpired', message: "That invite expired or doesn't exist." });
      this.flush();
      return;
    }
    if (invite.hostId === session.id) {
      this.send(session.id, 'error', {
        code: 'invite_self',
        key: 'error.inviteSelf',
        message: "Share this link with a friend — you're already in the room.",
      });
      this.flush();
      return;
    }
    const host = this.sessions.get(invite.hostId);
    if (!host) {
      this.invites.delete(code);
      this.send(session.id, 'error', { code: 'invite_missing', key: 'error.inviteGone', message: 'That invite is gone.' });
      this.flush();
      return;
    }
    if (!host.connected) {
      this.send(session.id, 'error', { code: 'invite_away', key: 'error.inviteAway', message: 'The host stepped away. Ask them for a fresh link.' });
      this.flush();
      return;
    }
    if (!host.micLive) {
      this.sendMicRequired(session.id);
      return;
    }
    if (!hasPlus('rooms', session.plus) || !hasPlus('rooms', host.plus)) {
      this.send(session.id, 'error', { code: 'plus', key: 'plus.rooms', message: 'Private rooms are part of YapChess+.' });
      this.flush();
      return;
    }
    if (this.roomBusy(host) || this.inActiveGame(session)) {
      this.send(session.id, 'error', {
        code: 'invite_busy',
        key: 'error.inviteBusy',
        message: "Someone's already in this room. Try again in a minute.",
      });
      this.flush();
      return;
    }
    this.removeFromQueue(host.id);
    this.removeFromQueue(session.id);
    host.wantsQueue = false;
    session.wantsQueue = false;
    if (session.inviteCode) {
      this.invites.delete(session.inviteCode);
      session.inviteCode = null;
    }
    this.daily?.use('rooms');
    this.createGame(host.id, session.id, host.prefs.timeControl, 'invite');
    this.flush();
  }

  move(playerId: string, payload: unknown): MoveAck {
    const body = asRecord(payload);
    const moveId = cleanMoveId(body.id);
    const game = this.gameOf(playerId);
    if (!game) return { ok: false, moveId, ply: 0, fen: '', reason: 'no_game' };
    const from = typeof body.from === 'string' ? body.from : '';
    const to = typeof body.to === 'string' ? body.to : '';
    const promotion = typeof body.promotion === 'string' ? body.promotion : undefined;
    const result = game.move(playerId, from, to, promotion, this.now(), moveId);
    if (!result.ok) {
      this.movesRejected += 1;
      this.log.debug('move_rejected', { playerId, reason: result.reason, from, to });
      const view = game.view(playerId, this.now());
      this.send(playerId, 'move_rejected', { reason: result.reason, moveId, ply: view.ply, fen: view.fen });
      this.send(playerId, 'state', { game: view });
      this.flush();
      return { ok: false, moveId, ply: view.ply, fen: view.fen, reason: result.reason };
    }
    if (!result.duplicate) {
      this.movesAccepted += 1;
      this.pushMoved(game, { ...result, moveId });
      if (game.result) this.onGameEnded(game);
    }
    this.flush();
    return { ok: true, moveId, ply: result.ply, fen: result.fen, duplicate: result.duplicate };
  }

  /** Compare the caller's ply and FEN to the game and send a full snapshot when they differ. */
  sync(playerId: string, payload: unknown) {
    const game = this.gameOf(playerId);
    if (!game) return;
    const body = asRecord(payload);
    const ply = typeof body.ply === 'number' && Number.isInteger(body.ply) ? body.ply : -1;
    const fen = typeof body.fen === 'string' ? body.fen : '';
    const view = game.view(playerId, this.now());
    if (game.result || ply !== view.ply || fen !== view.fen) {
      this.send(playerId, 'state', { game: view });
    } else {
      this.send(playerId, 'sync_ok', { ply: view.ply, fen: view.fen });
    }
    this.flush();
  }

  resign(playerId: string) {
    const game = this.gameOf(playerId);
    if (!game) return;
    const result = game.resign(playerId, this.now(), 'resignation');
    if (result.ok && !result.already) this.onGameEnded(game);
    this.flush();
  }

  next(playerId: string) {
    const session = this.sessions.get(playerId);
    if (!session) return;
    const retry = this.skipRetry(session, this.now());
    if (retry != null) {
      this.send(session.id, 'error', {
        code: 'slow_down',
        key: 'error.slow',
        message: 'Easy — give it a second before the next stranger.',
        retryAfterMs: retry,
      });
      this.flush();
      return;
    }
    if (!session.micLive) {
      this.sendMicRequired(session.id);
      return;
    }
    session.skipTimes.push(this.now());
    if (session.gameId) {
      const game = this.games.get(session.gameId);
      if (game && !game.result) {
        game.resign(session.id, this.now(), 'skip');
        this.skips += 1;
        this.onGameEnded(game);
      }
      const opponent = game?.opponentId(session.id);
      if (opponent) session.blocked.add(opponent);
      if (game) this.markLeft(game, session);
    }
    this.queue(session.id, session.prefs.timeControl, 'voice', session.skill);
  }

  offerDraw(playerId: string) {
    const game = this.gameOf(playerId);
    if (!game) return;
    const result = game.offerDraw(playerId, this.now());
    if (!result.ok) this.send(playerId, 'error', { code: result.reason, key: 'error.drawNow', message: "Can't offer a draw now." });
    else if (result.agreed) this.onGameEnded(game);
    else this.pushState(game);
    this.flush();
  }

  respondDraw(playerId: string, payload: unknown) {
    const game = this.gameOf(playerId);
    if (!game) return;
    const accept = Boolean(asRecord(payload).accept);
    const result = game.respondDraw(playerId, accept, this.now());
    if (!result.ok) this.send(playerId, 'error', { code: result.reason, key: 'error.noDraw', message: 'No draw offer to answer.' });
    else if (result.agreed) this.onGameEnded(game);
    else this.pushState(game);
    this.flush();
  }

  rematch(playerId: string) {
    const session = this.sessions.get(playerId);
    const game = session?.gameId ? this.games.get(session.gameId) : undefined;
    if (!session || !game?.result || game.rematchStarted) return;
    if (game.whiteLeft || game.blackLeft || !game.bothConnected()) {
      this.send(session.id, 'error', { code: 'opponent_left', key: 'error.left', message: 'They already left. Find a new stranger.' });
      this.flush();
      return;
    }
    if (session.color === 'w') game.rematchWhite = true;
    if (session.color === 'b') game.rematchBlack = true;
    if (game.rematchWhite && game.rematchBlack) {
      const previousWhite = game.whiteId;
      const previousBlack = game.blackId;
      const tc = game.timeControl;
      const mode = game.mode;
      const whiteSession = this.sessions.get(previousWhite);
      const blackSession = this.sessions.get(previousBlack);
      if (!whiteSession?.micLive || !blackSession?.micLive) {
        this.sendMicRequired(session.id);
        return;
      }
      game.rematchStarted = true;
      this.markLeft(game, whiteSession);
      this.markLeft(game, blackSession);
      // Swap colors: the player who had black moves first this time.
      this.createGame(previousBlack, previousWhite, tc, mode, previousBlack, false);
    } else this.pushState(game);
    this.flush();
  }

  block(playerId: string) {
    const session = this.sessions.get(playerId);
    const game = this.gameOf(playerId);
    const opponent = game?.opponentId(playerId);
    if (session && opponent) session.blocked.add(opponent);
    this.send(playerId, 'blocked', { ok: true });
    this.flush();
  }

  report(playerId: string, payload: unknown) {
    const session = this.sessions.get(playerId);
    if (!session) return;
    const noteRaw = asRecord(payload).note;
    const note = typeof noteRaw === 'string' ? noteRaw.slice(0, 280) : '';
    const game = this.gameOf(playerId);
    const opponent = game?.opponentId(playerId) ?? null;
    if (opponent) session.blocked.add(opponent);
    this.reports += 1;
    this.log.info('report', { reporter: session.id, reported: opponent, gameId: game?.id ?? null, note });
    this.send(playerId, 'report_ack', {});
    this.flush();
  }

  reaction(playerId: string, payload: unknown) {
    const session = this.sessions.get(playerId);
    const game = this.gameOf(playerId);
    if (!session || !game) return;
    const emoji = asRecord(payload).emoji;
    if (!isEmoji(emoji)) return;
    const now = this.now();
    if (now - session.lastReactionAt < 400) return;
    session.lastReactionAt = now;
    for (const id of [game.whiteId, game.blackId]) {
      this.send(id, 'reaction', { emoji, yours: id === session.id });
    }
    this.flush();
  }

  setNickname(playerId: string, payload: unknown) {
    const session = this.sessions.get(playerId);
    if (!session) return;
    const body = asRecord(payload);
    const raw = body.nickname ?? payload;
    session.nickname = sanitizeNickname(raw, session.nickname);
    if (hasPlus('flair', session.plus) && 'badge' in body) session.badge = sanitizeBadge(body.badge, session.badge);
    else if ('badge' in body) session.badge = '';
    const game = this.gameOf(playerId);
    if (game) {
      game.setNickname(session.id, session.nickname, session.badge);
      this.pushState(game);
    }
    this.send(session.id, 'nick', { nickname: session.nickname });
    this.flush();
  }

  setMuted(playerId: string, payload: unknown) {
    const session = this.sessions.get(playerId);
    if (!session) return;
    const body = asRecord(payload);
    if (typeof body.micLive === 'boolean') this.applyMic(session, body.micLive);
    session.prefs.voice = 'voice';
    const game = this.gameOf(playerId);
    if (body.micLive !== false && game && !game.result && typeof body.muted === 'boolean') {
      if (session.id === game.whiteId) game.whiteVoice = 'voice';
      else if (session.id === game.blackId) game.blackVoice = 'voice';
      const opponent = game.opponentId(session.id);
      if (opponent) this.send(opponent, 'peer_voice', { muted: body.muted, mode: 'voice' });
    }
    this.flush();
  }

  refuseMic(playerId: string) {
    this.sendMicRequired(playerId);
  }

  /** The client says whether a live microphone track exists right now. */
  reportMic(playerId: string, live: boolean) {
    const session = this.sessions.get(playerId);
    if (!session) return;
    this.applyMic(session, live);
    this.flush();
  }

  signal(playerId: string, payload: unknown) {
    if (!isSignal(payload)) return;
    if (JSON.stringify(payload).length > 100_000) return;
    const game = this.gameOf(playerId);
    if (!game) return;
    const opponent = game.opponentId(playerId);
    if (!opponent) return;
    this.send(opponent, 'signal', payload);
    this.flush();
  }

  setClips(playerId: string, payload: unknown) {
    const session = this.sessions.get(playerId);
    if (!session) return;
    if (!session.plus && session.clipsUsed >= FREE_CLIPS) {
      this.send(session.id, 'error', { code: 'clips', key: 'plus.clips', message: 'Get YapChess+ for unlimited clips.' });
      this.flush();
      return;
    }
    const on = asRecord(payload).on === true;
    session.clipsOn = on;
    const game = this.gameOf(playerId);
    if (!game) return;
    game.setClips(playerId, on);
    this.pushState(game);
    this.flush();
  }

  /** A free device just saved a clip. Plus does not spend the free count. */
  recordClip(playerId: string): { ok: boolean; freeClipsLeft: number | null } {
    const session = this.sessions.get(playerId);
    if (!session) return { ok: false, freeClipsLeft: 0 };
    if (session.plus) return { ok: true, freeClipsLeft: null };
    if (session.clipsUsed >= FREE_CLIPS) return { ok: false, freeClipsLeft: 0 };
    const next = session.anon ? this.clips.increment(session.anon) : session.clipsUsed + 1;
    this.applyClipCount(session.anon, next, session);
    const left = Math.max(0, FREE_CLIPS - next);
    return { ok: true, freeClipsLeft: left };
  }

  private applyClipCount(anon: string, used: number, only: Session) {
    for (const session of this.sessions.values()) {
      if (anon ? session.anon !== anon : session !== only) continue;
      session.clipsUsed = Math.max(session.clipsUsed, used);
      this.send(session.id, 'clips_left', { freeClipsLeft: freeClipsLeft(session.clipsUsed, session.plus) });
    }
    this.flush();
  }

  featureUsed(playerId: string, payload: unknown) {
    const session = this.sessions.get(playerId);
    if (!session) return;
    const name = asRecord(payload).feature;
    if (typeof name !== 'string' || !(FEATURES as readonly string[]).includes(name)) return;
    const feature = name as FeatureName;
    if (feature !== 'clips' && !hasPlus(feature, session.plus)) return;
    if (session.featuresUsed.has(feature)) return;
    session.featuresUsed.add(feature);
    this.daily?.use(feature);
  }

  grantPlus(playerId: string) {
    const session = this.sessions.get(playerId);
    if (session) session.plus = true;
  }

  setPlus(playerId: string, plus: boolean) {
    const session = this.sessions.get(playerId);
    if (!session || session.plus === plus) return;
    session.plus = plus;
    if (!plus) {
      session.badge = '';
      if (session.skill && session.enqueuedAt != null) {
        session.skill = null;
        this.removeFromQueue(session.id);
        session.wantsQueue = false;
        session.enqueuedAt = null;
        this.send(session.id, 'queue_left', {});
      }
      const game = this.gameOf(playerId);
      if (game) {
        game.setNickname(session.id, session.nickname, '');
        this.pushState(game);
      }
    }
    this.send(session.id, 'plus', { entitled: plus });
    this.flush();
  }

  playerIdsForEntitlement(entitlementId: string): string[] {
    const ids: string[] = [];
    for (const session of this.sessions.values()) {
      if (session.entitlementId === entitlementId) ids.push(session.id);
    }
    return ids;
  }

  testSetFen(playerId: string, fen: string) {
    if (!this.config.testHooks) return;
    const game = this.gameOf(playerId);
    if (!game) return;
    if (!game.setFen(fen, this.now())) {
      this.send(playerId, 'error', { code: 'bad_fen', key: 'error.badFen', message: 'Invalid FEN' });
      this.flush();
      return;
    }
    this.pushState(game);
    if (game.result) this.onGameEnded(game);
    this.flush();
  }

  private makeSession(nickname: unknown): Session {
    const session: Session = {
      id: crypto.randomUUID(),
      token: crypto.randomBytes(24).toString('base64url'),
      socketId: null,
      nickname: sanitizeNickname(nickname, randomNickname()),
      badge: '',
      featuresUsed: new Set(),
      connected: false,
      blocked: new Set(),
      skipTimes: [],
      lastReactionAt: 0,
      prefs: { timeControl: '5', voice: 'voice' },
      skill: null,
      clipsOn: false,
      plus: false,
      entitlementId: null,
      anon: '',
      clipsUsed: 0,
      ref: null,
      gameId: null,
      color: null,
      inviteCode: null,
      enqueuedAt: null,
      disconnectedAt: null,
      wantsQueue: false,
      micLive: false,
    };
    this.sessions.set(session.id, session);
    return session;
  }

  private sessionInfo(session: Session, expired: boolean, resumed: boolean): SessionInfo {
    return {
      playerId: session.id,
      token: session.token,
      nickname: session.nickname,
      iceServers: this.iceServers(),
      testHooks: this.config.testHooks,
      expired,
      resumed,
      plus: session.plus,
      freeClipsLeft: freeClipsLeft(session.clipsUsed, session.plus),
      flexWaitMs: this.config.flexWaitMs,
      graceMs: this.config.graceMs,
      stats: this.stats(),
    };
  }

  private gameOf(playerId: string): GameRoom | null {
    const session = this.sessions.get(playerId);
    if (!session?.gameId) return null;
    return this.games.get(session.gameId) ?? null;
  }

  private inActiveGame(session: Session): boolean {
    if (!session.gameId) return false;
    const game = this.games.get(session.gameId);
    return Boolean(game && !game.result);
  }

  private tryMatch() {
    if (this.matching) {
      this.matchAgain = true;
      return;
    }
    this.matching = true;
    try {
      do {
        this.matchAgain = false;
        for (const tc of TIME_IDS) {
          this.compact(tc);
          this.matchStrict(tc);
          this.matchSkill(tc);
        }
        this.matchFlexible();
      } while (this.matchAgain);
    } finally {
      this.matching = false;
    }
  }

  private matchStrict(tc: TimeControlId) {
    const queue = this.queues[tc];
    let matched = true;
    while (matched) {
      matched = false;
      for (let i = 0; i < queue.length && !matched; i += 1) {
        const a = queue[i];
        if (!a || !this.canQueue(a)) continue;
        for (let j = i + 1; j < queue.length; j += 1) {
          const b = queue[j];
          if (!b || !this.canQueue(b) || this.isBlocked(a, b)) continue;
          this.removeFromQueue(a);
          this.removeFromQueue(b);
          this.createGame(a, b, tc, 'random');
          matched = true;
          break;
        }
      }
    }
  }

  private matchFlexible() {
    const now = this.now();
    const waiting: { id: string; tc: TimeControlId; at: number }[] = [];
    for (const tc of TIME_IDS) {
      for (const id of this.queues[tc]) {
        const session = this.sessions.get(id);
        if (!session || !this.canQueue(id)) continue;
        waiting.push({ id, tc, at: session.enqueuedAt ?? now });
      }
    }
    waiting.sort((a, b) => a.at - b.at);
    const used = new Set<string>();
    for (const seeker of waiting) {
      if (used.has(seeker.id)) continue;
      if (now - seeker.at < this.config.flexWaitMs) continue;
      let partner: (typeof waiting)[number] | null = null;
      for (const candidate of waiting) {
        if (candidate.id === seeker.id || used.has(candidate.id)) continue;
        if (candidate.tc === seeker.tc) continue;
        if (this.isBlocked(seeker.id, candidate.id)) continue;
        partner = candidate;
        break;
      }
      if (!partner) continue;
      used.add(seeker.id);
      used.add(partner.id);
      this.removeFromQueue(seeker.id);
      this.removeFromQueue(partner.id);
      this.createGame(seeker.id, partner.id, shorterTime(seeker.tc, partner.tc), 'random');
    }
  }

  private makeCode(): string {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = crypto.randomBytes(6);
    let code = '';
    for (let index = 0; index < 6; index += 1) {
      code += alphabet[bytes[index]! % alphabet.length] ?? 'A';
    }
    return code;
  }

  private canQueue(id: string): boolean {
    const session = this.sessions.get(id);
    if (!session || !session.connected || !session.micLive || session.enqueuedAt == null) return false;
    if (session.gameId) {
      const game = this.games.get(session.gameId);
      if (game && !game.result) return false;
    }
    return true;
  }

  private compact(tc: TimeControlId) {
    for (const queue of [this.queues[tc], this.skillQueues[tc]]) {
      for (let i = queue.length - 1; i >= 0; i -= 1) {
        const id = queue[i];
        if (!id || this.canQueue(id)) continue;
        queue.splice(i, 1);
        const session = this.sessions.get(id);
        const listed = TIME_IDS.some(
          (key) => this.queues[key].includes(id) || this.skillQueues[key].includes(id),
        );
        if (session && !listed) session.enqueuedAt = null;
      }
    }
  }

  private isBlocked(a: string, b: string): boolean {
    const left = this.sessions.get(a);
    const right = this.sessions.get(b);
    if (!left || !right) return true;
    return left.blocked.has(b) || right.blocked.has(a);
  }

  private createGame(
    aId: string,
    bId: string,
    tc: TimeControlId,
    mode: 'random' | 'invite',
    fixedWhiteId?: string,
    freshVoice = true,
  ) {
    if (aId === bId) return;
    const a = this.sessions.get(aId);
    const b = this.sessions.get(bId);
    if (!a || !b) return;
    this.detachFinished(a);
    this.detachFinished(b);
    if (a.gameId || b.gameId) {
      this.log.error('refused double seat', { a: a.gameId, b: b.gameId });
      return;
    }
    const aWhite = fixedWhiteId ? fixedWhiteId === a.id : this.random() < 0.5;
    const white = aWhite ? a : b;
    const black = aWhite ? b : a;
    const game = new GameRoom({
      id: crypto.randomUUID(),
      mode,
      timeControl: tc,
      initialMs: timeControlMs(tc),
      now: this.now(),
      white: { id: white.id, nickname: white.nickname, voice: white.prefs.voice, badge: white.badge },
      black: { id: black.id, nickname: black.nickname, voice: black.prefs.voice, badge: black.badge },
    });
    if (mode === 'invite') game.roomCode = a.inviteCode ?? b.inviteCode;
    if (white.clipsOn) game.setClips(white.id, true);
    if (black.clipsOn) game.setClips(black.id, true);
    this.games.set(game.id, game);
    this.bind(white, game, 'w');
    this.bind(black, game, 'b');
    this.matches += 1;
    this.daily?.gameStarted();
    for (const ref of new Set([white.ref, black.ref])) {
      if (ref) this.creators?.game(ref);
    }
    this.log.info('matched', { gameId: game.id, timeControl: tc, mode, white: white.id, black: black.id });
    this.relays.set(game.id, {
      username: null,
      ice: this.turn.mode === 'metered' ? publicIceServers(this.config) : staticIceServers(this.config),
      closed: false,
    });
    if (this.turn.mode === 'metered') {
      void this.openRelay(game, freshVoice);
      return;
    }
    this.publishMatch(game, freshVoice);
  }

  private async openRelay(game: GameRoom, freshVoice: boolean) {
    let username: string | null = null;
    let ice = staticIceServers(this.config);
    try {
      const issued = await this.turn.issue(game.id);
      if (issued.ok) {
        username = issued.username;
        ice = meteredIceServers(this.config, issued.username, issued.password);
      } else {
        this.log.warn('turn_fallback', { gameId: game.id, reason: issued.reason, status: issued.status });
      }
    } catch {
      this.log.warn('turn_fallback', { gameId: game.id, reason: 'network' });
    }
    const slot = this.relays.get(game.id);
    if (!slot || slot.closed) {
      if (username) this.turn.revoke(username);
    } else {
      slot.username = username;
      slot.ice = ice;
    }
    this.publishMatch(game, freshVoice);
  }

  private publishMatch(game: GameRoom, freshVoice: boolean) {
    const iceServers = this.iceFor(game.id);
    const now = this.now();
    this.send(game.whiteId, 'matched', { game: game.view(game.whiteId, now), freshVoice, iceServers });
    this.send(game.blackId, 'matched', { game: game.view(game.blackId, now), freshVoice, iceServers });
    this.broadcastStats(true);
    this.flush();
  }

  private iceFor(gameId: string): IceServer[] {
    return this.relays.get(gameId)?.ice ?? publicIceServers(this.config);
  }

  private closeRelay(gameId: string) {
    const slot = this.relays.get(gameId);
    if (!slot || slot.closed) return;
    slot.closed = true;
    if (slot.username) this.turn.revoke(slot.username);
  }

  private bind(session: Session, game: GameRoom, color: Color) {
    session.gameId = game.id;
    session.color = color;
    session.enqueuedAt = null;
    session.wantsQueue = false;
  }

  private detachFinished(session: Session) {
    if (!session.gameId) return;
    const game = this.games.get(session.gameId);
    if (!game) {
      session.gameId = null;
      session.color = null;
      return;
    }
    if (!game.result) return;
    this.markLeft(game, session);
  }

  private markLeft(game: GameRoom, session: Session) {
    if (game.whiteId === session.id) game.whiteLeft = true;
    if (game.blackId === session.id) game.blackLeft = true;
    if (session.gameId === game.id) {
      session.gameId = null;
      session.color = null;
    }
    if (game.whiteLeft && game.blackLeft) {
      this.games.delete(game.id);
      this.relays.delete(game.id);
    }
  }

  private poolFor(session: Session): string[] {
    return session.skill ? this.skillQueues[session.prefs.timeControl] : this.queues[session.prefs.timeControl];
  }

  private roomBusy(host: Session): boolean {
    if (!host.gameId) return false;
    const game = this.games.get(host.gameId);
    if (!game) return false;
    if (!game.result) return true;
    const opponentId = game.opponentId(host.id);
    const opponent = opponentId ? this.sessions.get(opponentId) : undefined;
    const opponentLeft = host.id === game.whiteId ? game.blackLeft : game.whiteLeft;
    return Boolean(opponent?.connected && !opponentLeft);
  }

  private matchSkill(tc: TimeControlId) {
    const queue = this.skillQueues[tc];
    let matched = true;
    while (matched) {
      matched = false;
      for (let i = 0; i < queue.length && !matched; i += 1) {
        const a = queue[i];
        const left = a ? this.sessions.get(a) : undefined;
        if (!a || !left?.skill || !this.canQueue(a)) continue;
        for (let j = i + 1; j < queue.length; j += 1) {
          const b = queue[j];
          const right = b ? this.sessions.get(b) : undefined;
          if (!b || !right?.skill || !this.canQueue(b)) continue;
          if (this.isBlocked(a, b) || !skillCompatible(left.skill, right.skill)) continue;
          this.removeFromQueue(a);
          this.removeFromQueue(b);
          this.createGame(a, b, tc, 'random');
          matched = true;
          break;
        }
      }
    }
  }

  private removeFromQueue(id: string) {
    for (const tc of TIME_IDS) {
      for (const queue of [this.queues[tc], this.skillQueues[tc]]) {
        const index = queue.indexOf(id);
        if (index >= 0) queue.splice(index, 1);
      }
    }
    const session = this.sessions.get(id);
    if (session) session.enqueuedAt = null;
  }

  private onTick() {
    const now = this.now();
    for (const game of this.games.values()) {
      if (game.result || !game.clockRunning) continue;
      const ended = game.tick(now);
      if (ended) this.onGameEnded(game);
      else if (now - game.lastClockBroadcast >= 1000) {
        game.lastClockBroadcast = now;
        for (const id of [game.whiteId, game.blackId]) {
          if (!this.sessions.get(id)?.connected) continue;
          const view = game.view(id, now);
          this.send(id, 'clock', {
            whiteMs: view.whiteMs,
            blackMs: view.blackMs,
            serverNow: now,
            clockRunning: view.clockRunning,
            turn: view.turn,
            ply: view.ply,
            fen: view.fen,
          });
        }
      }
    }
  }

  private onGameEnded(game: GameRoom) {
    if (game.endNotified) return;
    game.endNotified = true;
    this.clearMicTimer(game.whiteId);
    this.clearMicTimer(game.blackId);
    if (game.result && game.result.reason !== 'abandoned') {
      this.daily?.gameFinished(Math.max(0, this.now() - game.createdAt));
    }
    this.closeRelay(game.id);
    this.log.info('game_over', { gameId: game.id, result: game.result });
    const now = this.now();
    for (const id of [game.whiteId, game.blackId]) {
      if (!this.sessions.get(id)?.connected) continue;
      this.send(id, 'game_over', { game: game.view(id, now) });
    }
    this.broadcastStats(true);
  }

  private pushState(game: GameRoom) {
    const now = this.now();
    for (const id of [game.whiteId, game.blackId]) {
      if (this.sessions.get(id)?.connected) {
        this.send(id, 'state', { game: game.view(id, now), iceServers: this.iceFor(game.id) });
      }
    }
  }

  private pushMoved(
    game: GameRoom,
    result: { san: string; flags: string; color: Color; moveId: string },
  ) {
    const now = this.now();
    for (const id of [game.whiteId, game.blackId]) {
      if (!this.sessions.get(id)?.connected) continue;
      const view = game.view(id, now);
      this.send(id, 'moved', {
        game: view,
        san: result.san,
        flags: result.flags,
        color: result.color,
        from: game.lastMove?.from,
        to: game.lastMove?.to,
        ply: view.ply,
        fen: view.fen,
        moveId: result.moveId,
      });
    }
  }

  private armGrace(playerId: string) {
    this.clearGrace(playerId);
    const grace = this.schedule.after(this.config.graceMs, () => {
      this.graceExpired(playerId);
      this.flush();
    });
    this.graceTimers.set(playerId, grace);
    this.schedule.after(this.config.graceMs + this.config.idleMs, () => {
      this.dropIfIdle(playerId);
      this.flush();
    });
  }

  private sendMicRequired(playerId: string) {
    this.send(playerId, 'error', {
      code: 'mic_required',
      key: 'error.micRequired',
      message: 'Turn on your mic to play.',
    });
    this.flush();
  }

  private applyMic(session: Session, live: boolean) {
    session.micLive = live;
    if (live) {
      this.clearMicTimer(session.id);
      return;
    }
    const wasQueued = session.wantsQueue || session.enqueuedAt != null;
    this.removeFromQueue(session.id);
    session.wantsQueue = false;
    session.enqueuedAt = null;
    if (wasQueued) this.send(session.id, 'queue_left', {});
    if (session.inviteCode) {
      this.invites.delete(session.inviteCode);
      session.inviteCode = null;
      this.send(session.id, 'invite_cancelled', {});
    }
    const game = this.gameOf(session.id);
    if (!game || game.result) return;
    const opponent = game.opponentId(session.id);
    if (opponent) this.send(opponent, 'peer_voice', { muted: true, mode: 'voice' });
    if (this.micTimers.has(session.id)) return;
    const handle = this.schedule.after(MIC_RESTORE_MS, () => {
      this.micTimers.delete(session.id);
      const current = this.sessions.get(session.id);
      if (!current || current.micLive) return;
      const active = this.gameOf(session.id);
      if (!active || active.result) return;
      active.abandon();
      this.onGameEnded(active);
      this.flush();
    });
    this.micTimers.set(session.id, handle);
  }

  private clearMicTimer(playerId: string) {
    this.micTimers.get(playerId)?.cancel();
    this.micTimers.delete(playerId);
  }

  private clearGrace(playerId: string) {
    this.graceTimers.get(playerId)?.cancel();
    this.graceTimers.delete(playerId);
  }

  private graceExpired(playerId: string) {
    this.graceTimers.delete(playerId);
    const session = this.sessions.get(playerId);
    if (!session || session.connected) return;
    session.wantsQueue = false;
    const active = session.gameId ? this.games.get(session.gameId) : undefined;
    if (session.inviteCode && !(active && !active.result)) {
      this.invites.delete(session.inviteCode);
      session.inviteCode = null;
    }
    if (!session.gameId) return;
    const game = this.games.get(session.gameId);
    if (!game) {
      session.gameId = null;
      session.color = null;
      return;
    }
    if (!game.result) {
      const opponentId = game.opponentId(session.id);
      const opponent = opponentId ? this.sessions.get(opponentId) : undefined;
      if (opponent?.connected && opponentId) {
        const winner = game.colorOf(opponentId);
        if (winner) game.winByDisconnect(winner);
        this.onGameEnded(game);
      } else {
        game.abandon();
        this.onGameEnded(game);
      }
    }
  }

  private dropIfIdle(playerId: string) {
    const session = this.sessions.get(playerId);
    if (!session || session.connected) return;
    if (session.gameId) {
      const game = this.games.get(session.gameId);
      if (game && !game.result) return;
      if (game) this.markLeft(game, session);
    }
    if (session.inviteCode) this.invites.delete(session.inviteCode);
    this.removeFromQueue(session.id);
    if (session.socketId) this.bySocket.delete(session.socketId);
    this.sessions.delete(session.id);
  }

  private skipRetry(session: Session, now: number): number | null {
    session.skipTimes = session.skipTimes.filter((stamp) => now - stamp < this.config.skipWindowMs);
    if (session.skipTimes.length < this.config.skipLimit) return null;
    const oldest = session.skipTimes[0] ?? now;
    return Math.max(0, this.config.skipWindowMs - (now - oldest));
  }

  private broadcastStats(force: boolean) {
    const now = this.now();
    if (!force && now - this.lastStats < 2000) return;
    this.lastStats = now;
    const stats = this.stats();
    for (const session of this.sessions.values()) {
      if (session.connected) this.send(session.id, 'stats', stats);
    }
  }

  private send(id: string, event: string, payload: unknown) {
    this.pending.push({ id, event, payload });
  }

  private flush() {
    if (this.flushing) return;
    this.flushing = true;
    try {
      while (this.pending.length > 0) {
        const batch = this.pending.splice(0);
        for (const message of batch) this.emit(message.id, message.event, message.payload);
      }
    } finally {
      this.flushing = false;
    }
  }
}

function cleanAnon(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().slice(0, 80);
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(trimmed)) return '';
  return trimmed;
}

function clampReported(value: unknown): number {
  return clampClipUsed(value);
}

function cleanMoveId(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(trimmed)) return '';
  return trimmed;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object') return value as Record<string, unknown>;
  return {};
}

function isSignal(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const body = value as Record<string, unknown>;
  if (body.description != null && typeof body.description !== 'object') return false;
  if (body.candidate != null && typeof body.candidate !== 'object') return false;
  return body.description != null || body.candidate != null;
}

export function parseTimeControl(value: unknown): TimeControlId | null {
  return isTimeControl(value) ? value : null;
}

export type { GameView };
