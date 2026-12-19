import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { Badge } from '../shared/flair';
import { randomNickname } from '../shared/names';
import { FREE_CLIPS } from '../shared/clips';
import { hasMessageKey, t, type MessageKey } from '../shared/i18n';
import { PLUS_PRICE_LABEL, type PlusStatus, type PlusStyle } from '../shared/plus';
import { parseSkill, type SkillSeek } from '../shared/skill';
import { soundFor } from '../shared/sounds';
import { nextStreak } from '../shared/streak';
import { timeControlBlurb } from '../shared/time';
import type { GameView, IceServer, LobbyStats, MoveAck, SessionInfo, TimeControlId, VoiceMode } from '../shared/types';
import { classifyClock, MOVE_ACK_MS, MOVE_ATTEMPTS, shouldAdopt, SYNC_HEARTBEAT_MS } from './move-sync';
import { friendlyMicError, micAvailable, unlockAudio, useSpeaking } from './audio';
import { chooseIce, shouldRestartVoice } from './ice';
import { loadBoardTheme, saveBoardTheme, type BoardThemeId } from './board-theme';
import { loadPieceSet, savePieceSet, type PieceSetId } from './pieces';
import { isPromotion, playMove, type Promotion } from './chess-ui';
import { appendPremove, settlePremoveQueue, type PremoveQueue } from '../shared/premove';
import { FriendsDrawer, type FriendRow } from './Friends';
import { GameScreen } from './GameScreen';
import { useT } from './i18n';
import { MicUiProvider } from './MicBanner';
import { loadRecent, opponentKey, previousMeetings, recordRecent, type RecentGame } from './history';
import { bannerKind, micIsLive, opponentMicOff, voiceForMatch, type MicKind } from './mic';
import './global';
import { InviteScreen, Lobby, QueueScreen } from './Lobby';
import { loadClipUsed, saveClipUsed } from './clips';
import { captureCreatorRef, loadCreatorRef } from './creator';
import { copyText, downloadShareCard, siteHost } from './share';
import { playSound, setSoundEnabled } from './sfx';
import {
  anonId,
  hasAck,
  hasCountedVisit,
  loadBadge,
  joinCodeFromLocation,
  loadIdentity,
  loadLocalProfile,
  loadPrefs,
  loadSkill,
  loadSound,
  loadStreak,
  loadWins,
  countWinOnce,
  loadFounderKey,
  clearFounderKey,
  captureFounderLink,
  loadClipMark,
  saveClipMark,
  loadPlusStyle,
  savePlusStyle,
  plusNudgeDue,
  markPlusNudge,
  patchNickname,
  saveAck,
  saveCountedVisit,
  saveFriendCode,
  saveBadge,
  saveIdentity,
  saveIntro,
  savePrefs,
  saveSkill,
  saveSound,
  saveStreak,
} from './storage';
import { VoiceSession, type SignalMessage, type VoicePhase } from './voice';
import { SpectatorFeeds } from './spectator-feeds';
import { SpectatorVoice, type Seat } from './spectator-voice';
import { SpectateScreen, type LiveGame, type SpectateGame } from './Spectate';

const PlusOffer = lazy(() => import('./PlusOffer').then((mod) => ({ default: mod.PlusOffer })));

type Phase = 'boot' | 'lobby' | 'queue' | 'invite' | 'game' | 'spectate';
type Action = { type: 'queue' } | { type: 'invite' } | { type: 'join'; code: string };
type Premove = { from: string; to: string; promotion?: string };
type Optimistic = { fen: string; from: string; to: string };
type MoveRequest = { id: string; from: string; to: string; promotion?: string };
type Floater = { id: string; emoji: string; yours: boolean };

const EMPTY_STATS: LobbyStats = { playersOnline: 0, gamesInProgress: 0, queue: 0 };
const EMPTY_PLUS: PlusStatus = {
  entitled: false,
  checkout: false,
  priceLabel: PLUS_PRICE_LABEL,
  restoreCode: null,
  cancelAtPeriodEnd: false,
  currentPeriodEnd: null,
};

