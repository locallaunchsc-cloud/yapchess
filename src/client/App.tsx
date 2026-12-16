import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { Badge } from '../shared/flair';
import { randomNickname } from '../shared/names';
import { FREE_CLIPS, LAST_FREE_CLIP } from '../shared/clips';
import { PLUS_PRICE_LABEL, type PlusStatus } from '../shared/plus';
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
import { GameScreen } from './GameScreen';
import { PlusOffer } from './PlusOffer';
import { AgeGate, Explainer, MicPrompt } from './gates';
import './global';
import { InviteScreen, Lobby, QueueScreen } from './Lobby';
import { loadClipUsed, saveClipUsed } from './clips';
import { captureCreatorRef, loadCreatorRef } from './creator';
import { copyText, downloadShareCard, siteHost } from './share';
import { playSound, setSoundEnabled } from './sfx';
import {
  anonId,
  hasAck,
  hasIntro,
  loadBadge,
  joinCodeFromLocation,
  loadIdentity,
  loadPrefs,
  loadSkill,
  loadSound,
  loadStreak,
  patchNickname,
  saveAck,
  saveBadge,
  saveIdentity,
  saveIntro,
  savePrefs,
  saveSkill,
  saveSound,
  saveStreak,
} from './storage';
import { VoiceSession, type SignalMessage, type VoicePhase } from './voice';

