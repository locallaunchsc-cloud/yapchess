import { sanitizeBadge, type Badge } from '../shared/flair';
import { decodePlusStyle, encodePlusStyle, type PlusStyle } from '../shared/plus';
import { randomNickname } from '../shared/names';
import { parseSkill, type SkillSeek } from '../shared/skill';
import type { TimeControlId, VoiceMode } from '../shared/types';

const IDENTITY = 'yapchess-session';
const ACK = 'yapchess-ack';
const INTRO = 'yapchess-intro';
const STREAK = 'yapchess-streak';
const SOUND = 'yapchess-sound';
const PREFS = 'yapchess-prefs';
const SKILL = 'yapchess-skill';
const BADGE = 'yapchess-badge';
const ANON = 'yapchess-anon';

export type Identity = { playerId: string; token: string; nickname: string };

export function loadIdentity(): Identity | null {
  try {
    const raw = sessionStorage.getItem(IDENTITY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Identity>;
    if (!parsed.playerId || !parsed.token) return null;
    return {
      playerId: parsed.playerId,
      token: parsed.token,
      nickname: parsed.nickname || randomNickname(),
    };
  } catch {
    return null;
  }
}

export function saveIdentity(identity: Identity) {
  sessionStorage.setItem(IDENTITY, JSON.stringify(identity));
}

export function patchNickname(nickname: string) {
  const current = loadIdentity();
  if (!current) return;
  saveIdentity({ ...current, nickname });
}

export function hasAck(): boolean {
  return localStorage.getItem(ACK) === '1';
}

export function saveAck() {
  localStorage.setItem(ACK, '1');
}

export function hasIntro(): boolean {
  return localStorage.getItem(INTRO) === '1';
}

export function saveIntro() {
  localStorage.setItem(INTRO, '1');
}

export function loadStreak(): number {
  const value = Number(localStorage.getItem(STREAK) ?? '0');
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

export function saveStreak(value: number) {
  localStorage.setItem(STREAK, String(Math.max(0, Math.floor(value))));
}

export function loadSound(): boolean {
  return localStorage.getItem(SOUND) !== 'off';
}

export function saveSound(on: boolean) {
  localStorage.setItem(SOUND, on ? 'on' : 'off');
}

export type Prefs = { timeControl: TimeControlId; voice: VoiceMode };

export function loadPrefs(): Prefs {
  try {
    const parsed = JSON.parse(localStorage.getItem(PREFS) ?? '') as Partial<Prefs>;
    const timeControl: TimeControlId =
      parsed.timeControl === '1' || parsed.timeControl === '3' || parsed.timeControl === '5' || parsed.timeControl === '10'
        ? parsed.timeControl
        : '5';
    return { timeControl, voice: parsed.voice === 'listen' ? 'listen' : 'voice' };
  } catch {
    return { timeControl: '5', voice: 'voice' };
  }
}

export function savePrefs(prefs: Prefs) {
  localStorage.setItem(PREFS, JSON.stringify(prefs));
}

export type SkillSetting = SkillSeek & { enabled: boolean };

const DEFAULT_SKILL: SkillSetting = { enabled: false, rating: 1200, min: 1000, max: 1400 };

export function loadSkill(): SkillSetting {
  try {
    const parsed = JSON.parse(localStorage.getItem(SKILL) ?? '') as Partial<SkillSetting>;
    const seek = parseSkill(parsed);
    if (!seek) return DEFAULT_SKILL;
    return { ...seek, enabled: parsed.enabled === true };
  } catch {
    return DEFAULT_SKILL;
  }
}

export function saveSkill(skill: SkillSetting) {
  const seek = parseSkill(skill);
  const next = seek ? { ...seek, enabled: skill.enabled } : { ...DEFAULT_SKILL, enabled: false };
  localStorage.setItem(SKILL, JSON.stringify(next));
}

export function anonId(): string {
  try {
    const existing = localStorage.getItem(ANON);
    if (existing && /^[0-9a-f-]{16,80}$/i.test(existing)) return existing;
    const next = crypto.randomUUID();
    localStorage.setItem(ANON, next);
    return next;
  } catch {
    return '';
  }
}

export function loadBadge(): Badge {
  try {
    return sanitizeBadge(localStorage.getItem(BADGE) ?? '', '');
  } catch {
    return '';
  }
}

export function saveBadge(badge: Badge) {
  try {
    localStorage.setItem(BADGE, badge);
  } catch {
    /* private mode */
  }
}

const PROFILE = 'yapchess-player';
const COUNTED = 'yapchess-counted';
const PROFILE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type LocalProfile = { playerId: string; friendCode: string };

export function loadLocalProfile(): LocalProfile {
  try {
    const parsed = JSON.parse(localStorage.getItem(PROFILE) ?? '') as Partial<LocalProfile>;
    const playerId = typeof parsed.playerId === 'string' && PROFILE_UUID.test(parsed.playerId) ? parsed.playerId : crypto.randomUUID();
    const friendCode = typeof parsed.friendCode === 'string' ? parsed.friendCode : '';
    const next = { playerId, friendCode };
    localStorage.setItem(PROFILE, JSON.stringify(next));
    return next;
  } catch {
    const next = { playerId: crypto.randomUUID(), friendCode: '' };
    try {
      localStorage.setItem(PROFILE, JSON.stringify(next));
    } catch {
      /* private mode */
    }
    return next;
  }
}

export function saveFriendCode(friendCode: string) {
  try {
    const current = loadLocalProfile();
    localStorage.setItem(PROFILE, JSON.stringify({ ...current, friendCode }));
  } catch {
    /* private mode */
  }
}

export function hasCountedVisit(): boolean {
  try {
    return localStorage.getItem(COUNTED) === '1';
  } catch {
    return false;
  }
}

export function saveCountedVisit() {
  try {
    localStorage.setItem(COUNTED, '1');
  } catch {
    /* private mode */
  }
}

export function joinCodeFromLocation(): string {
  const raw = new URLSearchParams(window.location.search).get('play') ?? '';
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

const WINS = 'yapchess-wins';
const WINS_GAMES = 'yapchess-wins-games';
const FOUNDER = 'yapchess-founder';
const CLIP_MARK = 'yapchess-clip-mark';

/** Total completed wins on this browser (localStorage, survives reloads). */
export function loadWins(): number {
  try {
    const value = Number(localStorage.getItem(WINS) ?? '0');
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  } catch {
    return 0;
  }
}

export function saveWins(value: number) {
  try {
    localStorage.setItem(WINS, String(Math.max(0, Math.floor(value))));
  } catch {
    /* private mode */
  }
}

/** Counts one win for `gameId`, at most once per game (survives reloads and re-renders). */
export function countWinOnce(gameId: string): { wins: number; before: number; counted: boolean } {
  const before = loadWins();
  try {
    const seen = JSON.parse(localStorage.getItem(WINS_GAMES) ?? '[]') as unknown;
    const list = Array.isArray(seen) ? seen.filter((id): id is string => typeof id === 'string') : [];
    if (list.includes(gameId)) return { wins: before, before, counted: false };
    const wins = before + 1;
    saveWins(wins);
    localStorage.setItem(WINS_GAMES, JSON.stringify([...list, gameId].slice(-40)));
    return { wins, before, counted: true };
  } catch {
    const wins = before + 1;
    saveWins(wins);
    return { wins, before, counted: true };
  }
}

export function loadFounderKey(): string {
  try {
    return localStorage.getItem(FOUNDER) ?? '';
  } catch {
    return '';
  }
}

export function saveFounderKey(key: string) {
  try {
    localStorage.setItem(FOUNDER, key);
  } catch {
    /* private mode */
  }
}

export function clearFounderKey() {
  try {
    localStorage.removeItem(FOUNDER);
  } catch {
    /* private mode */
  }
}

/** Reads ?founder=<secret> from the address bar, stores it, and removes it from the URL. */
export function captureFounderLink(): boolean {
  try {
    const params = new URLSearchParams(window.location.search);
    const key = params.get('founder');
    if (!key) return false;
    saveFounderKey(key.slice(0, 200));
    params.delete('founder');
    const next = params.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${next ? `?${next}` : ''}${window.location.hash}`);
    return true;
  } catch {
    return false;
  }
}

export const CLIP_MARK_MAX = 20;

export function cleanClipMark(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[^\p{L}\p{N} _.@-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, CLIP_MARK_MAX);
}

export function loadClipMark(): string {
  try {
    return cleanClipMark(localStorage.getItem(CLIP_MARK) ?? '');
  } catch {
    return '';
  }
}

export function saveClipMark(value: string) {
  try {
    localStorage.setItem(CLIP_MARK, cleanClipMark(value));
  } catch {
    /* private mode */
  }
}

const PLUS_STYLE = 'yapchess-plus-style';
const PLUS_NUDGE = 'yapchess-plus-nudge';

export function loadPlusStyle(): PlusStyle {
  try {
    return decodePlusStyle(localStorage.getItem(PLUS_STYLE) ?? '');
  } catch {
    return { color: '', frame: '' };
  }
}

export function savePlusStyle(style: PlusStyle) {
  try {
    localStorage.setItem(PLUS_STYLE, encodePlusStyle(style));
  } catch {
    /* private mode */
  }
}

/** Soft Plus nudges (after a win or a clip) show at most once per day on this browser. */
export function plusNudgeDue(now = Date.now()): boolean {
  try {
    const last = Number(localStorage.getItem(PLUS_NUDGE) ?? '0');
    return !Number.isFinite(last) || now - last > 24 * 60 * 60_000;
  } catch {
    return false;
  }
}

export function markPlusNudge(now = Date.now()) {
  try {
    localStorage.setItem(PLUS_NUDGE, String(now));
  } catch {
    /* private mode */
  }
}