export function App() {
  const tr = useT();
  useState(() => {
    captureCreatorRef();
    return 0;
  });
  const initialPrefs = useRef(loadPrefs()).current;
  const [phase, setPhase] = useState<Phase>('boot');
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const [showAge, setShowAge] = useState(() => !hasAck());
  const [showIntro] = useState(false);
  const [recent, setRecent] = useState<RecentGame[]>(() => loadRecent());
  const recentRef = useRef(recent);
  recentRef.current = recent;
  const [meetNote, setMeetNote] = useState<string | null>(null);
  const oppProfileRef = useRef<string | null>(null);
  const notedGameRef = useRef<string | null>(null);
  const [stats, setStats] = useState<LobbyStats>(EMPTY_STATS);
  const [nickname, setNickname] = useState('');
  const [streak, setStreak] = useState(() => loadStreak());
  const [wins, setWins] = useState(() => loadWins());
  const winsRef = useRef(wins);
  const [winResult, setWinResult] = useState<{ gameId: string; wins: number; before: number; won: boolean } | null>(null);
  const [founder, setFounder] = useState(false);
  const founderRef = useRef(false);
  const [clipMark, setClipMark] = useState(() => loadClipMark());
  const [plusStyle, setPlusStyle] = useState<PlusStyle>(() => loadPlusStyle());
  const plusStyleRef = useRef(plusStyle);
  plusStyleRef.current = plusStyle;
  const clipMarkRef = useRef(clipMark);
  clipMarkRef.current = clipMark;
  const [timeControl, setTimeControl] = useState<TimeControlId>(initialPrefs.timeControl);
  const [voiceMode, setVoiceMode] = useState<VoiceMode>(initialPrefs.voice);
  const [soundOn, setSoundOn] = useState(() => loadSound());
  const [boardTheme, setBoardTheme] = useState<BoardThemeId>(() => loadBoardTheme());
  const [pieceSet, setPieceSet] = useState<PieceSetId>(() => loadPieceSet());
  const [badge, setBadge] = useState<Badge>(() => loadBadge());
  const [skill, setSkill] = useState(() => loadSkill());
  const [skillWait, setSkillWait] = useState<SkillSeek | null>(null);
  const [game, setGame] = useState<GameView | null>(null);
  const [optimistic, setOptimistic] = useState<Optimistic | null>(null);
  const [premove, setPremove] = useState<PremoveQueue>([]);
  const [pendingPromo, setPendingPromo] = useState<(Premove & { premove: boolean }) | null>(null);
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [waitKind, setWaitKind] = useState<'queue' | 'join'>('queue');
  const [flexMs, setFlexMs] = useState(8_000);
  const [toast, setToast] = useState<string | null>(null);
  const [graceUntil, setGraceUntil] = useState<number | null>(null);
  const [linkDown, setLinkDown] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [muted, setMuted] = useState(false);
  const [opponentMuted, setOpponentMuted] = useState(false);
  const [voicePhase, setVoicePhase] = useState<VoicePhase>('connecting');
  const [needsTap, setNeedsTap] = useState(false);
  const [remoteBump, setRemoteBump] = useState(0);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [reactions, setReactions] = useState<Floater[]>([]);
  const [copied, setCopied] = useState(false);
  const [sessionReady, setSessionReady] = useState(false);
  const [plus, setPlus] = useState<PlusStatus>(EMPTY_PLUS);
  const [upgrade, setUpgrade] = useState<MessageKey | null>(null);
  const [micBlock, setMicBlock] = useState<MicKind | null>(null);
  const [freeClipsLeft, setFreeClipsLeft] = useState<number | null>(() => Math.max(0, FREE_CLIPS - loadClipUsed(anonId())));
  const localProfile = useRef(loadLocalProfile());
  const [friendCode, setFriendCode] = useState(localProfile.current.friendCode);
  const [friendsOpen, setFriendsOpen] = useState(false);
  const [friendRows, setFriendRows] = useState<FriendRow[]>([]);
  const [incoming, setIncoming] = useState<FriendRow[]>([]);
  const [opponentProfile, setOpponentProfile] = useState<string | null>(null);
  const [friendsWithOpponent, setFriendsWithOpponent] = useState(false);
  const [totals, setTotals] = useState({ totalPlayers: 0, totalGames: 0 });
  const [friendAsk, setFriendAsk] = useState<
    { kind: 'request'; fromId: string; name: string } | { kind: 'challenge'; challengeId: string; name: string } | null
  >(null);

  const socketRef = useRef<Socket | null>(null);
  const sessionRef = useRef<SessionInfo | null>(null);
  const gameRef = useRef<GameView | null>(null);
  const voiceRef = useRef<VoiceSession | null>(null);
  const feedsRef = useRef<SpectatorFeeds | null>(null);
  const feedsGameRef = useRef<string | null>(null);
  const pendingSpecsRef = useRef<{ spectatorId: string; iceServers?: IceServer[] }[]>([]);
  const specVoiceRef = useRef<SpectatorVoice | null>(null);
  const spectatingRef = useRef<string | null>(null);
  const [liveGames, setLiveGames] = useState<LiveGame[]>([]);
  const [spectators, setSpectators] = useState(0);
  const [spectateGame, setSpectateGame] = useState<SpectateGame | null>(null);
  const [specStreams, setSpecStreams] = useState<Record<Seat, MediaStream> | null>(null);
  const [specBump, setSpecBump] = useState(0);
  const homeRef = useRef(false);
  const signalQueueRef = useRef<SignalMessage[]>([]);
  const premoveRef = useRef<PremoveQueue>([]);
  const pendingMoveRef = useRef<MoveRequest | null>(null);
  const overrideRef = useRef<string | null>(null);
  const requestSyncRef = useRef<() => void>(() => {});
  const emitMoveRef = useRef<(payload: MoveRequest, tries?: number) => void>(() => {});
  const releasePremoveRef = useRef<(game: GameView) => void>(() => {});
  const prefsRef = useRef({ timeControl: initialPrefs.timeControl, voice: initialPrefs.voice });
  const skillRef = useRef(skill);
  const plusRef = useRef(plus);
  const upgradeOpenRef = useRef(false);
  upgradeOpenRef.current = upgrade !== null;
  // Soft Plus nudge after a good moment (a win or a saved clip), at most once a day.
  const nudgeRef = useRef((_reason: MessageKey) => {});
  nudgeRef.current = (reason: MessageKey) => {
    if (plusRef.current.entitled || founderRef.current || upgradeOpenRef.current || !plusNudgeDue()) return;
    markPlusNudge();
    setUpgrade(reason);
  };
  plusRef.current = plus;
  const badgeRef = useRef(badge);
  const mutedRef = useRef(false);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);
  const streakKey = useRef<string | null>(null);
  const winsKey = useRef<string | null>(null);
  const joinOnce = useRef(false);
  const beginRef = useRef<(action: Action) => void>(() => {});
  const leaveDeadRef = useRef<() => void>(() => {});
  const startVoiceRef = useRef<(game: GameView, ice?: IceServer[]) => void>(() => {});
  const iceRef = useRef<IceServer[] | null>(null);

  const speakingYou = useSpeaking(localStream, 0);
  const speakingOpp = useSpeaking(remoteStream, remoteBump);
  const joinCode = useRef(joinCodeFromLocation()).current;
  useState(() => {
    captureFounderLink();
    return 0;
  });

  useEffect(() => {
    setSoundEnabled(loadSound());
    const params = new URLSearchParams(window.location.search);
    if (params.get('plus') === 'closed') {
      setToast(t('toast.checkoutClosed'));
      params.delete('plus');
      const next = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${next ? `?${next}` : ''}`);
    }
    void fetch('/api/plus', { credentials: 'same-origin' })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: PlusStatus | null) => {
        if (body) setPlus(body);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 3400);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    const audio = remoteAudioRef.current;
    const voice = voiceRef.current;
    if (!audio || !voice || phase !== 'game') return;
    const stream = voice.remoteStream;
    if (audio.srcObject !== stream) audio.srcObject = stream;
    setRemoteStream(stream);
    // WebKit crashes if play() runs on a MediaStream that has no tracks yet.
    if (stream.getAudioTracks().length === 0) return;
    void audio.play().then(() => setNeedsTap(false)).catch(() => setNeedsTap(true));
  }, [phase, remoteBump, game?.id]);

  function adopt(next: GameView) {
    const sameGame = gameRef.current?.id === next.id;
    if (!sameGame) setMeetNote(null);
    gameRef.current = next;
    setGame(next);
    setPhase('game');
    overrideRef.current = null;
    setOptimistic(null);
    if (!sameGame || next.result) {
      premoveRef.current = [];
      setPremove([]);
    }
    if (next.result) applyStreak(next);
    if (next.result) applyWins(next);
    if (next.result) recordFinished(next);
    else noteMeeting(next);
  }

  function opponentNameOf(view: GameView): string {
    return view.yourColor === 'w' ? view.blackName : view.whiteName;
  }

  function recordFinished(view: GameView) {
    if (!view.result || view.result.reason === 'abandoned') return;
    const name = opponentNameOf(view);
    const opponentId = oppProfileRef.current ?? '';
    const result = !view.result.winner ? 'draw' : view.result.winner === (view.yourColor === 'w' ? 'white' : 'black') ? 'win' : 'loss';
    setRecent(
      recordRecent({
        gameId: view.id,
        key: opponentKey(opponentId, name),
        opponentId,
        name,
        result,
        timeControl: view.timeControl,
        at: Date.now(),
      }),
    );
  }

  function noteMeeting(view: GameView | null) {
    if (!view || view.result || notedGameRef.current === view.id) return;
    const key = opponentKey(oppProfileRef.current, opponentNameOf(view));
    const h2h = previousMeetings(recentRef.current, key, view.id);
    if (h2h.played === 0) return;
    notedGameRef.current = view.id;
    setMeetNote(t('meet.again', { n: h2h.played, w: h2h.wins, l: h2h.losses, d: h2h.draws }));
  }

  function applyStreak(next: GameView) {
    if (!next.result || next.result.reason === 'abandoned') return;
    const key = `${next.id}:${next.result.reason}`;
    if (streakKey.current === key) return;
    streakKey.current = key;
    const won =
      (next.result.winner === 'white' && next.yourColor === 'w') ||
      (next.result.winner === 'black' && next.yourColor === 'b');
    const outcome = next.result.winner == null ? 'draw' : won ? 'win' : 'loss';
    const value = nextStreak(loadStreak(), outcome);
    saveStreak(value);
    setStreak(value);
  }

  function applyWins(next: GameView) {
    if (!next.result || next.result.reason === 'abandoned') return;
    const key = `${next.id}:${next.result.reason}`;
    if (winsKey.current === key) return;
    winsKey.current = key;
    const won =
      (next.result.winner === 'white' && next.yourColor === 'w') ||
      (next.result.winner === 'black' && next.yourColor === 'b');
    if (!won) {
      const current = loadWins();
      setWinResult({ gameId: next.id, wins: current, before: current, won: false });
      return;
    }
    const counted = countWinOnce(next.id);
    winsRef.current = counted.wins;
    setWins(counted.wins);
    setWinResult({ gameId: next.id, wins: counted.wins, before: counted.before, won: true });
    nudgeRef.current('plus.nudgeWin');
    socketRef.current?.emit('set_wins', { wins: counted.wins });
  }

  function startVoice(next: GameView, ice?: IceServer[]) {
    const queued = signalQueueRef.current.splice(0);
    voiceRef.current?.close();
    const servers = chooseIce(ice, iceRef.current, sessionRef.current?.iceServers);
    if (ice && ice.length > 0) iceRef.current = ice;
    const local = next.yourVoice === 'voice' ? localStreamRef.current : null;
    if (local) {
      for (const track of local.getAudioTracks()) track.enabled = !mutedRef.current;
    }
    const voice = new VoiceSession({
      polite: next.yourColor === 'b',
      iceServers: servers,
      localStream: local,
      send: (message) => socketRef.current?.emit('signal', message),
      onPhase: (nextPhase) => setVoicePhase(nextPhase),
      onRemote: () => setRemoteBump((value) => value + 1),
    });
    voiceRef.current = voice;
    if (feedsGameRef.current !== next.id) {
      feedsRef.current?.close();
      feedsGameRef.current = next.id;
      feedsRef.current = new SpectatorFeeds({
        stream: local,
        iceServers: servers,
        send: (spectatorId, message) => socketRef.current?.emit('spec_signal', { spectatorId, message }),
      });
      setSpectators(0);
    } else {
      feedsRef.current?.setStream(local);
    }
    for (const pending of pendingSpecsRef.current.splice(0)) void feedsRef.current?.add(pending.spectatorId, pending.iceServers);
    if (sessionRef.current?.testHooks) window.__voicePc = voice.pc;
    for (const message of queued) void voice.handleSignal(message);
    void voice.start();
    setVoicePhase('connecting');
    setRemoteStream(voice.remoteStream);
  }
  startVoiceRef.current = startVoice;

  function releaseQueuedPremove(next: GameView) {
    // The socket subscribed once. The queue lives on the ref, never in that closure.
    const decision = settlePremoveQueue({
      queued: premoveRef.current,
      fen: next.fen,
      ply: next.ply,
      turn: next.turn,
      yourColor: next.yourColor,
      over: Boolean(next.result),
    });
    premoveRef.current = decision.queued;
    setPremove(decision.queued);
    if (!decision.play) return;
    const played = playMove(next.fen, decision.play.from, decision.play.to, decision.play.promotion);
    if (!played) return;
    overrideRef.current = played.fen;
    setOptimistic({ fen: played.fen, from: decision.play.from, to: decision.play.to });
    emitMoveRef.current({
      id: crypto.randomUUID(),
      from: decision.play.from,
      to: decision.play.to,
      ...(decision.play.promotion ? { promotion: decision.play.promotion } : {}),
    });
  }
  releasePremoveRef.current = releaseQueuedPremove;

  function requestSync() {
    const current = gameRef.current;
    const socket = socketRef.current;
    if (!current || current.result || !socket?.connected) return;
    socket.emit('sync', { ply: current.ply, fen: current.fen });
  }
  requestSyncRef.current = requestSync;

  function emitMove(payload: MoveRequest, tries = 1) {
    pendingMoveRef.current = payload;
    const socket = socketRef.current;
    if (!socket?.connected) {
      window.setTimeout(() => {
        if (pendingMoveRef.current?.id === payload.id) emitMoveRef.current(payload, tries);
      }, 250);
      return;
    }
    socket.timeout(MOVE_ACK_MS).emit('move', payload, (err: unknown, ack?: MoveAck) => {
      if (pendingMoveRef.current?.id !== payload.id) return;
      if (err || !ack) {
        if (tries >= MOVE_ATTEMPTS) {
          pendingMoveRef.current = null;
          overrideRef.current = null;
          setOptimistic(null);
          requestSyncRef.current();
          return;
        }
        emitMoveRef.current(payload, tries + 1);
        return;
      }
      if (!ack.ok) {
        if (ack.reason === 'opponent_disconnected' && tries < MOVE_ATTEMPTS) {
          window.setTimeout(() => {
            if (pendingMoveRef.current?.id === payload.id) emitMoveRef.current(payload, tries + 1);
          }, 250);
          return;
        }
        pendingMoveRef.current = null;
        overrideRef.current = null;
        setOptimistic(null);
        setToast(t(moveReason(ack.reason)));
        return;
      }
      pendingMoveRef.current = null;
      const current = gameRef.current;
      if (!current || current.ply < ack.ply || current.fen !== ack.fen) requestSyncRef.current();
    });
  }
  emitMoveRef.current = emitMove;

  function sendAction(action: Action) {
    const socket = socketRef.current;
    if (!socket?.connected) {
      setToast(t('toast.connecting'));
      return;
    }
    const prefs = prefsRef.current;
    const voice = voiceForMatch(prefs.voice, micIsLive(localStreamRef.current, mutedRef.current));
    if (action.type === 'queue') {
      setWaitKind('queue');
      const seek = plusRef.current.entitled && skillRef.current.enabled ? parseSkill(skillRef.current) : null;
      socket.emit('queue', {
        timeControl: prefs.timeControl,
        voice,
        ...(seek ? { skill: seek } : {}),
      });
    } else if (action.type === 'invite') {
      socket.emit('invite_create', { timeControl: prefs.timeControl, voice });
    } else {
      setWaitKind('join');
      setPhase('queue');
      socket.emit('invite_join', { code: action.code, voice });
    }
  }

  function begin(action: Action) {
    homeRef.current = false;
    sendAction(action);
  }
  beginRef.current = begin;

  function applyFreeClips(unlimited: boolean, left: number | null) {
    if (unlimited) {
      setFreeClipsLeft(null);
      return;
    }
    if (left == null) {
      setFreeClipsLeft(Math.max(0, FREE_CLIPS - loadClipUsed(anonId())));
      return;
    }
    const id = anonId();
    const used = saveClipUsed(id, Math.max(loadClipUsed(id), FREE_CLIPS - left));
    setFreeClipsLeft(Math.max(0, FREE_CLIPS - used));
  }

  function goHome() {
    homeRef.current = true;
    voiceRef.current?.close();
    voiceRef.current = null;
    feedsRef.current?.close();
    feedsRef.current = null;
    feedsGameRef.current = null;
    if (sessionRef.current?.testHooks) window.__voicePc = undefined;
    gameRef.current = null;
    setGame(null);
    setOptimistic(null);
    setPremove([]);
    premoveRef.current = [];
    pendingMoveRef.current = null;
    overrideRef.current = null;
    setPendingPromo(null);
    setGraceUntil(null);
    setReactions([]);
    setOpponentMuted(false);
    setSkillWait(null);
    setInviteCode(null);
    setPhase('lobby');
    socketRef.current?.emit('home');
  }

  function leaveDeadGame() {
    voiceRef.current?.close();
    voiceRef.current = null;
    gameRef.current = null;
    setGame(null);
    setOptimistic(null);
    setPremove([]);
    premoveRef.current = [];
    pendingMoveRef.current = null;
    overrideRef.current = null;
    setPendingPromo(null);
    setGraceUntil(null);
    setReactions([]);
    setOpponentMuted(false);
    setPhase('lobby');
    setRestarting(false);
    setToast(t('toast.restartedGame'));
  }
  leaveDeadRef.current = leaveDeadGame;

  useEffect(() => {
    const socket = io({ transports: ['websocket', 'polling'] });
    socketRef.current = socket;

    const hello = () => {
      const saved = loadIdentity();
      const anon = anonId();
      const ref = loadCreatorRef();
      socket.emit('hello', {
        ...(saved ?? { nickname: randomNickname() }),
        badge: badgeRef.current,
        plusColor: plusStyleRef.current.color,
        plusFrame: plusStyleRef.current.frame,
        clipsUsed: anon ? loadClipUsed(anon) : 0,
        profileId: localProfile.current.playerId,
        ...(localProfile.current.friendCode ? { friendCode: localProfile.current.friendCode } : {}),
        ...(anon ? { anon } : {}),
        ...(ref ? { ref } : {}),
        wins: loadWins(),
        ...(loadFounderKey() ? { founder: loadFounderKey() } : {}),
      });
    };
    socket.on('connect', () => {
      setLinkDown(false);
      hello();
    });
    socket.on('disconnect', () => setLinkDown(true));
    socket.on('server_restarting', () => setRestarting(true));
    socket.on('no_game', () => {
      if (phaseRef.current === 'game') leaveDeadRef.current();
    });
    socket.on('connect_error', () => setToast(t('toast.unreachable')));

    socket.on('session', (info: SessionInfo) => {
      sessionRef.current = info;
      saveIdentity({ playerId: info.playerId, token: info.token, nickname: info.nickname });
      setNickname(info.nickname);
      setStats(info.stats);
      setFlexMs(info.flexWaitMs);
      setSessionReady(true);
      if (typeof info.plus === 'boolean') setPlus((current) => ({ ...current, entitled: info.plus }));
      const isFounder = info.founder === true;
      founderRef.current = isFounder;
      setFounder(isFounder);
      if (loadFounderKey() && info.founder === false) clearFounderKey();
      if (info.plus || isFounder) applyFreeClips(true, null);
      else if (typeof info.freeClipsLeft === 'number') applyFreeClips(false, info.freeClipsLeft);
      if (info.testHooks) {
        window.__yap = { setFen: (fen: string) => socket.emit('test_set_fen', { fen }) };
      }
      const deadGame = phaseRef.current === 'game' && (info.expired || !info.resumed);
      if (deadGame) {
        leaveDeadRef.current();
      } else {
        setRestarting(false);
        if (info.expired) setToast(t('toast.sessionEnded'));
        if (gameRef.current && !gameRef.current.result) requestSyncRef.current();
        if (!info.resumed) setPhase((current) => (current === 'boot' ? 'lobby' : current));
        else window.setTimeout(() => setPhase((current) => (current === 'boot' ? 'lobby' : current)), 600);
      }
      if (!hasCountedVisit()) socket.emit('count_visit');
    });

    socket.on('stats', (next: LobbyStats) => setStats(next));
    socket.on('totals', (payload: { totalPlayers?: number; totalGames?: number }) => {
      setTotals({
        totalPlayers: typeof payload?.totalPlayers === 'number' ? payload.totalPlayers : 0,
        totalGames: typeof payload?.totalGames === 'number' ? payload.totalGames : 0,
      });
    });
    socket.on('counted', () => saveCountedVisit());
    socket.on('profile', (payload: { friendCode?: string }) => {
      if (!payload?.friendCode) return;
      localProfile.current = { ...localProfile.current, friendCode: payload.friendCode };
      saveFriendCode(payload.friendCode);
      setFriendCode(payload.friendCode);
    });
    socket.on('social', (payload: {
      friendCode?: string;
      friends?: FriendRow[];
      incoming?: FriendRow[];
      opponentId?: string | null;
      friendsWithOpponent?: boolean;
    }) => {
      if (payload?.friendCode) {
        localProfile.current = { ...localProfile.current, friendCode: payload.friendCode };
        saveFriendCode(payload.friendCode);
        setFriendCode(payload.friendCode);
      }
      setFriendRows(Array.isArray(payload?.friends) ? payload.friends : []);
      setIncoming(Array.isArray(payload?.incoming) ? payload.incoming : []);
      setOpponentProfile(payload?.opponentId ?? null);
      oppProfileRef.current = payload?.opponentId ?? null;
      noteMeeting(gameRef.current);
      setFriendsWithOpponent(payload?.friendsWithOpponent === true);
    });
    socket.on('friend_toast', (payload: { key?: string; name?: string }) => {
      if (payload?.key && hasMessageKey(payload.key)) setToast(t(payload.key, { name: payload.name ?? '' }));
    });
    socket.on('friend_request', (payload: { fromId?: string; name?: string }) => {
      if (!payload?.fromId) return;
      setFriendAsk({ kind: 'request', fromId: payload.fromId, name: payload.name || 'Friend' });
    });
    socket.on('friend_challenge', (payload: { challengeId?: string; name?: string }) => {
      if (!payload?.challengeId) return;
      setFriendAsk({ kind: 'challenge', challengeId: payload.challengeId, name: payload.name || 'Friend' });
    });
    socket.on('queued', (payload: { flexWaitMs?: number; skill?: SkillSeek | null }) => {
      if (typeof payload.flexWaitMs === 'number') setFlexMs(payload.flexWaitMs);
      setInviteCode(null);
      setSkillWait(payload.skill ?? null);
      setPhase('queue');
    });
    socket.on('queue_left', () => {
      setSkillWait(null);
      setPhase((current) => (current === 'queue' ? 'lobby' : current));
    });
    socket.on('invite', (payload: { code?: string }) => {
      setInviteCode(payload.code ?? null);
      setPhase('invite');
    });
    socket.on('invite_cancelled', () => {
      setInviteCode(null);
      setPhase('lobby');
    });
    socket.on('home', () => {
      if (!homeRef.current) return;
      setSkillWait(null);
      setInviteCode(null);
      setPhase('lobby');
    });
    socket.on('matched', (payload: { game: GameView; freshVoice?: boolean; iceServers?: IceServer[] }) => {
      if (spectatingRef.current) {
        spectatingRef.current = null;
        specVoiceRef.current?.close();
        specVoiceRef.current = null;
        setSpectateGame(null);
      }
      homeRef.current = false;
      pendingMoveRef.current = null;
      premoveRef.current = [];
      setPremove([]);
      setPendingPromo(null);
      setGraceUntil(null);
      setReactions([]);
      setOpponentMuted(false);
      adopt(payload.game);
      if (shouldRestartVoice(payload.freshVoice, payload.iceServers, iceRef.current)) {
        startVoiceRef.current(payload.game, payload.iceServers);
      }
      playSound('start');
    });
    socket.on('state', (payload: { game: GameView; iceServers?: IceServer[] }) => {
      if (homeRef.current) return;
      const current = gameRef.current;
      const decision = shouldAdopt(current, payload.game, 'state');
      if (decision === 'ignore') return;
      const hadVoice = Boolean(voiceRef.current);
      adopt(payload.game);
      releasePremoveRef.current(payload.game);
      if (!hadVoice) startVoiceRef.current(payload.game, payload.iceServers);
    });
    socket.on('moved', (payload: { game: GameView; san: string; flags: string; ply?: number; fen?: string; moveId?: string }) => {
      if (homeRef.current) return;
      const current = gameRef.current;
      const incoming = {
        ...payload.game,
        ply: payload.ply ?? payload.game.ply,
        fen: payload.fen ?? payload.game.fen,
      };
      const decision = shouldAdopt(current, incoming, 'moved');
      if (decision === 'ignore') return;
      if (decision === 'resync') {
        requestSyncRef.current();
        return;
      }
      if (payload.moveId && pendingMoveRef.current?.id === payload.moveId) pendingMoveRef.current = null;
      adopt(incoming);
      playSound(soundFor(payload));
      releasePremoveRef.current(incoming);
    });
    socket.on('move_rejected', (payload: { reason?: string }) => {
      if (payload.reason === 'opponent_disconnected' && pendingMoveRef.current) return;
      pendingMoveRef.current = null;
      overrideRef.current = null;
      setOptimistic(null);
      premoveRef.current = [];
      setPremove([]);
      setToast(t(moveReason(payload.reason)));
    });
    socket.on('clock', (payload: { whiteMs: number; blackMs: number; serverNow: number; clockRunning: boolean; turn: 'w' | 'b'; ply?: number; fen?: string }) => {
      if (homeRef.current) return;
      const current = gameRef.current;
      if (!current || current.result) return;
      const decision = classifyClock(current, payload);
      if (decision === 'resync') {
        requestSyncRef.current();
        return;
      }
      if (decision !== 'times' || payload.ply !== current.ply) return;
      setGame((game) => {
        if (!game || game.id !== current.id || game.ply !== payload.ply) return game;
        const next = {
          ...game,
          whiteMs: payload.whiteMs,
          blackMs: payload.blackMs,
          serverNow: payload.serverNow,
          clockRunning: payload.clockRunning,
          turn: payload.turn,
        };
        gameRef.current = next;
        return next;
      });
    });
    socket.on('game_over', (payload: { game: GameView }) => {
      if (homeRef.current) return;
      pendingMoveRef.current = null;
      premoveRef.current = [];
      setPremove([]);
      setPendingPromo(null);
      setGraceUntil(null);
      adopt(payload.game);
      playSound('end');
    });
    socket.on('opponent_disconnected', (payload: { graceMs?: number }) => {
      const grace = typeof payload.graceMs === 'number' ? payload.graceMs : 60_000;
      setGraceUntil(Date.now() + grace);
      setToast(t('toast.blip'));
    });
    socket.on('opponent_reconnected', () => {
      setGraceUntil(null);
      setToast(t('toast.back'));
    });
    socket.on('voice_restart', (payload?: { iceServers?: IceServer[] }) => {
      const current = gameRef.current;
      if (current) startVoiceRef.current(current, payload?.iceServers);
    });
    socket.on('peer_voice', (payload: { muted?: boolean; mode?: VoiceMode }) => {
      setOpponentMuted(payload.muted === true);
      if (payload.mode === 'listen' || payload.mode === 'voice') {
        setGame((current) => (current ? { ...current, opponentVoice: payload.mode as VoiceMode } : current));
      }
    });
    socket.on('reaction', (payload: { emoji?: string; yours?: boolean }) => {
      if (!payload.emoji) return;
      const id = crypto.randomUUID();
      const item = { id, emoji: payload.emoji, yours: payload.yours === true };
      setReactions((list) => [...list.slice(-5), item]);
      window.setTimeout(() => setReactions((list) => list.filter((entry) => entry.id !== id)), 1300);
    });
    socket.on('live_games', (payload: { games?: LiveGame[] }) => {
      setLiveGames(Array.isArray(payload?.games) ? payload.games : []);
    });
    socket.on('spectators', (payload: { count?: number }) => {
      setSpectators(typeof payload?.count === 'number' ? payload.count : 0);
    });
    socket.on('spec_join', (payload: { spectatorId?: string; iceServers?: IceServer[] }) => {
      if (!payload?.spectatorId) return;
      const feeds = feedsRef.current;
      if (!feeds || !gameRef.current || feedsGameRef.current !== gameRef.current.id) {
        pendingSpecsRef.current.push({ spectatorId: payload.spectatorId, iceServers: payload.iceServers });
        return;
      }
      void feeds.add(payload.spectatorId, payload.iceServers);
    });
    socket.on('spec_leave', (payload: { spectatorId?: string }) => {
      if (payload?.spectatorId) feedsRef.current?.remove(payload.spectatorId);
      pendingSpecsRef.current = pendingSpecsRef.current.filter((item) => item.spectatorId !== payload?.spectatorId);
    });
    socket.on('spec_signal', (payload: { spectatorId?: string; from?: Seat; message?: SignalMessage }) => {
      if (!payload?.message) return;
      if (payload.from && spectatingRef.current) {
        void specVoiceRef.current?.handleSignal(payload.from, payload.message);
        return;
      }
      if (payload.spectatorId) void feedsRef.current?.handleSignal(payload.spectatorId, payload.message);
    });
    socket.on('spectate_state', (payload: { game?: SpectateGame; iceServers?: IceServer[] }) => {
      const next = payload?.game;
      if (!next || spectatingRef.current !== next.id) return;
      specVoiceRef.current?.setIce(payload.iceServers);
      setSpectateGame(next);
      setPhase('spectate');
    });
    socket.on('spectate_error', () => {
      if (!spectatingRef.current) return;
      spectatingRef.current = null;
      specVoiceRef.current?.close();
      specVoiceRef.current = null;
      setSpectateGame(null);
      setPhase('lobby');
      setToast('That game is no longer available to watch.');
      socketRef.current?.emit('live_list');
    });
    socket.on('spectate_left', () => {
      spectatingRef.current = null;
    });
    socket.on('signal', (message: SignalMessage) => {
      const voice = voiceRef.current;
      if (voice) void voice.handleSignal(message);
      else if (signalQueueRef.current.length < 40) signalQueueRef.current.push(message);
    });
    socket.on('nick', (payload: { nickname?: string }) => {
      if (!payload.nickname) return;
      setNickname(payload.nickname);
      patchNickname(payload.nickname);
    });
    socket.on('report_ack', () => setToast(t('toast.reported')));
    socket.on('blocked', () => setToast(t('toast.blocked')));
    socket.on('replaced', () => setToast(t('toast.replaced')));
    socket.on('clips_left', (payload: { freeClipsLeft?: number | null }) => {
      if (typeof payload?.freeClipsLeft === 'number') applyFreeClips(false, payload.freeClipsLeft);
      else if (payload?.freeClipsLeft === null) applyFreeClips(true, null);
    });
    socket.on('plus', (payload: { entitled?: boolean }) => {
      const entitled = payload.entitled === true;
      if (entitled) setFreeClipsLeft(null);
      else if (!founderRef.current) applyFreeClips(false, Math.max(0, FREE_CLIPS - loadClipUsed(anonId())));
      setPlus((current) => ({ ...current, entitled, restoreCode: entitled ? current.restoreCode : null }));
      void fetch('/api/plus', { credentials: 'same-origin' })
        .then((res) => (res.ok ? res.json() : null))
        .then((body: PlusStatus | null) => {
          if (body) setPlus(body);
        })
        .catch(() => undefined);
    });
    socket.on('error', (payload: { code?: string; key?: string; message?: string }) => {
      const known = payload?.key && hasMessageKey(payload.key) ? payload.key : null;
      if (payload?.code === 'clips') {
        if (!founderRef.current) {
          setFreeClipsLeft(0);
          saveClipUsed(anonId(), FREE_CLIPS);
        }
        setUpgrade(known ?? 'plus.clips');
        return;
      }
      if (payload?.code === 'plus') {
        setUpgrade(known ?? 'plus.generic');
        setPhase('lobby');
        return;
      }
      setToast(known ? t(known) : payload?.message || t('toast.generic'));
      const back = payload?.code === 'invite_missing' || payload?.code === 'invite_self' || payload?.code === 'invite_busy' || payload?.code === 'bad_time';
      if (back) setPhase((current) => (current === 'queue' || current === 'invite' ? 'lobby' : current));
    });

    return () => {
      voiceRef.current?.close();
      voiceRef.current = null;
      socket.close();
    };
    // Socket listeners call the latest helpers through refs. The effect itself runs once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!sessionReady || showAge || showIntro || !joinCode || joinOnce.current) return;
    joinOnce.current = true;
    beginRef.current({ type: 'join', code: joinCode });
  }, [sessionReady, showAge, showIntro, joinCode]);

  useEffect(() => {
    if (phase !== 'game' || game?.status !== 'active') return;
    const id = window.setInterval(() => requestSyncRef.current(), SYNC_HEARTBEAT_MS);
    return () => window.clearInterval(id);
  }, [phase, game?.id, game?.status]);

  useEffect(() => {
    const wake = () => {
      const socket = socketRef.current;
      if (!socket) return;
      if (socket.connected) requestSyncRef.current();
      else socket.connect();
    };
    const onVisible = () => {
      if (document.visibilityState === 'hidden') return;
      wake();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', wake);
    window.addEventListener('pageshow', wake);
    window.addEventListener('online', wake);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', wake);
      window.removeEventListener('pageshow', wake);
      window.removeEventListener('online', wake);
    };
  }, []);

  useEffect(() => {
    const available = micAvailable();
    if (!available.ok) {
      setMicBlock(available.reason === 'mic.https' ? 'insecure' : 'missing');
      return;
    }
    let stop = false;
    void navigator.permissions
      ?.query({ name: 'microphone' as PermissionName })
      .then((status) => {
        if (stop) return;
        if (status.state === 'denied') setMicBlock('denied');
        status.onchange = () => {
          setMicBlock((current) => {
            if (status.state === 'denied') return 'denied';
            return current === 'denied' ? null : current;
          });
        };
      })
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, []);

  async function turnOnMic() {
    const stream = localStreamRef.current;
    const usable = stream?.getAudioTracks().some((track) => track.readyState === 'live') ?? false;
    if (usable && stream) {
      for (const track of stream.getAudioTracks()) track.enabled = true;
      mutedRef.current = false;
      setMuted(false);
      prefsRef.current = { ...prefsRef.current, voice: 'voice' };
      setVoiceMode('voice');
      savePrefs({ ...prefsRef.current });
      voiceRef.current?.setMuted(false);
      voiceRef.current?.attachLocalStream(stream);
      feedsRef.current?.setStream(stream);
      socketRef.current?.emit('voice_state', { muted: false, mode: 'voice' });
      setGame((current) => (current ? { ...current, yourVoice: 'voice' } : current));
      setMicBlock(null);
      return;
    }
    const available = micAvailable();
    if (!available.ok) {
      setMicBlock(available.reason === 'mic.https' ? 'insecure' : 'missing');
      return;
    }
    try {
      await unlockAudio();
      const next = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      localStreamRef.current = next;
      setLocalStream(next);
      mutedRef.current = false;
      setMuted(false);
      prefsRef.current = { ...prefsRef.current, voice: 'voice' };
      setVoiceMode('voice');
      savePrefs({ ...prefsRef.current });
      setMicBlock(null);
      voiceRef.current?.attachLocalStream(next);
      feedsRef.current?.setStream(next);
      socketRef.current?.emit('voice_state', { muted: false, mode: 'voice' });
      setGame((current) => (current ? { ...current, yourVoice: 'voice' } : current));
    } catch (error) {
      const key = friendlyMicError(error);
      if (key === 'mic.blocked') setMicBlock('denied');
      else if (key === 'mic.missing') setMicBlock('missing');
      else setToast(t(key));
    }
  }

  function rememberPremove(from: string, to: string, promotion?: string) {
    const current = gameRef.current;
    if (!current) return;
    const seen = overrideRef.current ?? current.fen;
    // Append: later premoves are read against the board after the earlier ones.
    const next = appendPremove(premoveRef.current, seen, from, to, current.yourColor, current.ply, promotion);
    premoveRef.current = next;
    setPremove(next);
  }

  function requestMove(from: string, to: string) {
    const current = gameRef.current;
    if (!current || current.result) return;
    const pre = overrideRef.current != null || current.turn !== current.yourColor;
    if (pre) {
      rememberPremove(from, to);
      return;
    }
    if (isPromotion(current.fen, from, to, current.yourColor)) {
      setPendingPromo({ from, to, premove: false });
      return;
    }
    commitMove(from, to, undefined, false);
  }

  function commitMove(from: string, to: string, promotion: string | undefined, pre: boolean) {
    const current = gameRef.current;
    if (!current || current.result) return;
    if (pre || overrideRef.current || current.turn !== current.yourColor) {
      rememberPremove(from, to, promotion);
      return;
    }
    const played = playMove(current.fen, from, to, promotion);
    if (!played) {
      setToast(t('move.illegal'));
      return;
    }
    premoveRef.current = [];
    setPremove([]);
    overrideRef.current = played.fen;
    setOptimistic({ fen: played.fen, from, to });
    emitMoveRef.current({ id: crypto.randomUUID(), from, to, ...(promotion ? { promotion } : {}) });
  }

  function promote(piece: Promotion) {
    const pending = pendingPromo;
    setPendingPromo(null);
    if (!pending) return;
    commitMove(pending.from, pending.to, piece, pending.premove);
  }

  async function copyPgn() {
    if (!game) return;
    const ok = await copyText(game.pgn);
    setCopied(ok);
    setToast(ok ? t('toast.pgnCopied') : t('toast.pgnFail'));
    window.setTimeout(() => setCopied(false), 1500);
  }

  async function saveCard() {
    if (!game?.result) return;
    await downloadShareCard({
      result: game.result,
      whiteName: game.whiteName,
      blackName: game.blackName,
      fen: game.fen,
      host: siteHost(),
    });
  }

  const micKind = bannerKind({ stream: localStream, muted, voice: voiceMode, block: micBlock });
  const oppMicOff = phase === 'game' && game ? opponentMicOff(game.opponentVoice, opponentMuted) : false;
  const displayFen = optimistic?.fen ?? game?.fen ?? '';
  const displayTurn = optimistic && game ? opposite(game.turn) : (game?.turn ?? 'w');
  const lastMove = optimistic ? { from: optimistic.from, to: optimistic.to } : (game?.lastMove ?? null);

  return (
    <MicUiProvider kind={micKind} opponentOff={oppMicOff} turnOn={() => void turnOnMic()}>
    <div className="app" onPointerDown={() => void unlockAudio()}>
      {restarting ? (
        <div className="restart-banner" data-testid="restart-banner" role="status">
          {tr('banner.restarting')}
        </div>
      ) : null}
      {phase === 'boot' ? <Splash /> : null}
      {phase === 'lobby' ? (
        <Lobby
          stats={stats}
          nickname={nickname}
          streak={streak}
          wins={wins}
          founder={founder}
          timeControl={timeControl}
          voice={voiceMode}
          soundOn={soundOn}
          theme={boardTheme}
          onTime={(id) => {
            prefsRef.current.timeControl = id;
            setTimeControl(id);
            savePrefs({ ...prefsRef.current });
          }}
          onVoice={(mode) => {
            prefsRef.current.voice = mode;
            setVoiceMode(mode);
            savePrefs({ ...prefsRef.current });
          }}
          pieceSet={pieceSet}
          badge={badge}
          onPieceSet={(id) => {
            setPieceSet(id);
            savePieceSet(id);
          }}
          onBadge={(next) => {
            if (!plus.entitled) {
              setUpgrade('plus.flair');
              return;
            }
            badgeRef.current = next;
            setBadge(next);
            saveBadge(next);
            socketRef.current?.emit('set_nickname', { nickname, badge: next });
          }}
          onNick={(value) => socketRef.current?.emit('set_nickname', { nickname: value, badge: badgeRef.current })}
          onSound={() => {
            const next = !soundOn;
            setSoundOn(next);
            setSoundEnabled(next);
            saveSound(next);
          }}
          onTheme={(id) => {
            setBoardTheme(id);
            saveBoardTheme(id);
          }}
          skill={skill}
          onSkill={(next) => {
            if (next.enabled && !plus.entitled) {
              setUpgrade('plus.skill');
              return;
            }
            skillRef.current = next;
            setSkill(next);
            saveSkill(next);
          }}
          onFind={() => {
            if (plus.entitled && skillRef.current.enabled && !parseSkill(skillRef.current)) {
              setToast(t('toast.badSkill'));
              return;
            }
            begin({ type: 'queue' });
          }}
          onInvite={() => {
            if (!plus.entitled) {
              setUpgrade('plus.rooms');
              return;
            }
            begin({ type: 'invite' });
          }}
          entitled={plus.entitled}
          onPlus={() => setUpgrade('plus.openTitle')}
          totals={totals}
          onFriends={() => setFriendsOpen(true)}
          liveGames={liveGames}
          needsAck={showAge}
          onAck={() => {
            saveAck();
            saveIntro();
            setShowAge(false);
          }}
          recent={recent}
          friends={friendRows}
          onChallenge={(playerId) => {
            const prefs = prefsRef.current;
            const voice = voiceForMatch(prefs.voice, micIsLive(localStreamRef.current, mutedRef.current));
            socketRef.current?.emit('friend_challenge', { playerId, timeControl: prefs.timeControl, voice });
          }}
          onAddFriend={(playerId) => socketRef.current?.emit('friend_add', { playerId })}
          onWatch={(id) => {
            spectatingRef.current = id;
            const voice = new SpectatorVoice({
              iceServers: sessionRef.current?.iceServers ?? [],
              send: (to, message) => socketRef.current?.emit('spectate_signal', { to, message }),
              onTrack: () => setSpecBump((value) => value + 1),
              onState: () => undefined,
            });
            specVoiceRef.current?.close();
            specVoiceRef.current = voice;
            setSpecStreams(voice.streams);
            setSpectateGame(null);
            socketRef.current?.emit('spectate', { gameId: id });
          }}
        />
      ) : null}
      {phase === 'spectate' && spectateGame && specStreams ? (
        <SpectateScreen
          game={spectateGame}
          streams={specStreams}
          bump={specBump}
          pieceSet={pieceSet}
          onLeave={() => {
            spectatingRef.current = null;
            specVoiceRef.current?.close();
            specVoiceRef.current = null;
            setSpectateGame(null);
            setSpecStreams(null);
            setPhase('lobby');
            socketRef.current?.emit('spectate_leave');
            socketRef.current?.emit('live_list');
          }}
        />
      ) : null}
      {phase === 'queue' ? (
        <QueueScreen
          label={waitKind === 'join' ? tr('queue.joining') : skillWait ? tr('queue.range') : tr('queue.finding')}
          detail={
            waitKind === 'join'
              ? tr('queue.roomDetail')
              : skillWait
                ? tr('queue.rangeDetail', { min: skillWait.min, max: skillWait.max })
                : tr('queue.anyClock', { clock: timeControlBlurb(timeControl), seconds: Math.round(flexMs / 1000) })
          }
          onRandom={
            skillWait
              ? () => {
                  const next = { ...skillRef.current, enabled: false };
                  skillRef.current = next;
                  setSkill(next);
                  saveSkill(next);
                  setSkillWait(null);
                  socketRef.current?.emit('queue', {
                    timeControl: prefsRef.current.timeControl,
                    voice: voiceForMatch(prefsRef.current.voice, micIsLive(localStreamRef.current, mutedRef.current)),
                  });
                }
              : undefined
          }
          onCancel={() => socketRef.current?.emit('leave_queue')}
          onHome={goHome}
        />
      ) : null}
      {phase === 'invite' ? (
        <InviteScreen
          code={inviteCode}
          onCopy={() => {
            if (!inviteCode) return;
            void copyText(`${window.location.origin}/?play=${inviteCode}`).then((ok) =>
              setToast(ok ? t('invite.copied') : t('invite.copyFail')),
            );
          }}
          onCancel={() => socketRef.current?.emit('invite_cancel')}
        />
      ) : null}
      {phase === 'game' && game ? (
        <GameScreen
          game={{ ...game, turn: displayTurn }}
          fen={displayFen}
          lastMove={lastMove}
          premove={premove}
          pendingPromo={pendingPromo}
          streak={streak}
          wins={wins}
          winResult={winResult}
          founder={founder}
          clipMark={plus.entitled ? clipMark : ''}
          plusSupporter={plus.entitled}
          onClipSaved={() => nudgeRef.current('plus.nudgeClip')}
          voiceLabel={voiceLabel(voicePhase, game)}
          spectators={spectators}
          needsTap={needsTap}
          muted={muted}
          opponentMuted={opponentMuted}
          speakingYou={speakingYou}
          speakingOpp={speakingOpp}
          graceUntil={graceUntil}
          linkDown={linkDown}
          reactions={reactions}
          soundOn={soundOn}
          theme={boardTheme}
          pieceSet={pieceSet}
          copied={copied}
          localStream={localStream}
          remoteStream={remoteStream}
          remoteAudioRef={remoteAudioRef}
          onMove={requestMove}
          onPromote={promote}
          onCancelPromo={() => {
            const pending = pendingPromo;
            setPendingPromo(null);
            if (pending?.premove) commitMove(pending.from, pending.to, 'q', true);
          }}
          onClearPremove={() => {
            premoveRef.current = [];
            setPremove([]);
          }}
          canAddFriend={Boolean(opponentProfile) && !friendsWithOpponent}
          onAddFriend={() => {
            if (!opponentProfile) return;
            socketRef.current?.emit('friend_add', { playerId: opponentProfile });
          }}
          onMute={() => {
            const next = !mutedRef.current;
            mutedRef.current = next;
            setMuted(next);
            voiceRef.current?.setMuted(next);
            socketRef.current?.emit('voice_state', { muted: next });
          }}
          onNext={() => socketRef.current?.emit('next')}
          onHome={goHome}
          onResign={() => {
            premoveRef.current = [];
            setPremove([]);
            socketRef.current?.emit('resign');
          }}
          onDraw={() => socketRef.current?.emit('offer_draw')}
          onAcceptDraw={() => socketRef.current?.emit('respond_draw', { accept: true })}
          onDeclineDraw={() => socketRef.current?.emit('respond_draw', { accept: false })}
          onRematch={() => {
            premoveRef.current = [];
            setPremove([]);
            socketRef.current?.emit('rematch');
          }}
          onReaction={(emoji) => socketRef.current?.emit('reaction', { emoji })}
          onRetryVoice={() => {
            const current = gameRef.current;
            if (!current) return;
            if (voiceRef.current) void voiceRef.current.restart();
            else startVoice(current);
          }}
          onTapAudio={() => void tapHear(remoteAudioRef.current, setNeedsTap)}
          onCopyPgn={() => void copyPgn()}
          onDownload={() => void saveCard()}
          onSound={() => {
            const next = !soundOn;
            setSoundOn(next);
            setSoundEnabled(next);
            saveSound(next);
          }}
          onTheme={(id) => {
            setBoardTheme(id);
            saveBoardTheme(id);
          }}
          onPieceSet={(id) => {
            setPieceSet(id);
            savePieceSet(id);
          }}
          onReport={() => socketRef.current?.emit('report', { note: '' })}
          onBlock={() => socketRef.current?.emit('block')}
          onClips={(on) => socketRef.current?.emit('clips', { on })}
          onFeature={(feature) => socketRef.current?.emit('feature_used', { feature })}
          freeClipsLeft={freeClipsLeft}
          onFreeClip={() => {
            const id = anonId();
            const used = saveClipUsed(id, loadClipUsed(id) + 1);
            const left = Math.max(0, FREE_CLIPS - used);
            setFreeClipsLeft(left);
            if (left === 0) setToast(t('toast.lastClip'));
            if (left === 0 && !plusRef.current.entitled && !founderRef.current) window.setTimeout(() => setUpgrade((current) => current ?? 'plus.clips'), 1200);
            const socket = socketRef.current;
            if (!socket) return;
            socket.timeout(2000).emit('clip_used', {}, (err: unknown, body?: { freeClipsLeft?: number | null }) => {
              if (err || !body) return;
              if (body.freeClipsLeft === null) applyFreeClips(true, null);
              else if (typeof body.freeClipsLeft === 'number') applyFreeClips(false, body.freeClipsLeft);
            });
          }}
          entitled={plus.entitled}
          onPlus={(reason) => setUpgrade(reason)}
        />
      ) : null}
      {upgrade ? (
        <Suspense fallback={null}>
          <PlusOffer
            reason={upgrade}
            status={plus}
            clipMark={clipMark}
            onClipMark={(value) => {
              setClipMark(value);
              saveClipMark(value);
            }}
            style={plusStyle}
            onStyle={(next) => {
              setPlusStyle(next);
              savePlusStyle(next);
              socketRef.current?.emit('set_plus_style', { plusColor: next.color, plusFrame: next.frame });
            }}
            onClose={() => setUpgrade(null)}
          />
        </Suspense>
      ) : null}
      {friendsOpen && phase === 'lobby' ? (
        <FriendsDrawer
          nickname={nickname}
          friendCode={friendCode}
          friends={friendRows}
          incoming={incoming}
          onClose={() => setFriendsOpen(false)}
          onNick={(value) => socketRef.current?.emit('set_nickname', { nickname: value, badge: badgeRef.current })}
          onCopy={() => {
            if (!friendCode) return;
            void copyText(friendCode).then((ok) => setToast(ok ? t('friends.copied') : t('invite.copyFail')));
          }}
          onAdd={(code) => socketRef.current?.emit('friend_add', { code })}
          onAccept={(playerId) => socketRef.current?.emit('friend_respond', { playerId, accept: true })}
          onDecline={(playerId) => socketRef.current?.emit('friend_respond', { playerId, accept: false })}
          onRemove={(playerId) => socketRef.current?.emit('friend_remove', { playerId })}
          onPlay={(playerId) => {
            const voice = voiceForMatch(prefsRef.current.voice, micIsLive(localStreamRef.current, mutedRef.current));
            socketRef.current?.emit('friend_challenge', { playerId, timeControl: prefsRef.current.timeControl, voice });
            setFriendsOpen(false);
          }}
        />
      ) : null}
      {friendAsk ? (
        <div className="friend-ask" data-testid="friend-ask" role="status">
          <p>{tr(friendAsk.kind === 'request' ? 'friends.request' : 'friends.challenge', { name: friendAsk.name })}</p>
          <span className="friend-actions">
            <button
              type="button"
              className="primary"
              data-testid="friend-accept"
              onClick={() => {
                if (friendAsk.kind === 'request') {
                  socketRef.current?.emit('friend_respond', { playerId: friendAsk.fromId, accept: true });
                } else {
                  const voice = voiceForMatch(prefsRef.current.voice, micIsLive(localStreamRef.current, mutedRef.current));
                  socketRef.current?.emit('friend_accept', { challengeId: friendAsk.challengeId, voice });
                }
                setFriendAsk(null);
              }}
            >
              {tr('friends.accept')}
            </button>
            <button
              type="button"
              data-testid="friend-decline"
              onClick={() => {
                if (friendAsk.kind === 'request') socketRef.current?.emit('friend_respond', { playerId: friendAsk.fromId, accept: false });
                else socketRef.current?.emit('friend_decline', { challengeId: friendAsk.challengeId });
                setFriendAsk(null);
              }}
            >
              {tr('friends.decline')}
            </button>
          </span>
        </div>
      ) : null}
      {meetNote && phase === 'game' ? (
        <div className="meet-note" data-testid="meet-note" role="status">
          <span>{meetNote}</span>
          <button type="button" className="texty" aria-label="Dismiss" onClick={() => setMeetNote(null)}>
            ×
          </button>
        </div>
      ) : null}
      {toast ? (
        <div className="toast" data-testid="toast" role="status">
          {toast}
        </div>
      ) : null}
    </div>
    </MicUiProvider>
  );
}

function Splash() {
  const tr = useT();
  return (
    <main className="center-screen">
      <h1>
        Yap<span>Chess</span>
      </h1>
      <p>{tr('splash.connecting')}</p>
    </main>
  );
}

function opposite(color: 'w' | 'b'): 'w' | 'b' {
  return color === 'w' ? 'b' : 'w';
}

function voiceLabel(phase: VoicePhase, game: GameView): MessageKey {
  if (phase === 'failed') return 'voice.failed';
  if (phase === 'live' && game.yourVoice === 'listen') return 'voice.listen';
  if (phase === 'live') return 'voice.live';
  if (game.yourVoice === 'listen') return 'voice.listen';
  return 'voice.connecting';
}

function moveReason(reason: string | undefined): MessageKey {
  if (reason === 'illegal') return 'move.illegal';
  if (reason === 'out_of_turn') return 'move.turn';
  if (reason === 'promotion_required') return 'move.promo';
  if (reason === 'opponent_disconnected') return 'move.hold';
  if (reason === 'timeout') return 'move.flag';
  if (reason === 'finished') return 'move.over';
  return 'move.rejected';
}

async function tapHear(audio: HTMLAudioElement | null, setNeedsTap: (value: boolean) => void) {
  await unlockAudio();
  if (!audio) return;
  const stream = audio.srcObject;
  if (!(stream instanceof MediaStream) || stream.getAudioTracks().length === 0) {
    setNeedsTap(true);
    return;
  }
  try {
    await audio.play();
    setNeedsTap(false);
  } catch {
    setNeedsTap(true);
  }
}