type Phase = 'boot' | 'lobby' | 'mic' | 'queue' | 'invite' | 'game';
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
  useState(() => {
    captureCreatorRef();
    return 0;
  });
  const initialPrefs = useRef(loadPrefs()).current;
  const [phase, setPhase] = useState<Phase>('boot');
  const [showAge, setShowAge] = useState(() => !hasAck());
  const [showIntro, setShowIntro] = useState(() => !hasIntro());
  const [stats, setStats] = useState<LobbyStats>(EMPTY_STATS);
  const [nickname, setNickname] = useState('');
  const [streak, setStreak] = useState(() => loadStreak());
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
  const [premove, setPremove] = useState<Premove | null>(null);
  const [pendingPromo, setPendingPromo] = useState<(Premove & { premove: boolean }) | null>(null);
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [waitKind, setWaitKind] = useState<'queue' | 'join'>('queue');
  const [flexMs, setFlexMs] = useState(8_000);
  const [micError, setMicError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [graceUntil, setGraceUntil] = useState<number | null>(null);
  const [linkDown, setLinkDown] = useState(false);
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
  const [upgrade, setUpgrade] = useState<string | null>(null);
  const [freeClipsLeft, setFreeClipsLeft] = useState<number | null>(() => Math.max(0, FREE_CLIPS - loadClipUsed(anonId())));

  const socketRef = useRef<Socket | null>(null);
  const sessionRef = useRef<SessionInfo | null>(null);
  const gameRef = useRef<GameView | null>(null);
  const voiceRef = useRef<VoiceSession | null>(null);
  const signalQueueRef = useRef<SignalMessage[]>([]);
  const premoveRef = useRef<Premove | null>(null);
  const pendingMoveRef = useRef<MoveRequest | null>(null);
  const overrideRef = useRef<string | null>(null);
  const requestSyncRef = useRef<() => void>(() => {});
  const emitMoveRef = useRef<(payload: MoveRequest, tries?: number) => void>(() => {});
  const releasePremoveRef = useRef<(game: GameView) => void>(() => {});
  const pendingRef = useRef<Action | null>(null);
  const prefsRef = useRef({ timeControl: initialPrefs.timeControl, voice: initialPrefs.voice });
  const skillRef = useRef(skill);
  const plusRef = useRef(plus);
  plusRef.current = plus;
  const badgeRef = useRef(badge);
  const mutedRef = useRef(false);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);
  const streakKey = useRef<string | null>(null);
  const joinOnce = useRef(false);
  const beginRef = useRef<(action: Action) => void>(() => {});
  const startVoiceRef = useRef<(game: GameView, ice?: IceServer[]) => void>(() => {});
  const iceRef = useRef<IceServer[] | null>(null);

  const speakingYou = useSpeaking(localStream, 0);
  const speakingOpp = useSpeaking(remoteStream, remoteBump);
  const joinCode = useRef(joinCodeFromLocation()).current;

  useEffect(() => {
    setSoundEnabled(loadSound());
    const params = new URLSearchParams(window.location.search);
    if (params.get('plus') === 'closed') {
      setToast('Checkout closed. The free board is still here.');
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
    gameRef.current = next;
    setGame(next);
    setPhase('game');
    overrideRef.current = null;
    setOptimistic(null);
    if (next.result) applyStreak(next);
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
    if (sessionRef.current?.testHooks) window.__voicePc = voice.pc;
    for (const message of queued) void voice.handleSignal(message);
    void voice.start();
    setVoicePhase('connecting');
    setRemoteStream(voice.remoteStream);
  }
  startVoiceRef.current = startVoice;

  function releasePremove(next: GameView) {
    const pending = premoveRef.current;
    if (!pending || next.result || next.turn !== next.yourColor) return;
    premoveRef.current = null;
    setPremove(null);
    const played = playMove(next.fen, pending.from, pending.to, pending.promotion);
    if (!played) {
      setToast('Premove cancelled.');
      return;
    }
    overrideRef.current = played.fen;
    setOptimistic({ fen: played.fen, from: pending.from, to: pending.to });
    emitMoveRef.current({
      id: crypto.randomUUID(),
      from: pending.from,
      to: pending.to,
      ...(pending.promotion ? { promotion: pending.promotion } : {}),
    });
  }
  releasePremoveRef.current = releasePremove;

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
        setToast(moveReason(ack.reason));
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
      setToast('Still connecting…');
      return;
    }
    const prefs = prefsRef.current;
    if (action.type === 'queue') {
      setWaitKind('queue');
      const seek = plusRef.current.entitled && skillRef.current.enabled ? parseSkill(skillRef.current) : null;
      socket.emit('queue', {
        timeControl: prefs.timeControl,
        voice: prefs.voice,
        ...(seek ? { skill: seek } : {}),
      });
    } else if (action.type === 'invite') {
      socket.emit('invite_create', { timeControl: prefs.timeControl, voice: prefs.voice });
    } else {
      setWaitKind('join');
      setPhase('queue');
      socket.emit('invite_join', { code: action.code, voice: prefs.voice });
    }
    pendingRef.current = null;
  }

  function begin(action: Action) {
    pendingRef.current = action;
    if (prefsRef.current.voice === 'listen' || localStreamRef.current) {
      sendAction(action);
      return;
    }
    const mic = micAvailable();
    setMicError(mic.ok ? null : (mic.reason ?? 'Mic unavailable'));
    setPhase('mic');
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
        clipsUsed: anon ? loadClipUsed(anon) : 0,
        ...(anon ? { anon } : {}),
        ...(ref ? { ref } : {}),
      });
    };
    socket.on('connect', () => {
      setLinkDown(false);
      hello();
    });
    socket.on('disconnect', () => setLinkDown(true));
    socket.on('connect_error', () => setToast('Can’t reach the server. Retrying…'));

    socket.on('session', (info: SessionInfo) => {
      sessionRef.current = info;
      saveIdentity({ playerId: info.playerId, token: info.token, nickname: info.nickname });
      setNickname(info.nickname);
      setStats(info.stats);
      setFlexMs(info.flexWaitMs);
      setSessionReady(true);
      if (typeof info.plus === 'boolean') setPlus((current) => ({ ...current, entitled: info.plus }));
      if (info.plus) applyFreeClips(true, null);
      else if (typeof info.freeClipsLeft === 'number') applyFreeClips(false, info.freeClipsLeft);
      if (info.testHooks) {
        window.__yap = { setFen: (fen: string) => socket.emit('test_set_fen', { fen }) };
      }
      if (info.expired) setToast('That session ended. Fresh start.');
      if (gameRef.current && !gameRef.current.result) requestSyncRef.current();
      if (!info.resumed) setPhase((current) => (current === 'boot' ? 'lobby' : current));
      else window.setTimeout(() => setPhase((current) => (current === 'boot' ? 'lobby' : current)), 600);
    });

    socket.on('stats', (next: LobbyStats) => setStats(next));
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
    socket.on('matched', (payload: { game: GameView; freshVoice?: boolean; iceServers?: IceServer[] }) => {
      pendingMoveRef.current = null;
      premoveRef.current = null;
      setPremove(null);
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
      const current = gameRef.current;
      const decision = shouldAdopt(current, payload.game, 'state');
      if (decision === 'ignore') return;
      const hadVoice = Boolean(voiceRef.current);
      adopt(payload.game);
      releasePremoveRef.current(payload.game);
      if (!hadVoice) startVoiceRef.current(payload.game, payload.iceServers);
    });
    socket.on('moved', (payload: { game: GameView; san: string; flags: string; ply?: number; fen?: string; moveId?: string }) => {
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
      premoveRef.current = null;
      setPremove(null);
      setToast(moveReason(payload.reason));
    });
    socket.on('clock', (payload: { whiteMs: number; blackMs: number; serverNow: number; clockRunning: boolean; turn: 'w' | 'b'; ply?: number; fen?: string }) => {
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
      pendingMoveRef.current = null;
      premoveRef.current = null;
      setPremove(null);
      setPendingPromo(null);
      setGraceUntil(null);
      adopt(payload.game);
      playSound('end');
    });
    socket.on('opponent_disconnected', (payload: { graceMs?: number }) => {
      const grace = typeof payload.graceMs === 'number' ? payload.graceMs : 25_000;
      setGraceUntil(Date.now() + grace);
      setToast('They blipped. Holding the board.');
    });
    socket.on('opponent_reconnected', () => {
      setGraceUntil(null);
      setToast('They’re back.');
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
    socket.on('report_ack', () => setToast('Reported. You won’t be matched with them again this session.'));
    socket.on('blocked', () => setToast('Blocked for this session.'));
    socket.on('replaced', () => setToast('This table is open in another tab.'));
    socket.on('clips_left', (payload: { freeClipsLeft?: number | null }) => {
      if (typeof payload?.freeClipsLeft === 'number') applyFreeClips(false, payload.freeClipsLeft);
      else if (payload?.freeClipsLeft === null) applyFreeClips(true, null);
    });
    socket.on('plus', (payload: { entitled?: boolean }) => {
      const entitled = payload.entitled === true;
      if (entitled) setFreeClipsLeft(null);
      else applyFreeClips(false, Math.max(0, FREE_CLIPS - loadClipUsed(anonId())));
      setPlus((current) => ({ ...current, entitled, restoreCode: entitled ? current.restoreCode : null }));
      void fetch('/api/plus', { credentials: 'same-origin' })
        .then((res) => (res.ok ? res.json() : null))
        .then((body: PlusStatus | null) => {
          if (body) setPlus(body);
        })
        .catch(() => undefined);
    });
    socket.on('error', (payload: { code?: string; message?: string }) => {
      if (payload?.code === 'clips') {
        setFreeClipsLeft(0);
        saveClipUsed(anonId(), FREE_CLIPS);
        setUpgrade(payload.message || 'Get YapChess+ for unlimited clips.');
        return;
      }
      if (payload?.code === 'plus') {
        setUpgrade(payload.message || 'That is part of YapChess+.');
        setPhase('lobby');
        return;
      }
      setToast(payload?.message || 'Something went wrong.');
      const back = payload?.code === 'invite_missing' || payload?.code === 'invite_self' || payload?.code === 'invite_busy' || payload?.code === 'bad_time';
      if (back) setPhase((current) => (current === 'queue' || current === 'invite' || current === 'mic' ? 'lobby' : current));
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
      if (document.visibilityState === 'hidden') return;
      requestSyncRef.current();
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    window.addEventListener('pageshow', wake);
    return () => {
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('focus', wake);
      window.removeEventListener('pageshow', wake);
    };
  }, []);

  async function enableMic() {
    setMicError(null);
    const mic = micAvailable();
    if (!mic.ok) {
      setMicError(mic.reason ?? 'Mic unavailable');
      return;
    }
    try {
      await unlockAudio();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      localStreamRef.current = stream;
      setLocalStream(stream);
      const action = pendingRef.current;
      if (action) sendAction(action);
    } catch (error) {
      setMicError(friendlyMicError(error));
    }
  }

  function playSilent() {
    prefsRef.current.voice = 'listen';
    setVoiceMode('listen');
    savePrefs({ ...prefsRef.current });
    const action = pendingRef.current ?? { type: 'queue' as const };
    sendAction(action);
  }

  function requestMove(from: string, to: string) {
    const current = gameRef.current;
    if (!current || current.result || overrideRef.current) return;
    const pre = current.turn !== current.yourColor;
    if (isPromotion(current.fen, from, to, current.yourColor)) {
      setPendingPromo({ from, to, premove: pre });
      return;
    }
    commitMove(from, to, undefined, pre);
  }

  function commitMove(from: string, to: string, promotion: string | undefined, pre: boolean) {
    const current = gameRef.current;
    if (!current || current.result) return;
    if (pre || current.turn !== current.yourColor) {
      const next = { from, to, promotion };
      premoveRef.current = next;
      setPremove(next);
      return;
    }
    const played = playMove(current.fen, from, to, promotion);
    if (!played) {
      setToast('That move is not legal.');
      return;
    }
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
    setToast(ok ? 'PGN copied.' : 'Could not copy the PGN.');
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

  const displayFen = optimistic?.fen ?? game?.fen ?? '';
  const displayTurn = optimistic && game ? opposite(game.turn) : (game?.turn ?? 'w');
  const lastMove = optimistic ? { from: optimistic.from, to: optimistic.to } : (game?.lastMove ?? null);

  return (
    <div className="app" onPointerDown={() => void unlockAudio()}>
      {showAge ? (
        <AgeGate
          onAccept={() => {
            saveAck();
            setShowAge(false);
          }}
        />
      ) : null}
      {!showAge && showIntro ? (
        <Explainer
          onDone={() => {
            saveIntro();
            setShowIntro(false);
          }}
        />
      ) : null}
      {phase === 'boot' ? <Splash /> : null}
      {phase === 'lobby' ? (
        <Lobby
          stats={stats}
          nickname={nickname}
          streak={streak}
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
              setUpgrade('Flair is part of YapChess+.');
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
              setUpgrade('Skill matching is part of YapChess+.');
              return;
            }
            skillRef.current = next;
            setSkill(next);
            saveSkill(next);
          }}
          onFind={() => {
            if (plus.entitled && skillRef.current.enabled && !parseSkill(skillRef.current)) {
              setToast('Use a rating from 100 to 3500, and keep it inside min and max.');
              return;
            }
            begin({ type: 'queue' });
          }}
          onInvite={() => {
            if (!plus.entitled) {
              setUpgrade('Private rooms are part of YapChess+.');
              return;
            }
            begin({ type: 'invite' });
          }}
          entitled={plus.entitled}
          onPlus={() => setUpgrade('YapChess+')}
        />
      ) : null}
      {phase === 'mic' ? <MicPrompt error={micError} onEnable={() => void enableMic()} onSilent={playSilent} /> : null}
      {phase === 'queue' ? (
        <QueueScreen
          label={
            waitKind === 'join' ? 'Joining your friend…' : skillWait ? 'Looking in your range…' : 'Finding a stranger…'
          }
          detail={
            waitKind === 'join'
              ? 'Private room, same voice game.'
              : skillWait
                ? `Waiting for an opted-in player rated ${skillWait.min}–${skillWait.max}. Nobody in range yet is normal — you can play anyone instead.`
                : `${timeControlBlurb(timeControl)} first. After ${Math.round(flexMs / 1000)}s we’ll take any clock, and the shorter one plays.`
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
                    voice: prefsRef.current.voice,
                  });
                }
              : undefined
          }
          onCancel={() => socketRef.current?.emit('leave_queue')}
        />
      ) : null}
      {phase === 'invite' ? (
        <InviteScreen
          code={inviteCode}
          onCopy={() => {
            if (!inviteCode) return;
            void copyText(`${window.location.origin}/?play=${inviteCode}`).then((ok) =>
              setToast(ok ? 'Invite link copied.' : 'Could not copy the link.'),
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
          voiceLabel={voiceLabel(voicePhase, game)}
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
          onCancelPromo={() => setPendingPromo(null)}
          onClearPremove={() => {
            premoveRef.current = null;
            setPremove(null);
          }}
          onMute={() => {
            const next = !mutedRef.current;
            mutedRef.current = next;
            setMuted(next);
            voiceRef.current?.setMuted(next);
            socketRef.current?.emit('voice_state', { muted: next });
          }}
          onNext={() => socketRef.current?.emit('next')}
          onResign={() => socketRef.current?.emit('resign')}
          onDraw={() => socketRef.current?.emit('offer_draw')}
          onAcceptDraw={() => socketRef.current?.emit('respond_draw', { accept: true })}
          onDeclineDraw={() => socketRef.current?.emit('respond_draw', { accept: false })}
          onRematch={() => socketRef.current?.emit('rematch')}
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
            if (left === 0) setToast(LAST_FREE_CLIP);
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
      {upgrade ? <PlusOffer reason={upgrade} status={plus} onClose={() => setUpgrade(null)} /> : null}
      {toast ? (
        <div className="toast" data-testid="toast" role="status">
          {toast}
        </div>
      ) : null}
    </div>
  );
}

function Splash() {
  return (
    <main className="center-screen">
      <h1>
        Yap<span>Chess</span>
      </h1>
      <p>Connecting…</p>
    </main>
  );
}

function opposite(color: 'w' | 'b'): 'w' | 'b' {
  return color === 'w' ? 'b' : 'w';
}

function voiceLabel(phase: VoicePhase, game: GameView): string {
  if (phase === 'failed') return 'Failed';
  if (phase === 'live' && game.yourVoice === 'listen') return 'Listen only';
  if (phase === 'live') return 'Live';
  if (game.yourVoice === 'listen') return 'Listen only';
  return 'Connecting';
}

function moveReason(reason: string | undefined): string {
  if (reason === 'illegal') return 'That move is not legal.';
  if (reason === 'out_of_turn') return 'Not your turn.';
  if (reason === 'promotion_required') return 'Choose a piece.';
  if (reason === 'opponent_disconnected') return 'They are reconnecting. Hold the move.';
  if (reason === 'timeout') return 'The clock already ran out.';
  if (reason === 'finished') return 'That game is over.';
  return 'Move rejected.';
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
